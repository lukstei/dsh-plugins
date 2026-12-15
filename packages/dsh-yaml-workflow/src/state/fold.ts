/**
 * PURPOSE: Owner-scoped fold of a raw event log into the current RunState.
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; an unscoped fold variant.
 */

import { type RunEvent, runEventSchema } from "./events.ts";
import { reduce } from "./reduce.ts";
import type { RunState } from "./run-state.ts";

export interface FoldIssue {
	readonly index: number;
	readonly reason: string;
}

export interface FoldResult {
	readonly state: RunState | undefined;
	readonly issues: readonly FoldIssue[];
}

/**
 * Purpose: Fold a raw event log into the current run state of one owner session.
 * Contract:
 * - Inputs: `log` is raw, unvalidated entries; `owner` is the session whose run is folded.
 * - Outputs: `state` is the run defined by the latest `init` of `owner` (undefined without one); `issues` lists every
 *   malformed entry and every same-owner event that was ignored (illegal transition, event before `init`, or an
 *   event for another runId, per D6).
 * - Throws: None. Events of other owners are skipped silently (D9), they are not issues.
 */
export function fold(log: readonly unknown[], owner: string): FoldResult {
	const issues: FoldIssue[] = [];
	let state: RunState | undefined;
	log.forEach((raw, index) => {
		const parsed = runEventSchema.safeParse(raw);
		if (!parsed.success) {
			issues.push({ index, reason: "malformed event" });
			return;
		}
		const event: RunEvent = parsed.data;
		if (event.owner !== owner) return;
		if (event.type === "init") {
			const started = reduce(undefined, event);
			if (started.ok) state = started.state;
			return;
		}
		const result = reduce(state, event);
		if (result.ok) state = result.state;
		else issues.push({ index, reason: result.reason });
	});
	return { state, issues };
}
