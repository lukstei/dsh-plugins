/**
 * PURPOSE: Validation and listing behind the /wf, /wf-validate, /wf-list and wf_validate entry points.
 * ALLOWED: parser and rules helpers, the effects context, document types.
 * FORBIDDEN: Deciding run state, writing session records.
 */

import crypto from "node:crypto";
import type { CommandResult } from "@deepseek-ai/dsh-commands";
import type { WorkflowEffectContext } from "../effects.ts";
import {
	formatValidationSummary,
	formatWorkflowList,
	interpolateSubagentConfig,
	interpolateTemplate,
	parseInvocationInput,
	parseWorkflowDocument,
	parseWorkflowSummary,
	resolveModelShortcut,
	resolveRawSubagent,
	resolveWorkflowArgs,
} from "../parser.ts";
import { formatValidationErrors, validateWorkflow } from "../rules.ts";
import type {
	SubagentConfig,
	WorkflowDocument,
	WorkflowInvocation,
	WorkflowSummary,
} from "../types.ts";

/**
 * Narrowed error result for command validation failures.
 */
type CommandErrorResult = Extract<CommandResult, { kind: "error" }>;

/**
 * Validated workflow ready for execution.
 */
export interface ValidatedWorkflow {
	readonly kind: "valid";
	readonly doc: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
}

function extractErrorMessage(err: unknown): string {
	return (err instanceof Error ? err.message : String(err)) || "Unknown error";
}

/**
 * Runs a validation step and catches errors into a formatted CommandErrorResult.
 */
function runValidationStep<T>(
	fn: () => T,
	prefix: string,
	targetPath: string,
): { readonly result: T } | CommandErrorResult {
	try {
		return { result: fn() };
	} catch (err: unknown) {
		return {
			kind: "error",
			text: `${prefix} '${targetPath}': ${extractErrorMessage(err)}`,
		};
	}
}

/**
 * Loads and parses a workflow document from effects, returning the parsed document or an error CommandResult.
 */
async function loadAndParseWorkflow(
	targetPath: string,
	effects: WorkflowEffectContext,
): Promise<{ doc: WorkflowDocument } | CommandErrorResult> {
	let content: string;
	try {
		content = await effects.readWorkflow(targetPath);
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			kind: "error",
			text: `Failed to load workflow '${targetPath}': ${message}`,
		};
	}

	const docStep = runValidationStep(
		() => parseWorkflowDocument(content),
		"Failed to parse workflow",
		targetPath,
	);
	if ("kind" in docStep) {
		return docStep;
	}
	return { doc: docStep.result };
}

/**
 * Result of loading, argument resolution, and AST/runtime validation.
 */
interface WorkflowValidationSuccess {
	readonly kind: "valid";
	readonly doc: WorkflowDocument;
	readonly targetPath: string;
	readonly rawInput: string;
	readonly resolvedArgs?: Record<string, string>;
}

/**
 * Validates subagent step configurations against the live environment.
 * CONTRACT:
 * - Inputs: WorkflowDocument, effects context, targetPath, optional arguments, optional AbortSignal.
 * - Outputs: Formatted error message string on failure, or undefined if valid.
 */
async function validateWorkflowSubagents(
	doc: WorkflowDocument,
	effects: WorkflowEffectContext,
	targetPath: string,
	args?: Record<string, string>,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const effectiveArgs: Record<string, string> = { ...(args ?? {}) };
	if (args === undefined) {
		for (const [key, def] of Object.entries(doc.args)) {
			if (def.default !== undefined) {
				effectiveArgs[key] = String(def.default);
			}
		}
	}

	for (let i = 0; i < doc.steps.length; i++) {
		const step = doc.steps[i];
		if (step.kind !== "subagent") continue;

		let configToValidate: SubagentConfig;
		try {
			if (step.rawSubagent) {
				const interpolated = interpolateTemplate(
					step.rawSubagent,
					effectiveArgs,
				);
				if (interpolated.includes("{{")) continue;
				configToValidate = resolveRawSubagent(interpolated, step.config);
			} else {
				const interpolatedConfig = interpolateSubagentConfig(
					step.config,
					effectiveArgs,
				);
				if (
					Object.values(interpolatedConfig).some(
						(v) => typeof v === "string" && v.includes("{{"),
					)
				) {
					continue;
				}
				configToValidate = interpolatedConfig;
			}
		} catch (err: unknown) {
			if (
				args === undefined &&
				String(err).includes("Unresolved workflow argument")
			) {
				continue;
			}
			const message = err instanceof Error ? err.message : String(err);
			return `Validation error in workflow '${targetPath}': Subagent step ${i + 1} ('${step.name}'): ${message}`;
		}

		const routeResult = await effects.validateSubagentRoute(
			resolveModelShortcut(configToValidate, effects.modelShortcuts),
			signal,
			{
				hasStringOutputs: Object.values(step.outputs ?? {}).some(
					(def) => def.type === "string",
				),
			},
		);
		if (!routeResult.valid) {
			return `Validation error in workflow '${targetPath}': Subagent step ${i + 1} ('${step.name}'): ${routeResult.message}`;
		}
	}

	return undefined;
}

/**
 * Loads, parses, resolves arguments, runs pure AST rules, and validates subagent routes.
 * CONTRACT:
 * - Inputs: rawInput string, effects context, options (requireArgs, usageText, optional signal).
 * - Outputs: WorkflowValidationSuccess or CommandErrorResult.
 */
