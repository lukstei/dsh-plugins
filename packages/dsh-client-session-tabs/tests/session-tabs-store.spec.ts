declare module "@deepseek-ai/dsh-client-ui-slots" {
	interface SlotFactoryMap {
		"sessionTabs.test": { scope: "session" };
	}
}

import type {
	ISessions,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import {
	SESSION_TABS_STORAGE_KEY,
	sessionTabsStore,
} from "../src/client/session-tabs-store.ts";

function createMockSessions(): {
	sessions: ISessions;
	retained: Map<SessionId, { release: () => void }>;
	setList: (next: {
		phase?: "pending" | "ready";
		ids?: SessionId[];
		byId?: Record<string, unknown>;
	}) => void;
} {
	const retained = new Map<SessionId, { release: () => void }>();
	const sessionsList = {
		phase: "ready" as "pending" | "ready",
		ids: [] as SessionId[],
		byId: {} as Record<string, unknown>,
	};
	const sessions = {
		retain: vi.fn((id: SessionId) => {
			const release = vi.fn(() => {
				retained.delete(id);
			});
			const ref = { release, sessionId: id } as unknown as SessionReference;
			retained.set(id, { release });
			return ref;
		}),
		list: {
			getSnapshot: () => sessionsList,
		},
	} as unknown as ISessions;
	return {
		sessions,
		retained,
		setList: (next) => {
			if (next.phase !== undefined) sessionsList.phase = next.phase;
			if (next.ids !== undefined) sessionsList.ids = next.ids;
			if (next.byId !== undefined) sessionsList.byId = next.byId;
		},
	};
}

function createMockLocalStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (key: string) => store.get(key) ?? null,
		key: (index: number) => Array.from(store.keys())[index] ?? null,
		removeItem: (key: string) => store.delete(key),
		setItem: (key: string, value: string) => store.set(key, String(value)),
	};
}

