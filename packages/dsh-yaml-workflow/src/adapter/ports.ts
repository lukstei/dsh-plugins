/**
 * PURPOSE: The one adapter that maps the runner's ports onto the DSH effects layer.
 * ALLOWED: effects.ts, the runner and state surfaces, record types.
 * FORBIDDEN: Deciding run state; keeping state of its own.
 */

import type { CommandId } from "@deepseek-ai/dsh-commands";
import { SubagentStepError, type WorkflowEffectContext } from "../effects.ts";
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
import { declaredStringOutputNames } from "../subagent-output.ts";
import type { SUBAGENT_CAPABILITY_NAMES } from "../types.ts";

/** What a failed subagent attempt leaves in the log (kept in the serialized failure record). */
type ChildRecord = {
	childId: string;
	presetId?: string | undefined;
	presetBase?: string | undefined;
	presetDropped?:
		| readonly (typeof SUBAGENT_CAPABILITY_NAMES)[number][]
		| undefined;
	stopReason: "error" | "max-tokens" | "refusal";
	/** The failure message recorded for diagnostics. */
	message: string;
};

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
			const route = await effects.validateSubagentRoute(
				request.config,
				signal,
				{
					hasStringOutputs:
						declaredStringOutputNames(request.outputs).length > 0,
				},
			);
			if (!route.valid) throw new Error(route.message);
			const activeState = currentRunState(effects);
			// R2b: retries start a fresh subagent instead of cold-resuming via sendMessage
			// (upstream restoreTarget defaults to delivery: "parent").
			try {
				return await effects.dispatchSubagent(
					{
						type: "subagent",
						promptText: request.promptText,
						stepLabel: request.stepLabel,
						config: request.config,
						...(request.outputs ? { outputs: request.outputs } : {}),
						...(request.output ? { output: request.output } : {}),
						resolvedOutputPaths: { ...request.resolvedOutputPaths },
						...(activeState !== undefined
							? {
									outputContract: {
										runId: activeState.runId,
										stepKey: request.stepLabel,
									},
								}
							: {}),
					},
					signal,
				);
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
		snapshotFile: (path) => effects.snapshotFile(path),
		checkFileWritten: (path, since) => effects.checkFileWritten(path, since),
		resolveOutputPath: (path, base) => effects.resolveOutputPath(path, base),
		ensureScratchDirectory: () => effects.ensureScratchDirectory(),
	};
}