async function loadAndValidateWorkflowCore(
	rawInput: string,
	effects: WorkflowEffectContext,
	options: {
		requireArgs: boolean;
		usageText: string;
		signal?: AbortSignal;
	},
): Promise<WorkflowValidationSuccess | CommandErrorResult> {
	const parsed = parseInvocationInput(rawInput);
	if (!parsed.targetPath) {
		return { kind: "error", text: options.usageText };
	}

	const loaded = await loadAndParseWorkflow(parsed.targetPath, effects);
	if ("kind" in loaded) {
		return loaded;
	}
	const doc = loaded.doc;

	const hasExplicitArgs =
		Object.keys(parsed.explicitArgs).length > 0 ||
		parsed.implicitInstructions.length > 0;

	let resolvedArgs: Record<string, string> | undefined;

	if (hasExplicitArgs || options.requireArgs) {
		const argsStep = runValidationStep(
			() =>
				resolveWorkflowArgs({
					declarations: doc.args,
					explicitArgs: parsed.explicitArgs,
					implicitInstructions: parsed.implicitInstructions,
				}),
			"Argument error in workflow",
			parsed.targetPath,
		);
		if ("kind" in argsStep) {
			return argsStep;
		}
		resolvedArgs = argsStep.result;
	}

	const validationErrors = validateWorkflow({ doc, args: resolvedArgs });
	if (validationErrors.length > 0) {
		return {
			kind: "error",
			text: formatValidationErrors(parsed.targetPath, validationErrors),
		};
	}

	const subagentError = await validateWorkflowSubagents(
		doc,
		effects,
		parsed.targetPath,
		resolvedArgs,
		options.signal,
	);
	if (subagentError) {
		return {
			kind: "error",
			text: subagentError,
		};
	}

	return {
		kind: "valid",
		doc,
		targetPath: parsed.targetPath,
		rawInput,
		resolvedArgs,
	};
}

/**
 * Validates a workflow invocation input, reading and parsing the file and arguments.
 * CONTRACT:
 * - Input: targetPath string, effects context, optional runId, optional signal.
 * - Output: Promise resolving to ValidatedWorkflow or error CommandResult.
 * - Errors: returns error CommandResult if session ID missing, file not found, or syntax invalid.
 */
export async function validateWorkflowInvocation(
	targetPath: string,
	effects: WorkflowEffectContext,
	runId?: string,
	signal?: AbortSignal,
): Promise<ValidatedWorkflow | CommandErrorResult> {
	const sessionId = effects.sessionId;
	if (!sessionId) {
		return {
			kind: "error",
			text: "Workflow execution failed: agent session ID is required",
		};
	}

	const result = await loadAndValidateWorkflowCore(targetPath, effects, {
		requireArgs: true,
		usageText: "Usage: /wf <workflow.yaml>",
		signal,
	});
	if (result.kind === "error") {
		return result;
	}

	const invocation: WorkflowInvocation = {
		targetPath: result.targetPath,
		rawInput: targetPath,
		resolvedArgs: result.resolvedArgs ?? {},
		runId: runId ?? crypto.randomUUID(),
	};

	return {
		kind: "valid",
		doc: result.doc,
		invocation,
	};
}

/**
 * Validates a workflow file and optional invocation arguments without executing it.
 * CONTRACT:
 * - Input: rawInput string containing workflow target path and optional arguments, effects context.
 * - Output: Promise resolving to CommandResult (success with summary or error with diagnostics).
 * - Invariant: Zero state mutations, zero session events, does not require active session ID or idle workflow runner.
 */
export async function validateWorkflowTarget(
	rawInput: string,
	effects: WorkflowEffectContext,
): Promise<CommandResult> {
	const result = await loadAndValidateWorkflowCore(rawInput, effects, {
		requireArgs: false,
		usageText: "Usage: /wf-validate <workflow.yaml> [key=value ...]",
	});
	if (result.kind === "error") {
		return result;
	}

	return {
		kind: "success",
		text: formatValidationSummary(
			result.targetPath,
			result.doc,
			result.resolvedArgs,
		),
	};
}

/**
 * Purpose: Lists and summarizes available workflows in local and common directories.
 * Contract:
 * - Inputs: WorkflowEffectContext instance.
 * - Outputs: Promise resolving to CommandResult ({ kind: "success", text: string }).
 * - Throws: None.
 */
export async function listWorkflows(
	effects: WorkflowEffectContext,
): Promise<CommandResult> {
	const [localFiles, commonFiles] = await Promise.all([
		effects.listWorkflowFiles("local"),
		effects.listWorkflowFiles("common"),
	]);

	const parseSummaries = (
		files: ReadonlyArray<{ readonly target: string; readonly content: string }>,
	): WorkflowSummary[] => {
		const summaries: WorkflowSummary[] = [];
		for (const file of files) {
			const summary = parseWorkflowSummary(file.target, file.content);
			if (summary) {
				summaries.push(summary);
			}
		}
		return summaries;
	};

	const localSummaries = parseSummaries(localFiles);
	const commonSummaries = parseSummaries(commonFiles);

	return {
		kind: "success",
		text: formatWorkflowList([
			{ title: "Local Workflows (.agents/wf)", workflows: localSummaries },
			{ title: "Common Workflows (~/.agents/wf)", workflows: commonSummaries },
		]),
	};
}
