import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import { expect, test, vi } from "vitest";
import * as store from "../src/client/store.ts";
import { createKanbanBoardStore } from "../src/client/use-kanban.ts";

function makeObservable<T>(initial: T): ObservableSnapshot<T> & {
	set(next: T): void;
	listenerCount(): number;
} {
	let value = initial;
	const listeners = new Set<() => void>();
	return {
		getSnapshot: () => value,
		subscribe: (fn) => {
			listeners.add(fn);
			return () => {
				listeners.delete(fn);
			};
		},
		set: (next) => {
			value = next;
			for (const fn of listeners) fn();
		},
		listenerCount: () => listeners.size,
	};
}

function emptySessions(): SessionListState {
	return {
		ids: [],
		byId: {},
		phase: "ready",
		projectionsBySession: {},
	};
}

function emptyWorkspaces(): WorkspaceSnapshot {
	return {
		items: [],
		archivedSessionIds: [],
		pinnedSessionIds: [],
		state: "idle",
		phase: "ready",
		error: null,
	};
}

test("createKanbanBoardStore derives once per source tuple, invalidates on each source, and unsubscribes", () => {
	const spy = vi.spyOn(store, "deriveKanbanBoard");
	const sessions = makeObservable<SessionListState>(emptySessions());
	const workspaces = makeObservable<WorkspaceSnapshot>(emptyWorkspaces());
	const statuses = makeObservable<SessionStatusSnapshot>(new Map());
	const boardStore = createKanbanBoardStore(sessions, workspaces, statuses);

	const first = boardStore.getSnapshot();
	expect(boardStore.getSnapshot()).toBe(first);
	expect(spy).toHaveBeenCalledTimes(1);

	const listener = vi.fn();
	const off = boardStore.subscribe(listener);
	expect(sessions.listenerCount()).toBe(1);
	expect(workspaces.listenerCount()).toBe(1);
	expect(statuses.listenerCount()).toBe(1);

	sessions.set(emptySessions());
	expect(listener).toHaveBeenCalledTimes(1);
	const afterSessions = boardStore.getSnapshot();
	expect(afterSessions).not.toBe(first);
	expect(spy).toHaveBeenCalledTimes(2);

	workspaces.set(emptyWorkspaces());
	expect(listener).toHaveBeenCalledTimes(2);
	const afterWorkspaces = boardStore.getSnapshot();
	expect(afterWorkspaces).not.toBe(afterSessions);
	expect(spy).toHaveBeenCalledTimes(3);

	statuses.set(new Map());
	expect(listener).toHaveBeenCalledTimes(3);
	const afterStatuses = boardStore.getSnapshot();
	expect(afterStatuses).not.toBe(afterWorkspaces);
	expect(spy).toHaveBeenCalledTimes(4);

	off();
	expect(sessions.listenerCount()).toBe(0);
	expect(workspaces.listenerCount()).toBe(0);
	expect(statuses.listenerCount()).toBe(0);
	spy.mockRestore();
});
