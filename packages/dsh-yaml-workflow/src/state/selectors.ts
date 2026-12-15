/**
 * PURPOSE: Shared read-side questions about a RunState (runner, tool offer and client all call these).
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; recomputing resume positions (they are stored in the pause reason).
 */

import type { RunState } from "./run-state.ts";

export type StepDisplay =
	| "done"
	| "running"
	| "paused"
	| "failed"
	| "aborted"
	| "pending";

/**
 * Purpose: Whether a resume request is eligible.
 * Contract: Inputs: a run state. Outputs: true only for a paused run. Throws: None.
 */
export const canResume = (state: RunState): boolean =>
	state.status === "paused";

/**
 * Purpose: Whether a discard request is eligible.
 * Contract: Inputs: a run state. Outputs: true for a running or paused run. Throws: None.
 */
export const canDiscard = (state: RunState): boolean =>
	state.status === "running" || state.status === "paused";

/**
 * Purpose: Whether the run can no longer change.
 * Contract: Inputs: a run state. Outputs: true for completed and aborted runs. Throws: None.
 */
export const isTerminal = (state: RunState): boolean =>
	state.status === "completed" || state.status === "aborted";

/**
 * Purpose: The stored step a resume continues at.
 * Contract: Inputs: a run state. Outputs: the pause's `resumeAt` for a paused run, otherwise undefined. Throws: None.
 */
export function resumeAt(state: RunState): number | undefined {
	return state.status === "paused" ? state.reason.resumeAt : undefined;
}

/**
 * Purpose: Whether the `save_output` tool is offered.
 * Contract: Inputs: a run state. Outputs: true only for a running run. Throws: None.
 */
export const offerSaveOutput = (state: RunState): boolean =>
	state.status === "running";

/**
 * Purpose: Per-step display status for the whole workflow.
 * Contract: Inputs: a run state. Outputs: one entry per step; earlier steps are done, later ones pending, and the
 * current step shows the run's status (a failed pause shows `failed`, an abort shows `aborted`). Throws: None.
 */
export function stepDisplay(state: RunState): readonly StepDisplay[] {
	return Array.from({ length: state.stepCount }, (_, i): StepDisplay => {
		if (state.status === "completed") return "done";
		if (i < state.step) return "done";
		if (i > state.step) return "pending";
		if (state.status === "running") return "running";
		if (state.status === "aborted") return "aborted";
		return state.reason.kind === "failed" ? "failed" : "paused";
	});
}
