/**
 * Purpose: Remember the last time the client was active and decide when a long break opens the Kanban board.
 * Contract:
 * - Inputs: optional `localStorage`, timestamps in milliseconds, active sidebar mode and a board selector.
 * - Outputs: a persisted timestamp and whether the restored session should give way to the board.
 * - Throws / Errors: Never throws; unavailable or failing storage behaves as a first visit.
 */
import type { SidebarViewMode } from "./sidebar-mode.ts";

export const LAST_ACTIVE_STORAGE_KEY = "dsh-client-kanban:last-active:v1";
/** A break at least this long starts on the board instead of the last session. */
export const LONG_BREAK_MS = 12 * 60 * 60 * 1000;

/**
 * Purpose: Check whether more than the long break passed since the previous active time.
 * Contract:
 * - Inputs: previous active timestamp (absent on a first visit) and current timestamp.
 * - Outputs: true when the stored timestamp is valid and at least `LONG_BREAK_MS` old.
 * - Throws / Errors: Never throws.
 */
export function isLongBreak(
	lastActiveAt: number | undefined,
	now: number,
): boolean {
	return (
		lastActiveAt !== undefined &&
		Number.isFinite(lastActiveAt) &&
		now - lastActiveAt >= LONG_BREAK_MS
	);
}

/**
 * Purpose: Read the last persisted active timestamp.
 * Contract:
 * - Inputs: `localStorage` when available.
 * - Outputs: finite timestamp, or undefined when absent, malformed or unreadable.
 * - Throws / Errors: Never throws.
 */
export function readLastActive(): number | undefined {
	if (typeof localStorage === "undefined") return undefined;
	try {
		const raw = localStorage.getItem(LAST_ACTIVE_STORAGE_KEY);
		if (raw === null) return undefined;
		const value = Number(raw);
		return Number.isFinite(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Purpose: Persist the current active timestamp.
 * Contract:
 * - Inputs: current timestamp in milliseconds.
 * - Outputs: void; storage failures leave the board and session restoration working.
 * - Throws / Errors: Never throws.
 */
export function writeLastActive(now: number): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(LAST_ACTIVE_STORAGE_KEY, String(now));
	} catch {
		// storage isolation: the break timer is optional
	}
}

/**
 * Purpose: Decide whether returning to the app should show the board instead of the last session.
 * Contract:
 * - Inputs: previous active timestamp, current time, active sidebar mode and board selector.
 * - Outputs: true when Kanban mode was active before the long break and the board was selected.
 * - Throws / Errors: Propagates `selectBoard` failures; Kanban registers its main panel before this runs.
 */
export function resetBoardAfterLongBreak({
	lastActiveAt,
	now,
	sidebarMode,
	selectBoard,
}: {
	readonly lastActiveAt: number | undefined;
	readonly now: number;
	readonly sidebarMode: SidebarViewMode;
	readonly selectBoard: () => void;
}): boolean {
	if (sidebarMode !== "kanban" || !isLongBreak(lastActiveAt, now)) return false;
	selectBoard();
	return true;
}
