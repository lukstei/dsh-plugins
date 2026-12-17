/**
 * Purpose: Decide which Sidecar timeline rows show collapsed and whether Show earlier has anything to fold.
 * Contract:
 * - Inputs: the flow in display order (oldest first, current goal excluded) and a classifier per row.
 * - Outputs: the rows to list, and whether the collapsed view hides any row.
 * - Errors: none; the function is pure and never reads the DOM or the card state.
 */

/**
 * How the window treats a row.
 * - goal: a past goal; folds under Show earlier and is never countable.
 * - open: an unresolved problem; always listed and never counted.
 * - countable: a goal refinement or commit; counted toward the recent window.
 * - resolved: a resolved problem; folds under Show earlier and is never listed collapsed.
 */
export type RowClass = "goal" | "open" | "countable" | "resolved";

/** Countable rows listed while collapsed; the newest ones win. */
export const RECENT_ROWS = 3;

export interface TimelineWindow<T> {
	/** The rows to draw collapsed, in the same order as the flow. */
	readonly listed: readonly T[];
	/** Whether the collapsed view hides at least one row, so Show earlier has content. */
	readonly earlierAvailable: boolean;
}

/**
 * Window the flow for the collapsed view: every open row plus the newest RECENT_ROWS countable rows.
 * Resolved problems are excluded before the window is applied, so they never take a slot.
 * @param flow - rows oldest first, current goal excluded.
 * @param classify - the class of each row.
 * @returns the listed rows and whether Show earlier has anything to fold.
 */
export function windowTimeline<T>(
	flow: readonly T[],
	classify: (row: T) => RowClass,
): TimelineWindow<T> {
	const countable = flow.filter((row) => classify(row) === "countable");
	const recent = new Set<T>(countable.slice(-RECENT_ROWS));
	const collapsed = flow.filter((row) => {
		const kind = classify(row);
		return kind === "open" || (kind === "countable" && recent.has(row));
	});
	return {
		listed: collapsed,
		earlierAvailable: collapsed.length < flow.length,
	};
}
