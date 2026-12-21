import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	activeSubagentParentIds,
	isChildSession,
} from "@lukstei/dsh-util/hack/subagent-hierarchy";

/**
 * Counts top-level sessions that are working and not waiting on the user.
 * A parent counts once while any of its subagents is active.
 */
export function countInProgressSessions(
	list: Pick<SessionListState, "ids" | "byId">,
	statuses: SessionStatusSnapshot,
	isSubagent: (sessionId: SessionId) => boolean = (sessionId) =>
		isChildSession(list.byId[sessionId]),
): number {
	// edge case: a subagent waiting on the user still reports running=true,
	// so exclude it from keeping an idle parent counted on the badge.
	const unblockedStatuses = new Map<
		SessionId,
		{ readonly running?: boolean | undefined }
	>();
	for (const [id, status] of statuses) {
		unblockedStatuses.set(
			id,
			status.pendingInteraction !== undefined ? { running: false } : status,
		);
	}
	const activeParents = activeSubagentParentIds(list.byId, unblockedStatuses);
	const activeCandidates = new Set<SessionId>();
	let checkedInList: Set<SessionId> | undefined;
	const consider = (id: SessionId) => {
		const status = statuses.get(id);
		if (status?.pendingInteraction !== undefined) return;
		const summary = list.byId[id];
		const running = status?.running ?? summary?.running ?? false;
		if (!running && !activeParents.has(id)) return;
		// edge case: sessions.subagentAddress scans all summaries on a miss, so skip idle rows.
		if (isSubagent(id)) return;
		activeCandidates.add(id);
	};

	for (const id of list.ids) {
		if (statuses.has(id)) {
			checkedInList ??= new Set();
			checkedInList.add(id);
		}
		consider(id);
	}
	for (const id of statuses.keys()) {
		if (checkedInList?.has(id)) continue;
		consider(id);
	}

	return activeCandidates.size;
}

/** Sets the installed-PWA app-icon badge; a count of 0 clears it. */
export function syncAppBadge(count: number): void {
	if (typeof navigator === "undefined" || !("setAppBadge" in navigator)) return;
	// edge case: the browser rejects when the app is not installed or permission is missing.
	const result =
		count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge();
	result.catch(() => {});
}