describe("SessionTabsStore", () => {
	const sid = (id: string) => id as SessionId;

	let sessions: ISessions;
	let retained: Map<SessionId, { release: () => void }>;
	let setList: ReturnType<typeof createMockSessions>["setList"];
	let selectPanel: Mock<(id: string | null) => void>;
	let openSession: Mock<(id: SessionId) => void>;
	let activePanel: string | null;

	beforeEach(() => {
		const mock = createMockSessions();
		sessions = mock.sessions;
		retained = mock.retained;
		setList = mock.setList;
		selectPanel = vi.fn<(id: string | null) => void>((id) => {
			activePanel = id;
		});
		openSession = vi.fn<(id: SessionId) => void>();
		sessionTabsStore.setNextView(undefined);
		activePanel = null;
		sessionTabsStore.setCallbacks(
			selectPanel,
			openSession,
			() => sessions,
			() => activePanel,
		);
		sessionTabsStore.clear();
	});

	afterEach(() => {
		sessionTabsStore.clear();
		vi.unstubAllGlobals();
	});

	it("initializes with an empty state", () => {
		expect(sessionTabsStore.getSnapshot()).toEqual({
			selectedId: undefined,
			native: false,
			overlays: new Map(),
			overlayStacks: new Map(),
		});
	});

	describe("select", () => {
		it("retains the session, shows it and switches the panel", () => {
			sessionTabsStore.select(sid("s1"));
			const state = sessionTabsStore.getSnapshot();
			expect(state.selectedId).toBe(sid("s1"));
			expect(state.native).toBe(false);
			expect(retained.has(sid("s1"))).toBe(true);
			expect(selectPanel).toHaveBeenCalledWith("session-tabs");
		});

		it("releases the previous session when it switches", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.select(sid("s2"));
			expect(retained.has(sid("s1"))).toBe(false);
			expect(retained.has(sid("s2"))).toBe(true);
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s2"));
		});

		it("keeps only one reference across repeated selects", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.select(sid("s1"));
			expect(retained.size).toBe(1);
		});

		it("leaves the native view", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.openNative();
			sessionTabsStore.select(sid("s2"));
			expect(sessionTabsStore.getSnapshot().native).toBe(false);
		});
	});

	describe("onSelect", () => {
		it("reports opens and handoffs before publishing, not automatic moves", () => {
			const log: string[] = [];
			const off = sessionTabsStore.onSelect((id) => log.push(`select ${id}`));
			const unsubscribe = sessionTabsStore.subscribe(() =>
				log.push(`show ${sessionTabsStore.getSnapshot().selectedId}`),
			);
			sessionTabsStore.setNextView(() => ({ sessionId: sid("next") }));
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.replace(sid("s1"), sid("s2"));
			sessionTabsStore.replace(sid("other"), sid("s3"));
			sessionTabsStore.close(sid("s2"));
			expect(log).toEqual([
				"select s1",
				"show s1",
				"select s2",
				"show s2",
				"show s2",
				"show next",
			]);
			off();
			unsubscribe();
		});
	});

	describe("close", () => {
		const nextIs = (id: string) =>
			sessionTabsStore.setNextView(() => ({ sessionId: sid(id) }));

		it("shows the session the list owner names", () => {
			nextIs("s2");
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.close(sid("s1"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s2"));
			expect([...retained.keys()]).toEqual([sid("s2")]);
			expect(selectPanel).toHaveBeenLastCalledWith("session-tabs");
		});

		it("shows the panel the list owner names when no session is left", () => {
			sessionTabsStore.setNextView(() => ({ panelId: "kanban" }));
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.close(sid("s1"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBeUndefined();
			expect(retained.size).toBe(0);
			expect(selectPanel).toHaveBeenLastCalledWith("kanban");
		});

		it("shows the native view without a list owner", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.close(sid("s1"));
			expect(selectPanel).toHaveBeenLastCalledWith(null);
		});

		it("never pulls the user off another panel", () => {
			nextIs("s2");
			sessionTabsStore.select(sid("s1"));
			activePanel = "settings";
			selectPanel.mockClear();
			sessionTabsStore.close(sid("s1"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s2"));
			expect(selectPanel).not.toHaveBeenCalled();
		});

		it("only drops the windows of a session that is not shown", () => {
			sessionTabsStore.select(sid("s2"));
			sessionTabsStore.open(
				sid("s2"),
				{
					kind: "file",
					address: "session:s2:/a.ts",
					ownerSessionId: sid("s2"),
					path: "/a.ts",
				},
				{ stack: true },
			);
			sessionTabsStore.select(sid("s1"));
			selectPanel.mockClear();
			sessionTabsStore.close(sid("s2"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s1"));
			expect(sessionTabsStore.getSnapshot().overlays.size).toBe(0);
			expect(selectPanel).not.toHaveBeenCalled();
		});

		it("is the path an archived session takes", () => {
			nextIs("s2");
			sessionTabsStore.select(sid("s1"));
			setList({ ids: [sid("s1"), sid("s2")], byId: { s1: {}, s2: {} } });
			sessionTabsStore.syncSessions(sessions, new Set([sid("s1")]));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s2"));
		});
	});

	describe("replace (handoff)", () => {
		it("shows the launched session in place of the shown one", () => {
			setList({ byId: { s2: { id: sid("s2") } } });
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.replace(sid("s1"), sid("s2"));
			const state = sessionTabsStore.getSnapshot();
			expect(state.selectedId).toBe(sid("s2"));
			expect(retained.has(sid("s1"))).toBe(false);
			expect(retained.has(sid("s2"))).toBe(true);
			expect(selectPanel).toHaveBeenLastCalledWith("session-tabs");
		});

		it("moves the selection but stays on another panel", () => {
			setList({ byId: { s2: { id: sid("s2") } } });
			sessionTabsStore.select(sid("s1"));
			activePanel = "kanban";
			selectPanel.mockClear();
			sessionTabsStore.replace(sid("s1"), sid("s2"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s2"));
			expect(selectPanel).not.toHaveBeenCalled();
		});

		it("leaves the native view for the launched session", () => {
			setList({ byId: { s2: { id: sid("s2") } } });
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.openNative();
			sessionTabsStore.replace(sid("s1"), sid("s2"));
			expect(sessionTabsStore.getSnapshot().native).toBe(false);
			expect(selectPanel).toHaveBeenLastCalledWith("session-tabs");
		});

		it("does not steal the view when the old session is not shown", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.replace(sid("s9"), sid("s8"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s1"));
		});
	});

	describe("openStandalone", () => {
		it("closes the old root and its windows and promotes the session window", () => {
			const live = new Set<{ release: ReturnType<typeof vi.fn> }>();
			const customSessions = {
				retain: vi.fn(() => {
					const reference = {
						release: vi.fn(() => {
							live.delete(reference);
						}),
					};
					live.add(reference);
					return reference;
				}),
				list: {
					getSnapshot: () => ({
						phase: "ready",
						ids: [],
						byId: {
							s1: { id: sid("s1"), displayTitle: "Root" },
							s2: { id: sid("s2"), displayTitle: "Window" },
							s3: { id: sid("s3"), displayTitle: "Above" },
						},
					}),
				},
			} as unknown as ISessions;
			sessionTabsStore.setCallbacks(
				selectPanel,
				openSession,
				() => customSessions,
				() => activePanel,
			);
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "session",
					target: sid("s2"),
				},
				{ stack: true },
			);
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "session",
					target: sid("s3"),
				},
				{ stack: true },
			);
			const selected: string[] = [];
			const off = sessionTabsStore.onSelect((id) => selected.push(id));
			sessionTabsStore.openStandalone(sid("s2"));
			off();
			const state = sessionTabsStore.getSnapshot();
			expect(state.selectedId).toBe(sid("s2"));
			expect(state.overlayStacks.size).toBe(0);
			expect(state.overlays.size).toBe(0);
			expect(live.size).toBe(1);
			expect(selected).toEqual([sid("s2")]);
			expect(selectPanel).toHaveBeenLastCalledWith("session-tabs");
		});

		it("ignores sessions that are not windows of the shown root", () => {
			setList({ byId: { s2: { id: sid("s2") } } });
			sessionTabsStore.select(sid("s1"));
			const listener = vi.fn();
			sessionTabsStore.subscribe(listener);
			sessionTabsStore.openStandalone(sid("s2"));
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s1"));
			expect(listener).not.toHaveBeenCalled();
		});
	});

	describe("native view", () => {
		it("opens the shown session natively and returns", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.openNative();
			expect(sessionTabsStore.getSnapshot().native).toBe(true);
			expect(openSession).toHaveBeenCalledWith(sid("s1"));
			expect(selectPanel).toHaveBeenLastCalledWith(null);
			sessionTabsStore.closeNative();
			expect(sessionTabsStore.getSnapshot().native).toBe(false);
			expect(selectPanel).toHaveBeenLastCalledWith("session-tabs");
		});

		it("does nothing without a shown session", () => {
			sessionTabsStore.openNative();
			expect(sessionTabsStore.getSnapshot().native).toBe(false);
			expect(openSession).not.toHaveBeenCalled();
		});
	});

	describe("overlays", () => {
		it("stacks file windows on the shown session", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/a.ts",
					ownerSessionId: sid("s1"),
					path: "/a.ts",
				},
				{ stack: true },
			);
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/b.ts",
					ownerSessionId: sid("s1"),
					path: "/b.ts",
				},
				{ stack: true },
			);
			const state = sessionTabsStore.getSnapshot();
			expect(state.overlayStacks.get(sid("s1"))).toHaveLength(2);
			expect(state.overlays.get(sid("s1"))).toMatchObject({ path: "/b.ts" });
		});

		it("drops the existing stack when opening from the bottom", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/a.ts",
					ownerSessionId: sid("s1"),
					path: "/a.ts",
				},
				{ stack: true },
			);
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/b.ts",
					ownerSessionId: sid("s1"),
					path: "/b.ts",
				},
				{ from: 0 },
			);
			expect(
				sessionTabsStore.getSnapshot().overlayStacks.get(sid("s1")),
			).toHaveLength(1);
		});

		it("replaces the open windows unless asked to stack", () => {
			sessionTabsStore.select(sid("s1"));
			const file = (path: string) => ({
				kind: "file" as const,
				address: `session:s1:${path}`,
				ownerSessionId: sid("s1"),
				path,
			});
			sessionTabsStore.open(sid("s1"), file("/a.ts"));
			sessionTabsStore.open(sid("s1"), file("/b.ts"), { stack: true });
			sessionTabsStore.open(sid("s1"), file("/c.ts"));
			expect(
				sessionTabsStore
					.getSnapshot()
					.overlayStacks.get(sid("s1"))
					?.map((window) => (window.kind === "file" ? window.path : "?")),
			).toEqual(["/c.ts"]);
		});

		it("drops the windows from a position before pushing", () => {
			sessionTabsStore.select(sid("s1"));
			const file = (path: string) => ({
				kind: "file" as const,
				address: `session:s1:${path}`,
				ownerSessionId: sid("s1"),
				path,
			});
			const paths = () =>
				sessionTabsStore
					.getSnapshot()
					.overlayStacks.get(sid("s1"))
					?.map((entry) => (entry.kind === "file" ? entry.path : entry.kind));
			for (const path of ["/a.ts", "/b.ts", "/c.ts"]) {
				sessionTabsStore.open(sid("s1"), file(path), { stack: true });
			}
			// a window already on that position and on top stays as it is
			sessionTabsStore.open(sid("s1"), file("/c.ts"), { from: 2 });
			sessionTabsStore.open(sid("s1"), file("/c.ts"), { from: 3 });
			expect(paths()).toEqual(["/a.ts", "/b.ts", "/c.ts"]);
			sessionTabsStore.open(sid("s1"), file("/d.ts"), { from: 1 });
			expect(paths()).toEqual(["/a.ts", "/d.ts"]);
		});

		it("closes from an index and above", () => {
			sessionTabsStore.select(sid("s1"));
			for (const path of ["/a.ts", "/b.ts", "/c.ts"]) {
				sessionTabsStore.open(
					sid("s1"),
					{
						kind: "file",
						address: `session:s1:${path}`,
						ownerSessionId: sid("s1"),
						path,
					},
					{ stack: true },
				);
			}
			sessionTabsStore.closeOverlay(sid("s1"), 1);
			expect(
				sessionTabsStore.getSnapshot().overlayStacks.get(sid("s1")),
			).toHaveLength(1);
			sessionTabsStore.closeOverlay(sid("s1"));
			expect(sessionTabsStore.getSnapshot().overlays.has(sid("s1"))).toBe(
				false,
			);
		});

		it("keeps a previous session's stack while another session is shown", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/a.ts",
					ownerSessionId: sid("s1"),
					path: "/a.ts",
				},
				{ stack: true },
			);
			sessionTabsStore.select(sid("s2"));
			expect(sessionTabsStore.getSnapshot().overlays.has(sid("s1"))).toBe(true);
			sessionTabsStore.select(sid("s1"));
			expect(
				sessionTabsStore.getSnapshot().overlays.get(sid("s1")),
			).toMatchObject({ path: "/a.ts" });
		});

		it("opens a session window over the shown session and releases it on close", () => {
			setList({
				byId: {
					s2: { id: sid("s2"), displayTitle: "Second" },
				},
			});
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{ kind: "session", target: sid("s2") },
				{ stack: true },
			);
			expect(
				sessionTabsStore.getSnapshot().overlays.get(sid("s1")),
			).toMatchObject({
				kind: "session",
				title: "Second",
			});
			sessionTabsStore.closeOverlay(sid("s1"));
			expect(retained.has(sid("s2"))).toBe(false);
		});
	});

	describe("window hosts", () => {
		const file = {
			kind: "file",
			address: "session:s1:/a.ts",
			ownerSessionId: sid("s1"),
			path: "/a.ts",
		} as const;

		it("keeps a late window on its own host, not on the shown session", () => {
			sessionTabsStore.select(sid("s2"));
			sessionTabsStore.open(sid("s1"), file, { stack: true });
			const { overlays } = sessionTabsStore.getSnapshot();
			expect(overlays.has(sid("s1"))).toBe(true);
			expect(overlays.has(sid("s2"))).toBe(false);
		});

		it("puts a window from a session subwindow on the pane holding it", () => {
			setList({ byId: { s2: { id: sid("s2"), displayTitle: "Second" } } });
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{ kind: "session", target: sid("s2") },
				{ stack: true },
			);
			sessionTabsStore.open(sid("s2"), file, { stack: true });
			const { overlayStacks } = sessionTabsStore.getSnapshot();
			expect(overlayStacks.get(sid("s1"))).toHaveLength(2);
			expect(overlayStacks.has(sid("s2"))).toBe(false);
		});
	});

	describe("syncSessions", () => {
		it("prunes stacks and clears a vanished selection", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "session:s1:/a.ts",
					ownerSessionId: sid("s1"),
					path: "/a.ts",
				},
				{ stack: true },
			);
			setList({ ids: [], byId: {} });
			sessionTabsStore.syncSessions(sessions, new Set());
			expect(sessionTabsStore.getSnapshot().selectedId).toBeUndefined();
			expect(sessionTabsStore.getSnapshot().overlays.size).toBe(0);
			expect(retained.size).toBe(0);
		});

		it("keeps an archived session out of the workspace even if it still exists", () => {
			sessionTabsStore.select(sid("s1"));
			setList({ ids: [sid("s1")], byId: { s1: { id: sid("s1") } } });
			sessionTabsStore.syncSessions(sessions, new Set([sid("s1")]));
			expect(sessionTabsStore.getSnapshot().selectedId).toBeUndefined();
		});
	});

	describe("persistence", () => {
		beforeEach(() => {
			vi.stubGlobal("localStorage", createMockLocalStorage());
			vi.stubGlobal("sessionStorage", createMockLocalStorage());
		});

		it("restores every window stack and file scroll position after a reload", () => {
			setList({
				ids: [sid("s1"), sid("s2"), sid("sub")],
				byId: { s1: {}, s2: {}, sub: {} },
			});
			sessionTabsStore.select(sid("s2"));
			sessionTabsStore.open(
				sid("s2"),
				{
					kind: "slot",
					slotName: "sessionTabs.test",
					title: "Review",
					props: { a: 1 },
				},
				{ stack: true },
			);
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "file",
					address: "dsh-resource://file/session/s1/a.ts",
					ownerSessionId: sid("s1"),
					path: "a.ts",
				},
				{ stack: true },
			);
			sessionTabsStore.saveFileScroll(
				sid("s1"),
				"dsh-resource://file/session/s1/a.ts",
				420,
			);
			sessionTabsStore.updateFileOverlayContents(
				sid("s1"),
				"dsh-resource://file/session/s1/a.ts",
				"file text",
			);
			sessionTabsStore.open(
				sid("s1"),
				{ kind: "session", target: sid("sub") },
				{ stack: true },
			);

			sessionTabsStore.dispose();
			retained.clear();
			sessionTabsStore.hydrate(sessions, new Set());

			const stacks = sessionTabsStore.getSnapshot().overlayStacks;
			expect(stacks.get(sid("s1"))).toMatchObject([
				{ kind: "file", path: "a.ts", title: "a.ts", scrollTop: 420 },
				{ kind: "session", target: "sub" },
			]);
			// file text is read again rather than stored
			expect(stacks.get(sid("s1"))?.[0]).not.toHaveProperty("contents");
			expect(stacks.get(sid("s2"))).toMatchObject([
				{ kind: "slot", title: "Review", props: { a: 1 } },
			]);
			expect(retained.has(sid("sub"))).toBe(true);
		});

		it("does not bring back a closed window", () => {
			setList({ ids: [sid("s1")], byId: { s1: {} } });
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "slot",
					slotName: "sessionTabs.test",
					title: "Review",
					props: {},
				},
				{ stack: true },
			);
			sessionTabsStore.closeOverlay(sid("s1"));
			sessionTabsStore.dispose();
			sessionTabsStore.hydrate(sessions, new Set());
			expect(sessionTabsStore.getSnapshot().overlayStacks.size).toBe(0);
		});

		it("skips a saved session window that can no longer be retained", () => {
			setList({ ids: [sid("s1")], byId: { s1: {} } });
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.open(
				sid("s1"),
				{
					kind: "slot",
					slotName: "sessionTabs.test",
					title: "Review",
					props: {},
				},
				{ stack: true },
			);
			sessionTabsStore.open(
				sid("s1"),
				{ kind: "session", target: sid("sub") },
				{ stack: true },
			);
			sessionTabsStore.dispose();
			vi.mocked(sessions.retain).mockImplementationOnce(() => {
				throw new Error("unknown session");
			});
			sessionTabsStore.hydrate(sessions, new Set());
			expect(
				sessionTabsStore.getSnapshot().overlayStacks.get(sid("s1")),
			).toMatchObject([{ kind: "slot" }]);
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s1"));
		});

		it("writes the shown session and native flag", () => {
			sessionTabsStore.select(sid("s1"));
			expect(
				JSON.parse(localStorage.getItem(SESSION_TABS_STORAGE_KEY) ?? "{}"),
			).toEqual({ version: 2, selectedId: "s1", native: false });
		});

		it("clears storage once nothing is shown", () => {
			sessionTabsStore.select(sid("s1"));
			sessionTabsStore.close(sid("s1"));
			expect(localStorage.getItem(SESSION_TABS_STORAGE_KEY)).toBeNull();
		});

		it("restores a version-2 payload", () => {
			setList({ ids: [sid("s1")], byId: { s1: { id: sid("s1") } } });
			localStorage.setItem(
				SESSION_TABS_STORAGE_KEY,
				JSON.stringify({ version: 2, selectedId: "s1", native: true }),
			);
			sessionTabsStore.hydrate(sessions, new Set());
			expect(sessionTabsStore.getSnapshot()).toMatchObject({
				selectedId: sid("s1"),
				native: true,
			});
			expect(selectPanel).not.toHaveBeenCalled();
		});

		it("restores a version-1 payload", () => {
			setList({ ids: [sid("s1")], byId: { s1: { id: sid("s1") } } });
			localStorage.setItem(
				SESSION_TABS_STORAGE_KEY,
				JSON.stringify({
					version: 1,
					tabs: [{ sessionId: "s1", state: "normal", opened: false }],
					selectedId: "s1",
					layout: "split",
					native: false,
				}),
			);
			sessionTabsStore.hydrate(sessions, new Set());
			expect(sessionTabsStore.getSnapshot().selectedId).toBe(sid("s1"));
			expect(sessionTabsStore.getSnapshot().native).toBe(false);
			expect(selectPanel).toHaveBeenCalledWith("session-tabs");
		});

		it("drops a payload whose session is gone", () => {
			setList({ ids: [], byId: {} });
			localStorage.setItem(
				SESSION_TABS_STORAGE_KEY,
				JSON.stringify({ version: 2, selectedId: "s1", native: false }),
			);
			sessionTabsStore.hydrate(sessions, new Set());
			expect(sessionTabsStore.getSnapshot().selectedId).toBeUndefined();
			expect(localStorage.getItem(SESSION_TABS_STORAGE_KEY)).toBeNull();
		});
	});
});

