/**
 * PURPOSE: Cordis plugin entrypoint and public module re-exports.
 * ALLOWED: Plugin metadata, context command registration, delegating to runner and re-exporting public API.
 * FORBIDDEN: No inline execution loops, no direct filesystem operations.
 */

import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {
	CommandInvocation,
	CommandResult,
} from "@deepseek-ai/dsh-commands";
import type { Session } from "@deepseek-ai/dsh-session";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import { readSessionLog } from "@lukstei/dsh-util/hack/session-log-refold";
import {
	listWorkflows,
	validateWorkflowInvocation,
	validateWorkflowTarget,
} from "./adapter/commands.ts";
import {
	discardNewRun,
	type NewRunRequest,
	newRunRefusal,
	repairNewRun,
	requestNewResume,
	saveNewOutput,
	saveOutputOffered,
	startNewRun,
	workflowContextStarted,
} from "./adapter/entry.ts";
import { parseModelShortcuts, type WorkflowConfig } from "./config.ts";
import { DshWorkflowEffectContext } from "./effects.ts";
import {
	WORKFLOW_SKILL_CONTENT,
	WORKFLOW_SKILL_DESCRIPTION,
	WORKFLOW_SKILL_NAME,
} from "./skill.ts";

export type { Agent } from "@deepseek-ai/dsh-agent";
export type {
	CommandDefinition,
	CommandInvocation,
	CommandResult,
} from "@deepseek-ai/dsh-commands";
export type { Session } from "@deepseek-ai/dsh-session";
export * from "./skill.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		skills: {
			register: (spec: {
				name: string;
				description: string;
				source: string;
				content: string;
			}) => () => void;
		};
	}
}

export const name = "dsh-workflow-runner";
export const inject = [
	"commands",
	"subagents",
	"tools",
	"skills",
	"agents",
	"workingDirectory",
] as const;

export type { WorkflowConfig } from "./config.ts";
export { Config } from "./config.ts";

/**
 * Registers /wf and /wf-resume slash commands with Cordis commands service.
 * CONTRACT:
 * - Input: Cordis Context instance with injected 'commands' service.
 * - Throws: When the plugin config is invalid; the plugin must not start then.
 * - Output: Promise<void> (registers projection, commands, and tools in context).
 */
