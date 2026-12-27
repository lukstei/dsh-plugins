import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceSnapshot,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createOpenedStore,
	trackOpenedSessions,
} from "../src/client/opened-sessions.ts";

const sid = (id: string) => id as SessionId;

const summary = (
	id: string,
	updatedAt: number,
	lane?: "reviewAt" | "doneAt" | "heldAt",
	at = 100,
): SessionSummary => ({
	id: sid(id),
	displayTitle: id,
	running: false,
	blank: false,
	updatedAt,
	retainedBy: {},
	projectionValues:
		lane === undefined
			? {}
			: {
					kanban: {
						sessionId: sid(id),
						createdAt: 0,
						links: [],
						[lane]: at,
					},
				},
});

function setup(
	initial: SessionSummary[],
	items: WorkspaceSnapshot["items"] = [],
) {
	let sessions = initial;
	let archived: SessionId[] = [];
	let selectedId: SessionId | undefined;
	let panel = "session-tabs";
	let resolve: Parameters<ISessionTabs["setNextView"]>[0];
	const listeners = new Set<() => void>();
	const selectListeners = new Set<(id: SessionId) => void>();
	const emit = () => {
		for (const listener of listeners) listener();
	};
	const subscribe = (listener: () => void) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	};
	/** The workspace moving on its own: reload restore or auto-advance. */
	const restore = (id: SessionId | undefined) => {
		selectedId = id;
		emit();
	};
	const close = vi.fn((id: SessionId) => {
		if (selectedId !== id) return;
		const next = resolve?.(id);
		// DSH announces a list change while the old session still reads as shown
		emit();
		restore(
			next !== undefined && "sessionId" in next ? next.sessionId : undefined,
		);
	});
	const opened = createOpenedStore();
	const dispose = trackOpenedSessions({
		tabs: {
			getSnapshot: () => ({
				selectedId,
				native: false,
				overlays: new Map(),
				overlayStacks: new Map(),
			}),
			subscribe,
			close,
			setNextView: (next) => {
				resolve = next;
			},
			onSelect: (listener) => {
				selectListeners.add(listener);
				return () => selectListeners.delete(listener);
			},
		},
		opened,
		panel: {
			getSnapshot: () => ({ activePanelId: panel }),
			subscribe,
		},
		sessionsList: {
			getSnapshot: (): SessionListState => ({
				ids: sessions.map((session) => session.id),
				byId: Object.fromEntries(
					sessions.map((session) => [session.id, session]),
				),
				phase: "ready",
				projectionsBySession: {},
			}),
			subscribe,
		},
		workspacesList: {
			getSnapshot: (): WorkspaceSnapshot => ({
				items,
				archivedSessionIds: archived,
				pinnedSessionIds: [],
				state: "idle",
				phase: "ready",
				error: null,
			}),
			subscribe,
		},
		sessionStatus: { getSnapshot: () => new Map(), subscribe },
	});
	return {
		opened,
		ids: () => [...opened.getSnapshot().keys()],
		close,
		dispose,
		restore,
		select: (id: SessionId) => {
			for (const listener of selectListeners) listener(id);
			restore(id);
		},
		selected: () => selectedId,
		next: (id: SessionId) => resolve?.(id),
		setPanel: (next: string) => {
			panel = next;
			emit();
		},
		update: (next: SessionSummary[], nextArchived: SessionId[] = []) => {
			sessions = next;
			archived = nextArchived;
			emit();
		},
	};
}

const live = summary("live", 3000, "reviewAt");
const second = summary("second", 1500, "reviewAt");
const done = summary("done", 2000, "doneAt");
const old = summary("old", 1000, "doneAt");
const finished = (at: number) => summary("live", 3000, "doneAt", at);

