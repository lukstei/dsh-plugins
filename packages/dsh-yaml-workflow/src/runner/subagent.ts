/**
 * PURPOSE: Pure planning and result handling of subagent steps for the new runner: waves, `foreach` items, outputs.
 * ALLOWED: parser helpers, document types, the state/ public surface.
 * FORBIDDEN: I/O; imports from legacy runner/effects/fold/transitions files; deciding state other than by returning facts.
 */

import path from "node:path";
import { isRecord } from "@lukstei/dsh-util/json";
import { z } from "zod";
import {
	buildSubagentOutputSchema,
	evaluateStepCondition,
	formatSubagentPrompt,
	interpolateSubagentConfig,
	interpolateTemplate,
	resolveGate,
	resolveModelShortcut,
	resolveRawSubagent,
} from "../parser.ts";
import { waveItemKey } from "../state/index.ts";
import type {
	ModelShortcutMap,
	SubagentDispatchResult,
	WorkflowDocument,
	WorkflowInvocation,
	WorkflowStep,
} from "../types.ts";
import type { TemplateOutputs } from "./outputs.ts";
import type { SubagentRequest } from "./ports.ts";

export type SubagentStepDef = Extract<WorkflowStep, { kind: "subagent" }>;

/** The stored result of one finished wave item. */
const WaveItemResultSchema = z.object({
	outputText: z.string().optional(),
	structured: z.unknown().optional(),
});

type WaveItemResult = z.infer<typeof WaveItemResultSchema>;

export interface SubagentItem {
	/** Key of the item's result in the run state's wave. */
	readonly key: string;
	readonly request: Omit<SubagentRequest, "previousFailure">;
}

export type SubagentPlan =
	| { readonly kind: "skip" }
	| {
			readonly kind: "items";
			/** One item for a plain step, one per list value for `foreach` (none for an empty list). */
			readonly items: readonly SubagentItem[];
			readonly gate: string | undefined;
			readonly resolvedOutputPaths: Readonly<Record<string, string>>;
	  };

export interface SubagentPlanInput {
	readonly doc: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
	readonly stepIndex: number;
	readonly step: SubagentStepDef;
	readonly outputs: TemplateOutputs;
	readonly resolvedOutputPaths: Readonly<Record<string, string>>;
	readonly modelShortcuts: ModelShortcutMap;
}

/** The output name inside `{{outputs.<name>}}` of a `foreach` value. */
function foreachListName(foreach: string): string {
	return foreach.slice("{{outputs.".length, -"}}".length);
}

/**
 * Purpose: Decide what one subagent step runs and build its requests.
 * Contract:
 * - Inputs: the step with its templating context.
 * - Outputs: `skip` for a false `if:`; otherwise the items to dispatch and the resolved gate.
 * - Throws: When a `foreach` list is missing or not a list, and template errors from the parser.
 */
export function planSubagentStep(input: SubagentPlanInput): SubagentPlan {
	const { doc, invocation, stepIndex, step, outputs } = input;
	const args = invocation.resolvedArgs;
	if (step.if && !evaluateStepCondition(step.if, args, outputs))
		return { kind: "skip" };
	const stepName = interpolateTemplate(step.name, args, outputs);
	const stepLabel = `Step ${stepIndex + 1} of ${doc.steps.length}: ${stepName}`;
	const gate = resolveGate(step.gate, args, outputs, stepName);
	const declared = step.outputs ?? {};
	const hasOutputs = Object.keys(declared).length > 0;
	const requirements = hasOutputs
		? Object.entries(declared).map(([name, def]) => ({
				name,
				type: def.type,
				...(def.type === "file" && input.resolvedOutputPaths[name]
					? { resolvedPath: input.resolvedOutputPaths[name] }
					: {}),
				...(def.type === "string" && def.description
					? { description: def.description }
					: {}),
			}))
		: undefined;
	const promptText = formatSubagentPrompt({
		prompt: interpolateTemplate(step.prompt, args, outputs),
		outputRequirements: requirements,
	});
	const baseConfig = step.rawSubagent
		? resolveRawSubagent(
				interpolateTemplate(step.rawSubagent, args, outputs),
				step.config,
			)
		: step.config;
	const request: Omit<SubagentRequest, "previousFailure"> = {
		stepLabel,
		promptText,
		config: resolveModelShortcut(
			interpolateSubagentConfig(baseConfig, args, outputs),
			input.modelShortcuts,
		),
		outputSchema: hasOutputs
			? buildSubagentOutputSchema(declared, input.resolvedOutputPaths)
			: undefined,
		outputs: step.outputs,
		output: step.output,
		resolvedOutputPaths: hasOutputs ? input.resolvedOutputPaths : {},
	};
	const paths = input.resolvedOutputPaths;
	if (step.foreach === undefined)
		return {
			kind: "items",
			items: [{ key: waveItemKey(stepIndex, undefined), request }],
			gate,
			resolvedOutputPaths: paths,
		};
	const listName = foreachListName(step.foreach);
	const list = outputs[listName];
	if (!Array.isArray(list))
		throw new Error(
			`Step ${stepIndex + 1} foreach output '${listName}' is missing or not an array`,
		);
	const values: readonly string[] = list;
	return {
		kind: "items",
		items: values.map((value, index) => ({
			key: waveItemKey(stepIndex, index),
			request: {
				...request,
				promptText: interpolateTemplate(request.promptText, args, outputs, {
					item: value,
				}),
				stepLabel: `Step ${stepIndex + 1} (${index + 1}/${values.length}): ${stepName} [${value}]`,
			},
		})),
		gate,
		resolvedOutputPaths: paths,
	};
}

