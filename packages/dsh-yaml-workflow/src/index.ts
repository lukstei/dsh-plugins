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
import { defineTool } from "@deepseek-ai/dsh-tools";
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import { readSessionLog } from "@lukstei/dsh-util/hack/session-log-refold";
import {
	listWorkflows,
	validateWorkflowInvocation,
	validateWorkflowTarget,
} from "./adapter/commands.ts";
import {
	cancelQueuedRun,
	discardNewRun,
	markQueuedRunFailed,
	type NewRunRequest,
	newRunRefusal,
	pendingQueuedRun,
	queueNewRun,
	repairNewRun,
	repairOrphanQueuedRuns,
	requestNewResume,
	saveNewOutput,
	saveOutputOffered,
	startQueuedNewRun,
	workflowContextStarted,
} from "./adapter/entry.ts";
import { runStateOfLog } from "./adapter/ports.ts";
import { parseModelShortcuts, type WorkflowConfig } from "./config.ts";
import { DshWorkflowEffectContext } from "./effects.ts";
import type { QueueRecord } from "./runner/records.ts";
import {
	WORKFLOW_SKILL_CONTENT,
	WORKFLOW_SKILL_DESCRIPTION,
	WORKFLOW_SKILL_NAME,
} from "./skill.ts";
import {
	activeSubagentContract,
	saveSubagentOutput,
} from "./subagent-output.ts";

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

interface PendingNewRun {
	readonly commandId: string;
	readonly rawInput: string;
	readonly effects: DshWorkflowEffectContext;
	readonly startController: AbortController;
	abortCleanup: (() => void) | undefined;
	cancelled: boolean;
	phase:
		| { readonly kind: "validating" }
		| {
				readonly kind: "queued";
				readonly queue: QueueRecord;
				readonly request: NewRunRequest;
		  }
		| {
				readonly kind: "starting";
				readonly queue: QueueRecord;
				readonly request: NewRunRequest;
		  };
}

const QUEUED_REFUSAL: CommandResult = {
	kind: "error",
	text: "A workflow is already queued in this session",
};

