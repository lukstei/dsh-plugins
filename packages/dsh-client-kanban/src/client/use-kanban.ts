import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { deriveKanbanBoard, type KanbanBoard } from "./store.ts";

/**
 * Purpose: Subscribe to an ObservableSnapshot reactive store.
 * Contract:
 * - Inputs: ObservableSnapshot store.
 * - Outputs: Current snapshot value T.
 * - Throws / Errors: Never throws.
 */
export function useStore<T>(store: ObservableSnapshot<T>): T {
	return useSyncExternalStore(
		useCallback((cb) => store.subscribe(cb), [store]),
		useCallback(() => store.getSnapshot(), [store]),
	);
}

/**
 * Single derived KanbanBoard store shared across plugin surfaces that do not pass
 * custom `now`/`opened` inputs. Recomputes at most once per distinct tuple of
 * source snapshots regardless of subscriber execution order.
 */
export function createKanbanBoardStore(
	sessionsList: ObservableSnapshot<SessionListState>,
	workspacesList: ObservableSnapshot<WorkspaceSnapshot>,
	sessionStatus: ObservableSnapshot<SessionStatusSnapshot>,
): ObservableSnapshot<KanbanBoard> {
	let lastSessions: SessionListState | undefined;
	let lastWorkspaces: WorkspaceSnapshot["items"] | undefined;
	let lastStatus: SessionStatusSnapshot | undefined;
	let current: KanbanBoard | undefined;

	const getSnapshot = (): KanbanBoard => {
		const sessions = sessionsList.getSnapshot();
		const workspaces = workspacesList.getSnapshot().items;
		const status = sessionStatus.getSnapshot();
		if (
			current !== undefined &&
			sessions === lastSessions &&
			workspaces === lastWorkspaces &&
			status === lastStatus
		) {
			return current;
		}
		lastSessions = sessions;
		lastWorkspaces = workspaces;
		lastStatus = status;
		current = deriveKanbanBoard(sessions, workspaces, status);
		return current;
	};

	const subscribe = (listener: () => void): (() => void) => {
		const offList = sessionsList.subscribe(listener);
		const offWorkspaces = workspacesList.subscribe(listener);
		const offStatus = sessionStatus.subscribe(listener);
		return () => {
			offList();
			offWorkspaces();
			offStatus();
		};
	};

	return { getSnapshot, subscribe };
}

/**
 * Purpose: React hook subscribing to session and workspace stores and providing derived KanbanBoard state.
 * Contract:
 * - Inputs: Observable snapshots for sessionsList, workspacesList, sessionStatus, optional timestamp now, and when the user opened each session.
 * - Outputs: Derived KanbanBoard model.
 * - Throws / Errors: Never throws.
 */
export function useKanban(
	sessionsList: ObservableSnapshot<SessionListState>,
	workspacesList: ObservableSnapshot<WorkspaceSnapshot>,
	sessionStatus: ObservableSnapshot<SessionStatusSnapshot>,
	now?: number,
	opened?: ReadonlyMap<SessionId, number>,
): KanbanBoard {
	const sessions = useStore(sessionsList);
	const workspaces = useStore(workspacesList);
	const status = useStore(sessionStatus);

	return useMemo(
		() => deriveKanbanBoard(sessions, workspaces.items, status, now, opened),
		[sessions, workspaces.items, status, now, opened],
	);
}
