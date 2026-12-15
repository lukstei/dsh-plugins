/**
 * PURPOSE: The single owner of driver liveness and admission: at most one driver per session (spec section 6, invariant 8).
 * ALLOWED: sibling files of runner/ and the state/ public surface.
 * FORBIDDEN: Imports from legacy files; deciding run state.
 */

import { type RunEvent, type RunState, repairOrphan } from "../state/index.ts";

/** In-memory liveness: a driver lives only as long as the process that claimed it. */
export class DriverRegistry {
	readonly #live = new Set<string>();

	/**
	 * Purpose: Claim the session's driver slot.
	 * Contract: Outputs: a release function when the slot was free, otherwise undefined. Releasing twice is harmless.
	 * Throws: None.
	 */
	claim(sessionId: string): (() => void) | undefined {
		if (this.#live.has(sessionId)) return undefined;
		this.#live.add(sessionId);
		return () => {
			this.#live.delete(sessionId);
		};
	}

	/** Whether a driver in this process owns the session's run. */
	isLive(sessionId: string): boolean {
		return this.#live.has(sessionId);
	}

	/**
	 * Purpose: The event that repairs a run whose driver is gone, for every path (attach, resume, new run).
	 * Contract: Outputs: the repair event for a driver-less running run, otherwise undefined. Throws: None.
	 */
	repair(sessionId: string, state: RunState): RunEvent | undefined {
		return repairOrphan(state, this.isLive(sessionId));
	}

	/**
	 * Purpose: Repair for a caller that already holds the session's claim.
	 * Contract: a successful `claim` proves no other driver in this process owns the run, and the claimant is not driving
	 * yet, so a `running` run has lost its driver. Outputs: as `repair`. Throws: None.
	 */
	repairClaimed(state: RunState): RunEvent | undefined {
		return repairOrphan(state, false);
	}
}
