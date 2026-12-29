/**
 * PURPOSE: Builders of client run fixtures for specs and stories.
 * ALLOWED: the state core types, pure functions.
 * FORBIDDEN: Production imports; React; I/O.
 */

import type { RunState, WaveProgress } from "../state/index.ts";

export const TEST_OWNER = "test-session";

export interface RunStateSpec {
	status: RunState["status"];
	step: number;
	/** Pause kind; a paused run defaults to a gate. */
	reason?: "gate" | "interrupted" | "failed";
	error?: string;
	outputs?: Record<string, string>;
	runId?: string;
	stepCount?: number;
	wave?: WaveProgress;
}

/**
 * Purpose: Build a valid RunState without folding events.
 * Contract: a gate pause resumes after its step, any other pause at it, matching the state core's stored `resumeAt`.
 */
export function runState(spec: RunStateSpec): RunState {
	const base = {
		runId: spec.runId ?? "run-1",
		owner: TEST_OWNER,
		stepCount: spec.stepCount ?? 5,
		outputs: spec.outputs ?? {},
	};
	switch (spec.status) {
		case "running":
			return {
				...base,
				status: "running",
				step: spec.step,
				wave: spec.wave,
				resumedWith: undefined,
				rerun: false,
			};
		case "paused": {
			const kind = spec.reason ?? "gate";
			const resumeAt = kind === "gate" ? spec.step + 1 : spec.step;
			return {
				...base,
				status: "paused",
				step: spec.step,
				wave: spec.wave,
				reason:
					kind === "failed"
						? { kind, resumeAt, error: spec.error ?? "failed" }
						: { kind, resumeAt },
			};
		}
		case "aborted":
			return { ...base, status: "aborted", step: spec.step };
		case "completed":
			return { ...base, status: "completed" };
	}
}