export async function apply(
	ctx: Context,
	config: WorkflowConfig,
): Promise<void> {
	const modelShortcuts = parseModelShortcuts(config.modelShortcuts);
	const log = ctx.logger("dsh-workflow-runner");
	const sessionEffects = new WeakMap<Session, DshWorkflowEffectContext>();
	// A run starts after the `/wf` command's own `command/done`, so its records follow the command lifecycle.
	const pendingNewRuns = new Map<string, NewRunRequest>();
	ctx.on("session/event", (session, event) => {
		if (event.type !== "command/done") return;
		const effects = sessionEffects.get(session);
		if (effects === undefined) return;
		const pending = pendingNewRuns.get(session.id);
		if (pending === undefined) return;
		pendingNewRuns.delete(session.id);
		void startNewRun(pending, effects).then((result) => {
			if (result.kind === "error") log.warn(result.text ?? "");
		});
	});

	ctx.effect(() =>
		ctx.skills.register({
			name: WORKFLOW_SKILL_NAME,
			description: WORKFLOW_SKILL_DESCRIPTION,
			source: "runtime",
			content: WORKFLOW_SKILL_CONTENT,
		}),
	);

	const offeredTools = new AgentToolRegistry();
	offeredTools.register(
		defineTool({
			name: "save_output",
			description:
				"Save a named workflow output value for the current workflow step.",
			parameters: {
				name: {
					type: "string",
					required: true,
					description: "The name of the output declared in the workflow step.",
				},
				value: {
					type: "string",
					required: true,
					description: "The string value to save as the step output.",
				},
			},
			output: {
				schema: {
					type: "object",
					properties: {
						success: { type: "boolean", required: true },
						message: { type: "string", required: true },
					},
					additionalProperties: false,
				},
				render(_args, val) {
					return [{ type: "text", text: val.message }];
				},
			},
			async execute(args, exec) {
				const agent = exec.agent;
				if (!agent) {
					return { success: false, message: "No active agent session" };
				}
				return saveNewOutput(
					new DshWorkflowEffectContext({
						ctx,
						agent,
						log,
						modelShortcuts,
						subagentWith: config.subagentWith,
					}),
					args.name,
					args.value,
				);
			},
		}),
	);

	offeredTools.register(
		defineTool({
			name: "wf_validate",
			description:
				"Validate a workflow YAML file and optional arguments without executing it.",
			parameters: {
				target: {
					type: "string",
					required: true,
					description:
						"Path or identifier of the workflow YAML file (e.g. 'deploy.yaml' or '.agents/wf/build.yaml').",
				},
				args: {
					type: "string",
					description:
						"Optional key=value arguments or trailing instructions (e.g. 'env=production version=1.0').",
				},
			},
			output: {
				schema: {
					type: "object",
					properties: {
						success: { type: "boolean", required: true },
						message: { type: "string", required: true },
					},
					additionalProperties: false,
				},
				render(_args, val) {
					return [{ type: "text", text: val.message }];
				},
			},
			async execute(args, exec) {
				const agent = exec.agent;
				if (!agent) {
					return { success: false, message: "No active agent session" };
				}
				const target = args.target.trim();
				if (target.length === 0) {
					return {
						success: false,
						message: "Target workflow path is required",
					};
				}
				const safeTarget =
					target.includes(" ") &&
					!target.startsWith('"') &&
					!target.startsWith("'")
						? `"${target}"`
						: target;
				const effects = new DshWorkflowEffectContext({
					ctx,
					agent,
					log,
					modelShortcuts,
					subagentWith: config.subagentWith,
				});
				const rawInput =
					typeof args.args === "string" && args.args.trim().length > 0
						? `${safeTarget} ${args.args}`
						: safeTarget;
				const result = await validateWorkflowTarget(rawInput, effects);
				if (result.kind === "error") {
					return {
						success: false,
						message: result.text,
					};
				}
				return {
					success: true,
					message: result.text ?? "",
				};
			},
		}),
	);

	ctx.tools.include(offeredTools);
	const offerTools = (agent: Agent): void => {
		const events = readSessionLog(agent.session);
		const names: string[] = [];
		if (saveOutputOffered(events, agent.session.id)) names.push("save_output");
		if (workflowContextStarted(events)) names.push("wf_validate");
		offeredTools.set(agent, names);
	};
	ctx.on("agent/created", ({ agent }) => {
		offerTools(agent);
		// A throw here vetoes agent creation, so a repair failure is logged, not propagated.
		try {
			const attached = new DshWorkflowEffectContext({
				ctx,
				agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			repairNewRun(attached);
		} catch (error: unknown) {
			log.warn(
				`Workflow restart recovery failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	});
	// edge case: the agent loop captures a step's tools before `agent/pre-step`, so offers must follow the Session events themselves.
	ctx.on("session/event", (session) => {
		const agent = ctx.agents.get(session.id);
		if (agent !== undefined) offerTools(agent);
	});
	for (const agent of ctx.agents.list()) offerTools(agent);

	ctx.commands.register({
		name: "wf",
		description: "Execute prompt workflow from YAML",
		input: { hint: "<workflow.yaml>" },
		handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			sessionEffects.set(invocation.agent.session, effects);
			const refusal = newRunRefusal(effects);
			if (refusal !== undefined) return refusal;
			const validated = await validateWorkflowInvocation(
				invocation.rawInput,
				effects,
				invocation.commandId,
			);
			if (validated.kind === "error") return validated;
			pendingNewRuns.set(invocation.agent.session.id, {
				doc: validated.doc,
				invocation: validated.invocation,
			});
			return { kind: "success", text: "Workflow starting" };
		},
	});

	ctx.commands.register({
		name: "wf-resume",
		description: "Resume a paused workflow or retry the failed step",
		input: { hint: "[instructions]" },
		handler: (invocation: CommandInvocation): Promise<CommandResult> => {
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			return requestNewResume(effects, invocation.rawInput, invocation.signal);
		},
	});

	ctx.commands.register({
		name: "wf-abort",
		description: "Discard the active workflow",
		handler: (invocation: CommandInvocation): Promise<CommandResult> => {
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			return discardNewRun(effects);
		},
	});

	ctx.commands.register({
		name: "wf-list",
		description: "List workflows in common and local directories",
		handler: (invocation: CommandInvocation): Promise<CommandResult> => {
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			return listWorkflows(effects);
		},
	});

	ctx.commands.register({
		name: "wf-validate",
		description: "Validate workflow YAML and arguments without execution",
		input: { hint: "<workflow.yaml> [key=value ...]" },
		handler: (invocation: CommandInvocation): Promise<CommandResult> => {
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			return validateWorkflowTarget(invocation.rawInput, effects);
		},
	});
}

// Re-export pure parsers and utilities
export {
	formatOutputRetryPrompt,
	formatStepPrompt,
	formatValidationSummary,
	formatWorkflowList,
	formatWorkflowParamDescriptor,
	interpolateTemplate,
	isFlatChoiceMapping,
	parseBoolean,
	parseInvocationInput,
	parseSubagentShorthand,
	parseWorkflowDocument,
	parseWorkflowFile,
	parseWorkflowSummary,
	preprocessWorkflow,
	resolveGate,
	resolveModelShortcut,
	resolveWorkflowArgs,
} from "./parser.ts";

// Re-export pure validation rules and types
export {
	formatValidationErrors,
	ruleDuplicateOutputNames,
	ruleStepOutputReferences,
	ruleSubagentDependencies,
	ruleSubagentOutputRequired,
	ruleTemplateArgs,
	ruleUnusedOutputs,
	ruleWorkflowNameOutputReferences,
	type ValidationError,
	validateWorkflow,
	WORKFLOW_RULES,
	type WorkflowRule,
	type WorkflowValidationContext,
} from "./rules.ts";

// Re-export domain types and schemas
export {
	type FileOutputBase,
	FileOutputBaseSchema,
	type FormatStepPromptOptions,
	type ModelShortcutMap,
	type ModelShortcutRoute,
	type ParsedInvocation,
	type StepOutputDef,
	StepOutputDefSchema,
	type StepOutputsMap,
	StepOutputsMapSchema,
	type SubagentConfig,
	SubagentConfigSchema,
	type SubagentStep,
	SubagentStepSchema,
	type WorkflowArg,
	WorkflowArgSchema,
	type WorkflowDocument,
	type WorkflowEffect,
	type WorkflowFile,
	WorkflowFileSchema,
	type WorkflowFileStep,
	WorkflowFileStepSchema,
	type WorkflowGroup,
	type WorkflowInvocation,
	type WorkflowParamSummary,
	type WorkflowStep,
	type WorkflowSummary,
} from "./types.ts";