describe("closing the shown session while the list notifies synchronously", () => {
	afterEach(() => sessionTabsStore.clear());

	it("ignores the nested close that retaining the next session triggers", () => {
		const gone = new Set<SessionId>();
		const release = vi.fn();
		const sessions = {
			retain: vi.fn((id: SessionId) => {
				// the upstream controller publishes to its list inside retain
				sessionTabsStore.syncSessions(sessions, gone);
				return { release, sessionId: id } as unknown as SessionReference;
			}),
			list: {
				getSnapshot: () => ({
					phase: "ready",
					ids: ["a", "b"],
					byId: { a: {}, b: {} },
				}),
			},
		} as unknown as ISessions;
		sessionTabsStore.setCallbacks(
			vi.fn(),
			vi.fn(),
			() => sessions,
			() => "session-tabs",
		);
		sessionTabsStore.select("a" as SessionId);
		const nextView = vi.fn(() => ({ sessionId: "b" as SessionId }));
		sessionTabsStore.setNextView(nextView);
		gone.add("a" as SessionId);
		sessionTabsStore.syncSessions(sessions, gone);
		sessionTabsStore.setNextView(undefined);
		expect(nextView).toHaveBeenCalledTimes(1);
		expect(sessions.retain).toHaveBeenCalledTimes(2);
		expect(release).toHaveBeenCalledTimes(1);
		expect(sessionTabsStore.getSnapshot().selectedId).toBe("b");
	});
});
