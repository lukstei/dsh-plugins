import type { SessionPaneServices } from "../src/client/SessionTabs.tsx";
import "../src/client/dsh.d.ts";
import { Context } from "@deepseek-ai/cordis";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, expect, test, vi } from "vitest";
import * as zod from "zod";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	sessionTabsStore.clear();
});

test("session-tabs client activation and navigation", async () => {
	const alertMock = vi.fn();
	let clientPlugin: unknown;
	(globalThis as unknown as { window: unknown }).window = {
		alert: alertMock,
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
				id: string;
				factory: (require: (mod: string) => unknown) => unknown;
			}) => {
				clientPlugin = factory((module) => {
					if (module === "zod") return zod;
					if (module === "react")
						return {
							Component: class {},
							createContext: () => ({ Provider: () => null }),
						};
					return {};
				});
			},
		},
	};

	// @ts-expect-error Bundle output has no generated declaration file
	await import("../dist/client.js");
	expect(clientPlugin).toBeDefined();
	expect((clientPlugin as { inject: readonly string[] }).inject).toContain(
		"slots",
	);

	const ctx = new Context();

	const registeredSlots: {
		def: {
			name: string;
			key?: string;
			id?: string;
			order?: number;
			priority?: number;
			children?: Record<string, unknown>;
		};
		component?: unknown;
	}[] = [];

	const factories = new Map<string, Record<string, unknown> | undefined>();
	ctx.provide("slots", {
		entriesOfSlot: () => [],
		getVersion: () => 0,
		subscribe: () => () => {},
		registerFactory: (def: {
			name: string;
			children?: Record<string, unknown>;
		}) => {
			factories.set(def.name, def.children);
			return () => factories.delete(def.name);
		},
		inject: (_key: string, cb: () => void) => {
			cb();
			return () => {};
		},
		register: (
			def: {
				name: string;
				key?: string;
				id?: string;
				order?: number;
				priority?: number;
				children?: Record<string, unknown>;
			},
			component?: unknown,
		) => {
			const validSlots = new Set([
				"main",
				"sessionTabs.pane",
				"sessionTabs.overlay",
				"sessionTabs.toolbar.actions",
				"sessionTabs.panel.section",
				"sessionTabs.panel.section.actions",
				"conversation.session.header.utilities",
			]);
			if (!validSlots.has(def.name)) {
				throw new Error(`Undeclared slot registration: ${def.name}`);
			}
			const entry = { def, component };
			registeredSlots.push(entry);
			return () => {
				const idx = registeredSlots.indexOf(entry);
				if (idx !== -1) {
					registeredSlots.splice(idx, 1);
				}
			};
		},
	});

	const clickListeners = new Set<(event: unknown) => void>();
	const openSessionMock = vi.fn();
	const startSessionMock = vi.fn();
	const openWorkspaceMock = vi.fn(async () => {});
	const connectWorkspaceMock = vi.fn(async () => "created-session-1");
	ctx.provide("uiWorkspace", {
		openSession: openSessionMock,
		startSession: startSessionMock,
		openWorkspace: openWorkspaceMock,
		connectWorkspace: connectWorkspaceMock,
	});
	const openResourceMock = vi.fn();
	const openTabMock = vi.fn();
	const openContentMock = vi.fn();
	const openResourceInMock = vi.fn();
	const openTabInMock = vi.fn();
	let sidebarSessionId: string | undefined;
	ctx.provide("sidebarRight", {
		openResource: openResourceMock,
		openTab: openTabMock,
		openContent: openContentMock,
		openResourceIn: openResourceInMock,
		openTabIn: openTabInMock,
		mounted: { getSnapshot: () => sidebarSessionId },
	});
	const frames: (() => void)[] = [];
	vi.stubGlobal("requestAnimationFrame", (frame: () => void) =>
		frames.push(frame),
	);

	vi.stubGlobal("document", {
		querySelectorAll: () => [],
		createElement: () => ({ setAttribute: () => {}, remove: () => {} }),
		head: { appendChild: () => {} },
		addEventListener: (type: string, listener: (event: unknown) => void) => {
			if (type === "click") clickListeners.add(listener);
		},
		removeEventListener: (type: string, listener: (event: unknown) => void) => {
			if (type === "click") clickListeners.delete(listener);
		},
	});
	class FakeElement {
		constructor(private readonly href: string) {}
		closest() {
			return { href: this.href };
		}
	}
	vi.stubGlobal("Element", FakeElement);
	const click = (href: string) => {
		const preventDefault = vi.fn();
		for (const listener of clickListeners) {
			listener({ button: 0, target: new FakeElement(href), preventDefault });
		}
		return preventDefault;
	};

	const [sessionA, sessionB] = ["session-a", "session-b"].map(
		(name, idx): SessionSummary => {
			const id = name as SessionId;
			return {
				id,
				displayTitle: name,
				running: false,
				blank: false,
				updatedAt: 1000,
				retainedBy: idx === 0 ? { mainView: 1 } : {},
				projectionValues: {},
			};
		},
	);

	const visibleSessions: SessionSummary[] = [sessionA, sessionB];
	const sessionListeners = new Set<() => void>();

	ctx.provide("remote", {
		workspaceFiles: {
			read: vi.fn(),
			readBytes: vi.fn(),
		},
	});
	ctx.provide("remote.workspaceFiles", {
		read: vi.fn(),
		readBytes: vi.fn(),
	});

	let createdSessionCount = 0;
	ctx.provide("sessions", {
		create: vi.fn(async (_opts?: { workspaceId?: string }) => {
			createdSessionCount += 1;
			return `created-session-${createdSessionCount}` as SessionId;
		}),
		using: vi.fn(
			async (
				_id: SessionId,
				_opts: unknown,
				op: (ref: {
					binding: {
						session: { command: (cmd: string) => Promise<unknown> };
					};
				}) => Promise<unknown>,
			) => {
				return op({
					binding: {
						session: { command: async () => ({ ok: true }) },
					},
				});
			},
		),
		retain: vi.fn((id: SessionId) => ({ release: vi.fn(), sessionId: id })),
		search: async () => ({ ok: true, value: { items: [], hasMore: false } }),
		searchResultLimit: 20,
		refreshProjections: async () => {},
		list: {
			getSnapshot: () => ({
				ids: visibleSessions.map((session) => session.id),
				byId: Object.fromEntries(
					visibleSessions.map((session) => [session.id, session]),
				),
				phase: "ready",
				projectionsBySession: {},
			}),
			subscribe: (listener: () => void) => {
				sessionListeners.add(listener);
				return () => sessionListeners.delete(listener);
			},
		},
	});

	ctx.provide("workspaces", {
		list: {
			getSnapshot: () => ({
				items: [],
				archivedSessionIds: [],
				phase: "ready",
			}),
			subscribe: () => () => {},
		},
	});
	ctx.provide("jobs", {
		state: {
			getSnapshot: () => ({ rows: {}, observed: {} }),
			subscribe: () => () => {},
		},
		watchRows: () => () => {},
		kill: vi.fn(),
	});
	ctx.provide("uiSession.sessionStatus", {
		getSnapshot: () => new Map(),
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} },
	});

	let activePanelId: string | null = null;
	ctx.provide("conversation", {});
	ctx.provide("layout", {
		beginNavigation: () => new AbortController().signal,
		selectPanel: (id: string | null) => {
			activePanelId = id;
		},
		panelInfo: {
			getSnapshot: () => ({ activePanelId }),
			subscribe: () => () => {},
		},
	});

	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber.await();

	// 2 is FiberState.ACTIVE
	expect(fiber.state).toBe(2);
	expect(ctx.sessionTabs).toBeDefined();

	// Verify main panel slot registration and its child slots
	const mainSlot = registeredSlots.find(
		(slot) => slot.def.name === "main" && slot.def.key === "session-tabs",
	);
	expect(mainSlot).toBeDefined();

	const paneSlot = registeredSlots.find(
		(slot) => slot.def.name === "sessionTabs.pane",
	);
	expect(Object.keys(paneSlot?.def.children ?? {})).toEqual([
		"sessionTabs.overlay",
	]);
	const mainChildren = mainSlot?.def.children as Record<string, unknown>;
	expect(Object.keys(mainChildren)).toEqual([
		"sessionTabs.pane",
		"sessionTabs.toolbar.actions",
		"sessionTabs.panel.section",
		"sessionTabs.panel.section.actions",
	]);
	expect(Object.keys(factories.get("sessionTabs.title") ?? {})).toEqual([
		"sessionTabs.title.status",
		"sessionTabs.tab.status",
		"sessionTabs.title.prefix",
		"sessionTabs.title.suffix",
	]);

	// A Workspace picked in a pane or overlay hero is handled by the native Workspace navigation
	const adopt = vi.fn();
	for (const name of ["sessionTabs.pane", "sessionTabs.overlay"]) {
		// type-safe: the mock registry keeps the registration spec untyped.
		const spec = registeredSlots.find((slot) => slot.def.name === name)
			?.def as unknown as { inject: () => SessionPaneServices };
		await spec.inject().openWorkspace("ws-2" as never, adopt);
		expect(openWorkspaceMock).toHaveBeenLastCalledWith("ws-2", adopt);
	}

	// Verify restore control registration in header utilities
	const restoreControl = registeredSlots.find(
		(slot) =>
			slot.def.name === "conversation.session.header.utilities" &&
			slot.def.id === "session-tabs-restore",
	);
	expect(restoreControl).toBeDefined();

	// The subagent pill orders itself left of the action buttons and owns the
	// subagent status slot its rows and trigger render.
	const subagentPill = registeredSlots.find(
		(slot) =>
			slot.def.name === "sessionTabs.toolbar.actions" &&
			slot.def.id === "subagent-menu",
	);
	expect(subagentPill?.def).toMatchObject({ order: -5 });
	expect(Object.keys(subagentPill?.def.children ?? {})).toEqual([
		"sessionTabs.subagent.status",
	]);

	// With the job controller present, the background-jobs pill joins the same
	// ordered list ahead of the subagent pill, so its appearance shifts nothing.
	const jobsPill = registeredSlots.find(
		(slot) =>
			slot.def.name === "sessionTabs.toolbar.actions" &&
			slot.def.id === "background-jobs",
	);
	expect(jobsPill).toBeDefined();
	expect(jobsPill?.def).toMatchObject({ order: -10 });

	// The native-view button is session-tabs' own entry, ordered after the
	// plugins' actions, so the whole row is one ordered list.
	const nativeView = registeredSlots.find(
		(slot) =>
			slot.def.name === "sessionTabs.toolbar.actions" &&
			slot.def.id === "native-view",
	);
	expect(nativeView?.def).toMatchObject({ order: 100 });

	// The side panel's toggle sits between the plugins' actions and the
	// native-view button, and opens the panel's sections.
	const panelToggle = registeredSlots.find(
		(slot) =>
			slot.def.name === "sessionTabs.toolbar.actions" &&
			slot.def.id === "session-panel",
	);
	expect(panelToggle?.def).toMatchObject({ order: 90 });
	const jobsInject = jobsPill?.def as unknown as {
		inject: () => {
			jobs: { getSnapshot: () => unknown };
			watchRows: (id: SessionId) => () => void;
		};
	};
	expect(jobsInject.inject().jobs.getSnapshot()).toEqual({
		rows: {},
		observed: {},
	});
	expect(typeof jobsInject.inject().watchRows(sessionA.id)).toBe("function");

	// With nothing shown, an "open session" request selects the session
	activePanelId = "kanban";
	ctx.uiWorkspace.openSession(sessionA.id);
	expect(activePanelId).toBe("session-tabs");
	expect(openSessionMock).not.toHaveBeenCalled();
	expect(ctx.sessionTabs.getSnapshot().selectedId).toBe(sessionA.id);

	// A new task becomes the shown session
	(ctx.uiWorkspace.startSession as (ws?: string) => void)("ws-1");
	await new Promise((resolve) => setTimeout(resolve, 10));
	expect(ctx.sessionTabs.getSnapshot().selectedId).toBe("created-session-1");
	ctx.sessionTabs.select(sessionA.id);

	// Web links are left alone
	expect(click("https://example.com/")).not.toHaveBeenCalled();

	// A session link inside the shown pane stacks over it; a self link adds nothing
	click("dsh://sessions/session-a");
	expect(ctx.sessionTabs.getSnapshot().overlays.has(sessionA.id)).toBe(false);
	click("dsh://sessions/session-b");
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "session",
			target: sessionB.id,
		},
	);

	// A file link stacks a file window owned by the overlaid session
	click("file:///repo/src/child-owned.tsx#L40-L45");
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "file",
			ownerSessionId: sessionB.id,
			address:
				"dsh-resource://file/session/session-b//repo/src/child-owned.tsx",
			line: 40,
			endLine: 45,
		},
	);
	// A file link inside that file window keeps session-b as the owner
	click("file:///repo/src/grandchild.tsx#L5");
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "file",
			ownerSessionId: sessionB.id,
			address: "dsh-resource://file/session/session-b//repo/src/grandchild.tsx",
		},
	);
	// A sidebar resource lands on the same stack and forwards params.line
	ctx.sidebarRight.openResource(
		"dsh-resource://file/session/session-b/src/app.py",
		{ params: { line: 19 } as never },
	);
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "file",
			ownerSessionId: sessionB.id,
			path: "src/app.py",
			line: 19,
		},
	);
	for (let i = 0; i < 4; i += 1) ctx.sessionTabs.closeOverlay(sessionA.id);
	expect(ctx.sessionTabs.getSnapshot().overlays.has(sessionA.id)).toBe(false);

	// A file link inside a slot overlay keeps that slot below it on the stack
	ctx.sessionTabs.open(sessionA.id, {
		kind: "slot",
		slotName: "split.review" as never,
		title: "Review",
		props: {} as never,
	});
	click("file:///repo/src/from-slot.tsx#L3");
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "file",
			path: "/repo/src/from-slot.tsx",
			line: 3,
		},
	);
	ctx.sessionTabs.closeOverlay(sessionA.id);
	expect(ctx.sessionTabs.getSnapshot().overlays.get(sessionA.id)).toMatchObject(
		{
			kind: "slot",
			title: "Review",
		},
	);
	ctx.sessionTabs.closeOverlay(sessionA.id);

	// On a non-workspace panel, file:// links are left alone rather than calling openResource with an unclaimed address
	activePanelId = "kanban";
	openResourceMock.mockClear();
	expect(click("file:///repo/src/kanban.tsx#L9")).not.toHaveBeenCalled();
	expect(openResourceMock).not.toHaveBeenCalled();
	activePanelId = "session-tabs";

	// Anything a pane cannot show leaves the workspace and replays once that Session's Sidebar is mounted
	for (const [call, mock] of [
		[
			() =>
				ctx.sidebarRight.openResource(
					"dsh-resource://changes-review/session/session-a?seq=1&turn=1",
				),
			openResourceMock,
		],
		[() => ctx.sidebarRight.openTab("browser" as never), openTabMock],
		[
			() =>
				ctx.sidebarRight.openContent(
					"compaction-summary" as never,
					{} as never,
				),
			openContentMock,
		],
	] as const) {
		mock.mockClear();
		sidebarSessionId = undefined;
		call();
		expect(ctx.sessionTabs.getSnapshot().native).toBe(true);
		expect(activePanelId).toBeNull();
		expect(openSessionMock).toHaveBeenLastCalledWith(sessionA.id);
		frames.shift()?.();
		expect(mock).not.toHaveBeenCalled();
		sidebarSessionId = sessionA.id;
		frames.shift()?.();
		expect(mock).toHaveBeenCalledOnce();
		expect(frames).toHaveLength(0);
		ctx.sessionTabs.closeNative();
	}

	// A session's own menu action also leaves the workspace and replays once that Session's Sidebar is mounted
	for (const [call, mock] of [
		[
			() =>
				ctx.sidebarRight.openResourceIn(
					sessionA.id,
					"dsh-resource://file/session/session-a/src/app.ts",
					{ destination: "sidebar" },
				),
			openResourceMock,
		],
		[() => ctx.sidebarRight.openTabIn(sessionA.id, "browser"), openTabMock],
	] as const) {
		mock.mockClear();
		sidebarSessionId = undefined;
		call();
		expect(ctx.sessionTabs.getSnapshot().native).toBe(true);
		expect(activePanelId).toBeNull();
		expect(openSessionMock).toHaveBeenLastCalledWith(sessionA.id);
		frames.shift()?.();
		expect(mock).not.toHaveBeenCalled();
		sidebarSessionId = sessionA.id;
		frames.shift()?.();
		expect(mock).toHaveBeenCalledOnce();
		expect(frames).toHaveLength(0);
		ctx.sessionTabs.closeNative();
	}

	// In the native view these entry points defer to the real Sidebar
	openResourceInMock.mockClear();
	openTabInMock.mockClear();
	openResourceMock.mockClear();
	openTabMock.mockClear();
	ctx.sessionTabs.openNative();
	sidebarSessionId = sessionA.id;
	ctx.sidebarRight.openResourceIn(
		sessionA.id,
		"dsh-resource://file/session/session-a/src/app.ts",
	);
	ctx.sidebarRight.openTabIn(sessionA.id, "files" as never);
	expect(openResourceInMock).toHaveBeenCalledOnce();
	expect(openTabInMock).toHaveBeenCalledOnce();
	expect(openResourceMock).not.toHaveBeenCalled();
	expect(openTabMock).not.toHaveBeenCalled();
	expect(frames).toHaveLength(0);
	ctx.sessionTabs.closeNative();

	// A handoff stops once the tabs are back, and a replay error that is not a pending store is final
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	sidebarSessionId = undefined;
	ctx.sidebarRight.openResourceIn(
		sessionA.id,
		"dsh-resource://file/session/session-a/src/app.ts",
	);
	expect(frames).toHaveLength(1);
	ctx.sessionTabs.closeNative();
	frames.shift()?.();
	expect(alertMock).not.toHaveBeenCalled();
	expect(frames).toHaveLength(0);

	openResourceMock.mockClear();
	alertMock.mockClear();
	openResourceMock.mockImplementationOnce(() => {
		throw new Error("sidebarRight: no registered tab type claims the address");
	});
	sidebarSessionId = sessionA.id;
	ctx.sidebarRight.openResourceIn(
		sessionA.id,
		"dsh-resource://file/session/session-a/src/app.ts",
	);
	frames.shift()?.();
	expect(alertMock).toHaveBeenCalledOnce();
	expect(frames).toHaveLength(0);
	ctx.sessionTabs.closeNative();

	// A Sidebar store that is still being created is retried for the same replay
	openResourceMock.mockClear();
	alertMock.mockClear();
	openResourceMock.mockImplementationOnce(() => {
		throw new Error("sidebarRight: no session surface is mounted");
	});
	ctx.sidebarRight.openResourceIn(
		sessionA.id,
		"dsh-resource://file/session/session-a/src/app.ts",
	);
	frames.shift()?.();
	expect(openResourceMock).toHaveBeenCalledTimes(1);
	expect(frames).toHaveLength(1);
	frames.shift()?.();
	expect(openResourceMock).toHaveBeenCalledTimes(2);
	expect(alertMock).not.toHaveBeenCalled();
	ctx.sessionTabs.closeNative();
	errorSpy.mockRestore();

	await fiber.dispose();
	expect(clickListeners.size).toBe(0);
});