describe("opened sessions", () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: 1000 });
		const storage = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("remembers an opened finished session across reloads", () => {
		const view = setup([live, done]);
		view.select(done.id);
		view.select(live.id);
		expect(view.selected()).toBe(live.id);
		expect([...createOpenedStore().getSnapshot().keys()]).toContain(done.id);
	});

	it("records nothing for a session the user did not open", () => {
		const view = setup([live, summary("plain", 1000)]);
		view.restore(sid("plain"));
		view.update([live, summary("plain", 1000)]);
		expect(view.ids()).toEqual([]);
	});

	it("keeps the shown session while its status is unknown", () => {
		const view = setup([live, second]);
		view.select(live.id);
		view.update([summary("live", 3000), second]);
		expect(view.close).not.toHaveBeenCalled();
		view.update([live, second]);
		expect(view.selected()).toBe(live.id);
	});

	it.each(["doneAt", "heldAt"] as const)(
		"moves on once when the shown session gets %s",
		(lane) => {
			const view = setup([live, second]);
			view.select(live.id);
			view.update([summary("live", 3000, lane, 2000), second]);
			expect(view.close).toHaveBeenCalledTimes(1);
			expect(view.selected()).toBe(second.id);
			expect(view.ids()).toEqual([]);
		},
	);

	it("moves on only when the user returns from another panel", () => {
		const view = setup([live, second]);
		view.select(live.id);
		view.setPanel("kanban");
		view.update([finished(2000), second]);
		expect(view.close).not.toHaveBeenCalled();
		expect(view.ids()).toEqual([]);
		view.setPanel("session-tabs");
		expect(view.selected()).toBe(second.id);
	});

	it("moves on from a restored session that finished while away", () => {
		const view = setup([finished(500), second]);
		view.restore(live.id);
		expect(view.selected()).toBe(second.id);
	});

	it("keeps a session opened despite another device's later Done time", () => {
		const view = setup([finished(9000)]);
		view.select(live.id);
		expect(view.close).not.toHaveBeenCalled();
		expect(view.ids()).toEqual([live.id]);
	});

	it("names the next listed row, and the board when none is left", () => {
		const view = setup([live, done, old]);
		view.select(old.id);
		view.select(done.id);
		expect(view.next(done.id)).toEqual({ sessionId: old.id });
		expect(view.next(old.id)).toEqual({ sessionId: live.id });
		view.update([done]);
		expect(view.next(done.id)).toEqual({ panelId: "kanban" });
	});

	it("never names the closed session when two workspaces list it", () => {
		const workspace = (id: string, path: string, members: SessionId[]) => ({
			workspaceId: id as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path,
			title: id,
			sessionIds: members,
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		});
		const view = setup(
			[{ ...done, cwd: "/b" }],
			[workspace("a", "/a", [done.id]), workspace("b", "/b", [])],
		);
		view.select(done.id);
		expect(view.next(done.id)).toEqual({ panelId: "kanban" });
	});

	it("forgets sessions that are archived", () => {
		const view = setup([done, old]);
		view.select(old.id);
		view.select(done.id);
		view.update([done, old], [old.id]);
		expect(view.ids()).toEqual([done.id]);
	});

	it("keeps another window's entry for a session this window has not listed", () => {
		const view = setup([live]);
		createOpenedStore().open(sid("elsewhere"), 1000);
		view.opened.reload();
		expect(view.ids()).toEqual([sid("elsewhere")]);
	});

	it("keeps unsaved changes when saving fails", () => {
		const store = createOpenedStore();
		localStorage.setItem = () => {
			throw new Error("quota exceeded");
		};
		store.open(done.id, 1);
		store.open(old.id, 2);
		store.open(live.id, 3);
		store.remove((id) => id === done.id);
		expect([...store.getSnapshot().keys()]).toEqual([old.id, live.id]);
	});

	it("keeps entries another window saved", () => {
		const first = createOpenedStore();
		const other = createOpenedStore();
		first.open(done.id, 1);
		other.open(old.id, 2);
		first.reload();
		expect([...first.getSnapshot()]).toEqual([
			[done.id, 1],
			[old.id, 2],
		]);
	});
});
