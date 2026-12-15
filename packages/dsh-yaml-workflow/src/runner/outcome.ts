/**
 * PURPOSE: The single mapping from the outcome of one step attempt to the events that record it (spec section 5, D3-D5).
 * ALLOWED: the state/ public surface.
 * FORBIDDEN: Imports from legacy files; I/O; deciding state any other way than by returning events.
 */

import type { RunEvent, RunningState } from "../state/index.ts";

/** What stopped the step from finishing, as reported by the signal the runner watched. */
export type StopSignal = "discard" | "pause" | "none";

export interface StepOutcome {
	/** The step ran to its end and its outputs are recorded. */
	readonly finished: boolean;
	/** The step declares a gate: after finishing, the run pauses for the user. */
	readonly gated: boolean;
	/** Why the attempt was cut short; `none` when nothing signalled. */
	readonly signal: StopSignal;
	/** The agent context was unloaded under the step (an interruption, not a failure). */
	readonly inactiveContext: boolean;
	/** A turn ended without finishing and without any signal (a user stop, D3). */
	readonly silentStop: boolean;
	/** Failure message of the step, if it threw. */
	readonly error: string | undefined;
}

/**
 * Purpose: Map a step attempt's outcome to the events to append.
 * Contract:
 * - Inputs: `state` is the running state the attempt started from; `outcome` is what the runner observed.
 * - Outputs: the events in append order. Precedence (D4): a finished step counts as completed even when a signal arrived
 *   later (completion beats a late abort), a gate then pauses after it; otherwise discard > pause > failure.
 *   Interruptions (pause signal, inactive context, silent stop) pause at the step to re-run it; a failure pauses with
 *   its error. A gate pauses on the gated step with `resumeAt` one past it.
 * - Throws: None.
 */
export function outcomeToEvents(
	state: RunningState,
	outcome: StepOutcome,
): readonly RunEvent[] {
	const env = { runId: state.runId, owner: state.owner };
	if (outcome.finished && outcome.error === undefined) {
		if (outcome.gated) {
			return [
				{
					...env,
					type: "paused",
					reason: { kind: "gate", resumeAt: state.step + 1 },
				},
			];
		}
		return [{ ...env, type: "step-completed", step: state.step }];
	}
	if (outcome.signal === "discard") return [{ ...env, type: "aborted" }];
	if (
		outcome.signal === "pause" ||
		outcome.inactiveContext ||
		outcome.silentStop
	) {
		return [
			{
				...env,
				type: "paused",
				reason: { kind: "interrupted", resumeAt: state.step },
			},
		];
	}
	return [
		{
			...env,
			type: "paused",
			reason: {
				kind: "failed",
				resumeAt: state.step,
				error: outcome.error === undefined ? "Unknown error" : outcome.error,
			},
		},
	];
}