function stopPendingAbortWatch(pending: PendingNewRun): void {
	const cleanup = pending.abortCleanup;
	pending.abortCleanup = undefined;
	if (cleanup !== undefined) cleanup();
}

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
	// A run starts after the `/wf` command's own `command/done`, so its records follow the command lifecycle.
	const pendingNewRuns = new Map<string, PendingNewRun>();
	ctx.on("session/event", (session, event) => {
		if (event.type !== "command/done") return;
		const pending = pendingNewRuns.get(session.id);
		if (pending === undefined || pending.phase.kind !== "queued") return;
		const data = event.data as
			| {
					readonly commandId?: unknown;
					readonly kind?: unknown;
					readonly text?: unknown;
			  }
			| undefined;
		if (String(data?.commandId) !== pending.commandId) return;
		const { queue, request } = pending.phase;
		if (data?.kind !== "success") {
			pendingNewRuns.delete(session.id);
			stopPendingAbortWatch(pending);
			try {
				markQueuedRunFailed(
					pending.effects,
					queue,
					typeof data?.text === "string"
						? data.text
						: "Workflow command did not complete",
				);
			} catch (error: unknown) {
				log.warn(
					`Recording queued workflow failure failed: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			return;
		}
		pending.phase = { kind: "starting", queue, request };
		stopPendingAbortWatch(pending);
		void startQueuedNewRun(
			request,
			pending.effects,
			queue,
			pending.startController,
			() => {
				if (pendingNewRuns.get(session.id) === pending)
					pendingNewRuns.delete(session.id);
			},
		)
			.then((result) => {
				if (pendingNewRuns.get(session.id) === pending)
					pendingNewRuns.delete(session.id);
				if (result.kind === "error") log.warn(result.text ?? "");
			})
			.catch((error: unknown) => {
				if (pendingNewRuns.get(session.id) === pending)
					pendingNewRuns.delete(session.id);
				log.warn(
					`Workflow start failed: ${error instanceof Error ? error.message : String(error)}`,
				);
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
				const localOffered = saveOutputOffered(
					readSessionLog(agent.session),
					agent.session.id,
				);
				if (!localOffered) {
					const parentId = agent.session.header.parentSession;
					if (parentId !== undefined) {
						const parent = ctx.agents.get(parentId);
						if (parent !== undefined) {
							const parentEvents = readSessionLog(parent.session);
							const parentRunState = runStateOfLog(parentEvents, parent.id);
							if (
								activeSubagentContract(
									parentEvents,
									agent.id,
									parentRunState,
								) !== undefined
							) {
								return saveSubagentOutput({
									parentSession: parent.session,
									parentEvents,
									parentRunState,
									childId: agent.id,
									name: args.name,
									value: args.value,
								});
							}
						}
					}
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
		const parentId = agent.session.header.parentSession;
		const parent =
			parentId === undefined ? undefined : ctx.agents.get(parentId);
		const subagentActive =
			parent !== undefined &&
			(() => {
				const parentEvents = readSessionLog(parent.session);
				return (
					activeSubagentContract(
						parentEvents,
						agent.id,
						runStateOfLog(parentEvents, parent.id),
					) !== undefined
				);
			})();
		if (subagentActive || saveOutputOffered(events, agent.session.id)) {
			names.push("save_output");
		}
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
			const liveRunIds = new Set(
				[...pendingNewRuns.values()].flatMap((pending) =>
					pending.phase.kind === "validating"
						? []
						: [pending.phase.queue.runId],
				),
			);
			repairOrphanQueuedRuns(attached, liveRunIds);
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
			const sessionId = invocation.agent.session.id;
			if (pendingNewRuns.has(sessionId)) return QUEUED_REFUSAL;
			const effects = new DshWorkflowEffectContext({
				ctx,
				agent: invocation.agent,
				log,
				modelShortcuts,
				subagentWith: config.subagentWith,
			});
			const refusal = newRunRefusal(effects);
			if (refusal !== undefined) return refusal;
			if (
				pendingQueuedRun(effects.snapshotEvents(), effects.sessionId) !==
				undefined
			)
				return QUEUED_REFUSAL;
			const commandId = String(invocation.commandId);
			const pending: PendingNewRun = {
				commandId,
				rawInput: invocation.rawInput,
				effects,
				startController: new AbortController(),
				abortCleanup: undefined,
				cancelled: false,
				phase: { kind: "validating" },
			};
			pendingNewRuns.set(sessionId, pending);
			// edge case: Stop during validation emits turn/end before command/done, so watch from admission.
			pending.abortCleanup = effects.watchAbort(pending.startController);
			const releasePending = (): void => {
				if (pendingNewRuns.get(sessionId) === pending)
					pendingNewRuns.delete(sessionId);
			};
			try {
				const validated = await validateWorkflowInvocation(
					invocation.rawInput,
					effects,
					invocation.commandId,
					invocation.signal,
				);
				if (validated.kind === "error") {
					releasePending();
					stopPendingAbortWatch(pending);
					return validated;
				}
				if (
					pending.cancelled ||
					pending.startController.signal.aborted ||
					invocation.signal.aborted
				) {
					releasePending();
					stopPendingAbortWatch(pending);
					if (!pending.cancelled) {
						const queue = queueNewRun(
							effects,
							commandId,
							commandId,
							invocation.rawInput,
						);
						cancelQueuedRun(effects, queue);
					}
					return {
						kind: "success",
						text: "Workflow cancelled before it was queued",
					};
				}
				const queue = queueNewRun(
					effects,
					commandId,
					commandId,
					invocation.rawInput,
				);
				pending.phase = {
					kind: "queued",
					queue,
					request: { doc: validated.doc, invocation: validated.invocation },
				};
				return effects.isAgentBusy()
					? {
							kind: "success",
							text: "Workflow queued; starts when the current turn finishes",
						}
					: { kind: "success", text: "Workflow starting" };
			} catch (error: unknown) {
				releasePending();
				stopPendingAbortWatch(pending);
				throw error;
			}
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
			const sessionId = invocation.agent.session.id;
			const pending = pendingNewRuns.get(sessionId);
			if (pending !== undefined) {
				pending.cancelled = true;
				pendingNewRuns.delete(sessionId);
				stopPendingAbortWatch(pending);
				if (pending.phase.kind === "starting") {
					pending.startController.abort({ kind: "cancel" });
					return Promise.resolve({
						kind: "success",
						text: "Queued workflow cancelled",
					});
				}
				if (pending.phase.kind === "queued")
					return Promise.resolve(cancelQueuedRun(effects, pending.phase.queue));
				const queue = queueNewRun(
					effects,
					pending.commandId,
					pending.commandId,
					pending.rawInput,
				);
				return Promise.resolve(cancelQueuedRun(effects, queue));
			}
			const queued = pendingQueuedRun(
				effects.snapshotEvents(),
				effects.sessionId,
			);
			if (queued !== undefined)
				return Promise.resolve(cancelQueuedRun(effects, queued));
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
