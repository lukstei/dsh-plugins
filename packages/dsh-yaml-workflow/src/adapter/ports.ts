/**
 * PURPOSE: The one adapter that maps the runner's ports onto the DSH effects layer.
 * ALLOWED: effects.ts, the runner and state surfaces, record types.
 * FORBIDDEN: Deciding run state; keeping state of its own.
 */

import type { CommandId } from "@deepseek-ai/dsh-commands";
import { SubagentError } from "@deepseek-ai/dsh-subagent";
import { z } from "zod";
import {
	RESUME_UNAVAILABLE_CODES,
	SubagentStepError,
	type WorkflowEffectContext,
} from "../effects.ts";
import { formatSubagentContinuationPrompt } from "../parser.ts";
import {
	type DisplayRecord,
	type RunPorts,
	SubagentFailure,
	type SubagentRequest,
} from "../runner/ports.ts";
import {
	RUN_RECORD_NAME,
	type RunDefinition,
	type RunRecord,
	readRunEvents,
} from "../runner/records.ts";
import { fold, type RunEvent } from "../state/index.ts";
import { SUBAGENT_CAPABILITY_NAMES } from "../types.ts";

/** What a failed subagent attempt leaves in the log so the retry can continue the same child. */
const ChildRecordSchema = z.object({
	childId: z.string(),
	presetId: z.string().optional(),
	presetBase: z.string().optional(),
	presetDropped: z.array(z.enum(SUBAGENT_CAPABILITY_NAMES)).optional(),
	stopReason: z.enum(["error", "max-tokens", "refusal"]),
	/** The failure message the continuation prompt quotes. */
	message: z.string(),
});

type ChildRecord = z.infer<typeof ChildRecordSchema>;

/** Outputs: the child to continue, or undefined for a first try or a record that is not one of ours. */
function parseChildRecord(record: string | undefined): ChildRecord | undefined {
	if (record === undefined) return undefined;
	try {
		const parsed = ChildRecordSchema.safeParse(JSON.parse(record));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

/** Appends one `wf-run` record through the legacy write path. */
export function writeRunRecord(
	effects: WorkflowEffectContext,
	record: RunRecord,
): void {
	effects.appendRecord({
		commandId: `wf-run-${effects.snapshotEvents().length}` as CommandId,
		name: RUN_RECORD_NAME,
		args: JSON.stringify(record),
		done: { kind: "success", text: `Workflow ${record.kind} recorded` },
	});
}

/** The run state `sessionId` owns, folded from its session log. */
export function runStateOfLog(
	log: readonly { readonly type: string; readonly data?: unknown }[],
	sessionId: string,
) {
	return fold(readRunEvents(log), sessionId).state;
}

/** The run state of the effects' own session, folded from the log. */
export function currentRunState(effects: WorkflowEffectContext) {
	return runStateOfLog(effects.snapshotEvents(), effects.sessionId);
}

export function recordDefinition(
	effects: WorkflowEffectContext,
	def: RunDefinition,
): void {
	writeRunRecord(effects, { kind: "def", def });
}

export function createPorts(effects: WorkflowEffectContext): RunPorts {
	return {
		modelShortcuts: effects.modelShortcuts,
		state: () => currentRunState(effects),
		append: (event: RunEvent) =>
			writeRunRecord(effects, { kind: "event", event }),
		record: (display: DisplayRecord) =>
			writeRunRecord(effects, { kind: "display", display }),
		async dispatchPrompt(promptText, stepLabel) {
			return effects.dispatchPrompt({ type: "prompt", promptText, stepLabel });
		},
		async dispatchSubagent(request: SubagentRequest, signal) {
			const route = await effects.validateSubagentRoute(request.config, signal);
			if (!route.valid) throw new Error(route.message);
			const previous = effects.canContinueSubagent(request.config)
				? parseChildRecord(request.previousFailure)
				: undefined;
			const dispatch = (resume: ChildRecord | undefined) =>
				effects.dispatchSubagent(
					{
						type: "subagent",
						promptText:
							resume === undefined
								? request.promptText
								: formatSubagentContinuationPrompt({
										stopReason: resume.stopReason,
										message: resume.message,
									}),
						stepLabel: request.stepLabel,
						config: request.config,
						...(request.outputSchema
							? { outputSchema: request.outputSchema }
							: {}),
						...(request.outputs ? { outputs: request.outputs } : {}),
						...(request.output ? { output: request.output } : {}),
						resolvedOutputPaths: { ...request.resolvedOutputPaths },
						...(resume
							? {
									resumeChildId: resume.childId,
									...(resume.presetId
										? { resumePresetId: resume.presetId }
										: {}),
									...(resume.presetBase
										? { resumePresetBase: resume.presetBase }
										: {}),
									...(resume.presetDropped
										? { resumePresetDropped: resume.presetDropped }
										: {}),
								}
							: {}),
					},
					signal,
				);
			try {
				if (previous === undefined) return await dispatch(undefined);
				try {
					return await dispatch(previous);
				} catch (error: unknown) {
					// edge case: only a child that cannot be resumed falls back to a fresh start; anything else is a real failure.
					if (
						signal.aborted ||
						!(
							error instanceof SubagentError &&
							RESUME_UNAVAILABLE_CODES.has(error.code)
						)
					)
						throw error;
					effects.logInfo(
						`Could not continue subagent child '${previous.childId}' (${error.code}): ${error.message}. Starting a fresh subagent instead.`,
					);
				}
				return await dispatch(undefined);
			} catch (error: unknown) {
				if (!(error instanceof SubagentStepError)) throw error;
				const record: ChildRecord = {
					childId: error.childId,
					presetId: error.presetId,
					presetBase: error.presetBase,
					presetDropped: error.presetDropped && [...error.presetDropped],
					stopReason: error.stopReason,
					message: error.diagnostic ?? "",
				};
				throw new SubagentFailure(error.message, JSON.stringify(record));
			}
		},
		checkFileWritten: (path) => effects.checkFileWritten(path),
		resolveOutputPath: (path, base) => effects.resolveOutputPath(path, base),
		ensureScratchDirectory: () => effects.ensureScratchDirectory(),
	};
}
