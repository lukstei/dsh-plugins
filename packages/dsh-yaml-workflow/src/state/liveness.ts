/**
 * PURPOSE: The single repair of a `running` run whose driver is gone (spec section 6, D7).
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; I/O. The caller supplies the liveness fact and appends the returned event.
 */

import type { RunEvent } from "./events.ts";
import type { RunState } from "./run-state.ts";

/**
 * Purpose: The single repair of a `running` run whose driver is gone.
 * Contract:
 * - Inputs: `state` is the current run state; `driverLive` is the caller's liveness fact.
 * - Outputs: a `paused/interrupted` event at the current step for a driver-less running run, otherwise undefined.
 * - Throws: None.
 */
export function repairOrphan(
	state: RunState,
	driverLive: boolean,
): RunEvent | undefined {
	if (state.status !== "running" || driverLive) return undefined;
	return {
		type: "paused",
		runId: state.runId,
		owner: state.owner,
		reason: { kind: "interrupted", resumeAt: state.step },
	};
}