/**
 * Purpose: The steps that run together as one wave: consecutive subagent steps up to and including the first gated one.
 * Contract:
 * - Inputs: the document, the step the wave starts at, and the templating context for gates.
 * - Outputs: the indices of the wave's steps in order (at least the first).
 */
export function waveStepIndices(
	doc: WorkflowDocument,
	first: number,
	invocation: WorkflowInvocation,
	outputs: TemplateOutputs,
): readonly number[] {
	const indices: number[] = [];
	for (let index = first; index < doc.steps.length; index++) {
		const step = doc.steps[index];
		if (step.kind !== "subagent") break;
		indices.push(index);
		if (resolveGate(step.gate, invocation.resolvedArgs, outputs, step.name))
			break;
	}
	return indices;
}

/** The wave value of a finished item. Only a step that publishes its reply as an output needs the text. */
export function encodeWaveResult(
	step: SubagentStepDef,
	result: SubagentDispatchResult,
): string {
	const stored: WaveItemResult = {
		...(step.output !== undefined ? { outputText: result.outputText } : {}),
		...(result.structured !== undefined
			? { structured: result.structured }
			: {}),
	};
	return JSON.stringify(stored);
}

function decodeWaveResult(value: string): SubagentDispatchResult {
	const stored = WaveItemResultSchema.parse(JSON.parse(value));
	return {
		outputText: stored.outputText === undefined ? "" : stored.outputText,
		...(stored.structured !== undefined
			? { structured: stored.structured }
			: {}),
	};
}

export interface CollectedOutputs {
	readonly kind: "ok";
	/** String and list outputs, in the order they are recorded. */
	readonly values: readonly { readonly name: string; readonly value: string }[];
	/** File outputs: they must exist before anything is recorded. */
	readonly files: readonly { readonly name: string; readonly path: string }[];
}

export interface InvalidOutputs {
	readonly kind: "invalid";
	/** The item whose result is unusable: it is retried from scratch. */
	readonly itemKey: string;
	readonly message: string;
}

function structuredString(
	result: SubagentDispatchResult,
	name: string,
	stepIndex: number,
): string | { readonly message: string } {
	if (!isRecord(result.structured))
		return {
			message: `Step ${stepIndex + 1} subagent failed to produce required structured outputs`,
		};
	const value = result.structured[name];
	if (typeof value !== "string" || value.length === 0)
		return {
			message: `Step ${stepIndex + 1} subagent structured output '${name}' is missing or empty`,
		};
	return value;
}

/**
 * Purpose: Turn the finished items of one subagent step into the outputs to record.
 * Contract:
 * - Inputs: the step, its planned items with their stored wave values (all present), and the resolved file paths.
 * - Outputs: `ok` with the values to record, or `invalid` naming the item whose result misses a declared output.
 * - Throws: When a stored value is not valid JSON of the result schema.
 */
export function collectStepOutputs(input: {
	readonly step: SubagentStepDef;
	readonly stepIndex: number;
	readonly items: readonly { readonly key: string; readonly stored: string }[];
	readonly resolvedOutputPaths: Readonly<Record<string, string>>;
}): CollectedOutputs | InvalidOutputs {
	const { step, stepIndex } = input;
	const results = input.items.map((item) => ({
		key: item.key,
		result: decodeWaveResult(item.stored),
	}));
	const values: { name: string; value: string }[] = [];
	const files: { name: string; path: string }[] = [];
	if (step.foreach !== undefined) {
		if (step.output)
			values.push({
				name: step.output,
				value: JSON.stringify(results.map((r) => r.result.outputText)),
			});
		else
			for (const name of Object.keys(step.outputs ?? {})) {
				const collected: string[] = [];
				for (const r of results) {
					const value = structuredString(r.result, name, stepIndex);
					if (typeof value !== "string")
						return { kind: "invalid", itemKey: r.key, ...value };
					collected.push(value);
				}
				values.push({ name, value: JSON.stringify(collected) });
			}
		return { kind: "ok", values, files };
	}
	const single = results[0];
	const declared = Object.entries(step.outputs ?? {});
	if (declared.length > 0) {
		for (const [name, def] of declared) {
			const value = structuredString(single.result, name, stepIndex);
			if (typeof value !== "string")
				return { kind: "invalid", itemKey: single.key, ...value };
			if (def.type === "string") values.push({ name, value });
			else {
				const expected = input.resolvedOutputPaths[name];
				if (path.resolve(value) !== path.resolve(expected))
					return {
						kind: "invalid",
						itemKey: single.key,
						message: `Step ${stepIndex + 1} subagent file output '${name}' returned path '${value}', expected '${expected}'`,
					};
				files.push({ name, path: expected });
			}
		}
	} else if (step.output)
		values.push({ name: step.output, value: single.result.outputText });
	return { kind: "ok", values, files };
}
