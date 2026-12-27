import { createRequire } from "node:module";
import { Context } from "@deepseek-ai/cordis";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SidebarSectionInjected } from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type { PropsRenderSlots } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { fileAddressFor } from "@deepseek-ai/dsh-util-workspace-path";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import { afterEach, expect, test, vi } from "vitest";
import * as zod from "zod";
import { renderFaviconBadgeUri } from "../../dsh-client-favicon/src/client/favicon.ts";
import * as faviconPlugin from "../../dsh-client-favicon/src/client/index.tsx";
import type { ScratchLoad } from "../src/client/scratch-files.ts";

afterEach(() => vi.unstubAllGlobals());

const windowEvents = {
	addEventListener: () => {},
	removeEventListener: () => {},
};

let cachedRuntime:
	| {
			SlotRegistry: typeof import("@deepseek-ai/dsh-client-ui-renderer/client")["SlotRegistry"];
			clientPlugin: typeof import("../src/client/index.tsx");
	  }
	| undefined;

async function loadClientRuntime() {
	if (cachedRuntime) return cachedRuntime;
	let SlotRegistry!: typeof import("@deepseek-ai/dsh-client-ui-renderer/client")["SlotRegistry"];
	// edge case: ui-slots ships its values only as a module-loader client bundle.
	let slots: unknown;
	vi.stubGlobal("window", {
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
				factory: (require: NodeJS.Require) => unknown;
			}) => {
				slots = factory(createRequire(import.meta.url));
			},
		},
	});
	await import("@deepseek-ai/dsh-client-ui-slots/client");
	vi.stubGlobal("window", {
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
				factory: (
					require: (id: string) => unknown,
				) => typeof import("@deepseek-ai/dsh-client-ui-renderer/client");
			}) => {
				const nodeRequire = createRequire(import.meta.url);
				SlotRegistry = factory((id) =>
					id.startsWith("@deepseek-ai/dsh-client-ui-slots")
						? slots
						: nodeRequire(id),
				).SlotRegistry;
			},
		},
	});
	await import("@deepseek-ai/dsh-client-ui-renderer/client");
	let clientPlugin!: typeof import("../src/client/index.tsx");
	(globalThis as unknown as { window: unknown }).window = {
		...windowEvents,
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
				id: string;
				factory: (
					require: (mod: string) => unknown,
				) => typeof import("../src/client/index.tsx");
			}) => {
				clientPlugin = factory((module) => (module === "zod" ? zod : {}));
			},
		},
	};
	// @ts-expect-error Bundle output has no generated declaration file
	await import("../dist/client.js");
	cachedRuntime = { SlotRegistry, clientPlugin };
	return cachedRuntime;
}

test("client activation follows split slot declaration lifetimes", async () => {
	const { SlotRegistry, clientPlugin } = await loadClientRuntime();
	expect(clientPlugin).toBeDefined();

	const ctx = new Context();

	const registryFiber = ctx.plugin(SlotRegistry);
	await registryFiber.await();
	ctx.slots.register(
		{
			name: "root",
			children: {
				"sidebar.panellist": { kind: "list", scope: "root" },
				main: { kind: "keyed", scope: "root" },
				"conversation.chat.commandview": { kind: "keyed", scope: "session" },
				"sidebar.footer.action": { kind: "list", scope: "root" },
				"sidebar.workspaces": {
					kind: "single",
					scope: "root",
					inject: {
						hooks: {
							sectionScroller: (_standard, { useSectionScroller }) =>
								useSectionScroller,
						},
					} satisfies SidebarSectionInjected,
				},
				"conversation.input.left": { kind: "list", scope: "session" },
			},
		},
		(
			_props: PropsRenderSlots<
				| "sidebar.panellist"
				| "main"
				| "conversation.chat.commandview"
				| "sidebar.footer.action"
				| "sidebar.workspaces"
				| "conversation.input.left"
			>,
		) => null,
	);
	const declareSplitSlots = () => {
		const removeTitle = ctx.slots.registerFactory(
			{
				name: "sessionTabs.title",
				scope: "session",
				inline: true,
				children: {
					"sessionTabs.title.status": {
						kind: "single",
						scope: "session",
						inline: true,
					},
					"sessionTabs.tab.status": {
						kind: "single",
						scope: "session",
						inline: true,
					},
					"sessionTabs.title.prefix": {
						kind: "list",
						scope: "session",
						inline: true,
					},
					"sessionTabs.title.suffix": {
						kind: "list",
						scope: "session",
						inline: true,
					},
				},
				slots: { status: { scope: "session" } },
			},
			() => null,
		);
		const removeMain = ctx.slots.register(
			{
				name: "main",
				key: "session-tabs",
				children: {
					"sessionTabs.pane": { kind: "single", scope: "session" },
					"sessionTabs.toolbar.actions": { kind: "list", scope: "session" },
					"sessionTabs.subagent.status": { kind: "single", scope: "session" },
				},
			},
			(_props: PropsRenderSlots<"sessionTabs.pane">) => null,
		);
		ctx.slots.register(
			{
				name: "sessionTabs.pane",
				children: {
					"sessionTabs.overlay": { kind: "single", scope: "session" },
				},
			},
			(_props: PropsRenderSlots<"sessionTabs.overlay">) => null,
		);
		return () => {
			removeTitle();
			removeMain();
		};
	};

	const openSessionMock = vi.fn();
	const startSessionMock = vi.fn();
	ctx.provide("uiWorkspace", {
		openSession: openSessionMock,
		startSession: startSessionMock,
	});
	ctx.provide("sidebarRight", { openResource: () => {} });
	const link = {
		href: "original.ico",
		getAttribute: () => "original.ico",
		setAttribute: (_key: string, value: string) => {
			link.href = value;
		},
	};
	vi.stubGlobal("document", {
		querySelectorAll: () => [link],
		createElement: () => ({ setAttribute: () => {}, remove: () => {} }),
		head: { appendChild: () => {} },
		addEventListener: () => {},
		removeEventListener: () => {},
	});
	const [running, review, secondReview] = ["running", "review", "review-2"].map(
		(name): SessionSummary => {
			// edge case: SessionId is branded; test IDs stand in for server-issued IDs.
			const id = name as SessionId;
			return {
				id,
				displayTitle: name,
				cwd: "/project",
				running: name === "running",
				blank: false,
				updatedAt: 1000,
				retainedBy: {},
				projectionValues: {
					kanban: { links: [], sessionId: id, createdAt: 1000 },
				},
			};
		},
	);
	let visibleSessions: SessionSummary[] = [];
	const sessionListeners = new Set<() => void>();
	const remoteSearch = async () => ({
		ok: true,
		value: { items: [], hasMore: false },
	});
	const remoteSearchEvents = async () => ({
		ok: true,
		value: { items: [] },
	});
	const workspaceFileList = vi.fn(
		async (_sessionId: SessionId, location: { path: string }) => ({
			ok: true as const,
			value: { path: location.path, entries: [], truncated: false },
		}),
	);
	ctx.provide("remote", {
		$mount: async () => {},
		kanban: { search: remoteSearch, searchEvents: remoteSearchEvents },
		workspaceFiles: { list: workspaceFileList },
	});
	ctx.provide("remote:kanban", {
		search: remoteSearch,
		searchEvents: remoteSearchEvents,
	});
	const tabsState = {
		selectedId: undefined as SessionId | undefined,
		native: false,
		overlays: new Map(),
		overlayStacks: new Map(),
	};
	let snapshot = { ...tabsState };
	const sessionTabsListeners = new Set<() => void>();
	let nextView: Parameters<ISessionTabs["setNextView"]>[0];
	const sessionTabsMock = {
		setNextView: vi.fn((resolve: typeof nextView) => {
			nextView = resolve;
		}),
		getSnapshot: () => snapshot,
		subscribe: (listener: () => void) => {
			sessionTabsListeners.add(listener);
			return () => sessionTabsListeners.delete(listener);
		},
		select: vi.fn((id: SessionId) => {
			snapshot = { ...snapshot, selectedId: id };
			for (const l of sessionTabsListeners) l();
		}),
		open: vi.fn(),
		onSelect: () => () => {},
		close: vi.fn((id: SessionId) => {
			const next = nextView?.(id);
			snapshot = {
				...snapshot,
				selectedId:
					next !== undefined && "sessionId" in next
						? next.sessionId
						: undefined,
			};
			for (const l of sessionTabsListeners) l();
		}),
	};
	const installSplit = () =>
		ctx.plugin({
			apply(provider) {
				provider.provide("sessionTabs", sessionTabsMock);
			},
		});
	ctx.provide("remote:workspaceFiles", {});
	let createdSessionCount = 0;
	const retain = vi.fn((id: SessionId) => ({
		release: vi.fn(),
		sessionId: id,
	}));
	let bindingOf = (_id: SessionId): unknown => undefined;
	const promptMock = vi.fn(
		async (): Promise<
			{ ok: true; value: { accepted: true } } | { ok: false; error: Error }
		> => ({
			ok: true,
			value: { accepted: true },
		}),
	);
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
						session: {
							command: (cmd: string) => Promise<unknown>;
							prompt: (
								parts: { type: string; text: string }[],
								mode: string,
							) => Promise<unknown>;
						};
					};
				}) => Promise<unknown>,
			) => {
				return op({
					binding: {
						session: {
							command: async () => ({ ok: true }),
							prompt: promptMock,
						},
					},
				});
			},
		),
		binding: (id: SessionId) => bindingOf(id),
		retain,
		search: async () => ({ ok: true, value: { items: [], hasMore: false } }),
		searchResultLimit: 20,
		refreshProjections: async () => {},
		refresh: async () => {},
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
			getSnapshot: () => ({ items: [], archivedSessionIds: [] }),
			subscribe: () => () => {},
		},
	});
	ctx.provide("uiSession:sessionStatus", {
		getSnapshot: () => new Map(),
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} },
	});
	let activePanelId: string | null = null;
	ctx.provide("layout", {
		selectPanel: (id: string | null) => {
			activePanelId = id;
		},
		panelInfo: {
			getSnapshot: () => ({ activePanelId }),
			subscribe: () => () => {},
		},
	});

	const fiber = ctx.plugin(clientPlugin);
	await fiber.await();

	expect(fiber.state).toBe(2);
	const nativeActions = ctx.slots
		.entries("main")
		.find((slot) => slot.options.key === "kanban");
	expect(nativeActions).toBeDefined();
	// edge case: the slot registry erases the component-specific injected props.
	const native = (
		nativeActions as unknown as {
			inject: () => {
				startTask: () => Promise<void>;
				startPreparedTask: (id: SessionId, prompt: string) => Promise<void>;
				selectSession: (id: SessionId) => void;
				openSessionLink: (ownerId: SessionId, id: SessionId) => void;
				markDone: (id: SessionId) => Promise<void>;
				holdSession: (id: SessionId) => Promise<void>;
				deleteSession: (id: SessionId) => Promise<void>;
				retainSession: (id: SessionId) => unknown;
			};
		}
	).inject();
	await native.startTask();
	expect(openSessionMock).toHaveBeenCalledWith("created-session-1");
	// without the conversation facet the preview silently stays empty
	native.retainSession(review.id);
	expect(retain).toHaveBeenLastCalledWith(review.id, {
		source: "kanbanPreview",
		facets: { conversation: true },
	});
	native.selectSession(review.id);
	expect(openSessionMock).toHaveBeenCalledWith(review.id);
	// without Split View, a card's session link ends on the linked session
	native.openSessionLink(review.id, running.id);
	expect(openSessionMock).toHaveBeenLastCalledWith(running.id);
	// the linked session gets its prepared draft, like a click on its own card
	const drafts = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => drafts.get(key),
		setItem: (key: string, value: string) => drafts.set(key, value),
	});
	// edge case: SessionId is branded; test IDs stand in for server-issued IDs.
	const prepared = "prepared" as SessionId;
	visibleSessions = [
		{
			...review,
			id: prepared,
			blank: true,
			projectionValues: {
				kanban: { links: [], sessionId: prepared, createdAt: 1, prompt: "Go" },
			},
		},
	];
	native.openSessionLink(review.id, prepared);
	expect(drafts.get("dsh.conversation.prepared")).toContain('"draft":"Go"');
	// the leftover of a started task is cleared, also once the composer saved it as an object
	const [seeded] = visibleSessions;
	visibleSessions = [{ ...seeded, running: true }];
	for (const [text, left] of [
		["Go on", { text: "Go on", references: [] }],
		["Go", ""],
	] as const) {
		drafts.set(
			"dsh.conversation.prepared",
			JSON.stringify({ draft: { text, references: [] } }),
		);
		native.selectSession(prepared);
		expect(
			JSON.parse(drafts.get("dsh.conversation.prepared") ?? "").draft,
		).toEqual(left);
	}
	visibleSessions = [];
	// an unknown linked session is reported instead of failing silently
	const alert = vi.fn();
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubGlobal("window", { ...windowEvents, alert });
	const unknown = new Error("sessions.retain: unknown session gone");
	openSessionMock.mockImplementation((id: SessionId) => {
		if (id === "gone") throw unknown;
	});
	native.openSessionLink(review.id, "gone" as SessionId);
	expect(alert).toHaveBeenCalledWith(unknown.message);
	expect(logged).toHaveBeenCalledWith(unknown);
	openSessionMock.mockReset();
	logged.mockRestore();
	await native.markDone(review.id);
	await native.deleteSession(review.id);
	createdSessionCount = 0;
	openSessionMock.mockClear();
	expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(0);
	let splitProvider = installSplit();
	await splitProvider.await();
	let favicon = ctx.plugin(faviconPlugin);
	await favicon.await();
	let removeSplit = declareSplitSlots();
	for (let lifetime = 0; lifetime < 2; lifetime += 1) {
		expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(1);
		expect(ctx.slots.entries("sessionTabs.title.status")).toHaveLength(1);
		// the links sort after the handoff parent button (order 0); an unset order would tie on registration
		expect(
			ctx.slots
				.entries("sessionTabs.title.prefix")
				.map((slot) => ({ id: slot.options.id, order: slot.options.order })),
		).toEqual([{ id: "kanban.session-links", order: 10 }]);
		expect(ctx.slots.entries("sessionTabs.title.suffix")).toHaveLength(0);
		expect(ctx.slots.entries("sessionTabs.subagent.status")).toHaveLength(1);
		expect(ctx.slots.entries("sessionTabs.toolbar.actions")).toHaveLength(1);
		removeSplit();
		expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(0);
		expect(ctx.slots.entries("sessionTabs.subagent.status")).toHaveLength(0);
		expect(ctx.slots.entries("sessionTabs.toolbar.actions")).toHaveLength(0);
		removeSplit = declareSplitSlots();
	}

	// the scratch menu opens files of a parent session as a window over the shown session
	const scratchSlot = ctx.slots
		.entries("sessionTabs.toolbar.actions")
		.find((slot) => slot.options.id === "kanban.scratch-files");
	expect(scratchSlot).toBeDefined();
	sessionTabsMock.open.mockClear();
	const scratch = (
		scratchSlot as unknown as {
			inject: (shownId: SessionId) => {
				loadScratch: (
					ownerId: SessionId,
					signal: AbortSignal,
				) => Promise<ScratchLoad>;
				openFile: (ownerId: SessionId, path: string) => void;
			};
		}
	).inject(review.id);
	const scratchPath = "/project/.agents/scratch/running/plan.md";
	scratch.openFile(running.id, scratchPath);
	expect(sessionTabsMock.open).toHaveBeenCalledWith(review.id, {
		kind: "file",
		address: fileAddressFor(running.id, undefined, scratchPath),
		ownerSessionId: running.id,
		path: scratchPath,
	});
	visibleSessions = [running, review];
	const scratchSignal = new AbortController().signal;
	workspaceFileList.mockClear();
	expect(await scratch.loadScratch(running.id, scratchSignal)).toEqual({
		status: "ready",
		files: [],
		truncated: false,
	});
	expect(workspaceFileList).toHaveBeenCalledWith(
		running.id,
		{ path: "/project/.agents/scratch/running" },
		scratchSignal,
	);
	bindingOf = (id) =>
		id === review.id
			? {
					session: {
						executionWorkingDirectory: () => "/srv/repo",
						projections: {
							faceOf: (key: string) => ({
								getSnapshot: () =>
									key === "workingDirectoryHost"
										? { id: "dev-01", cwd: "/srv/repo" }
										: undefined,
							}),
						},
					},
				}
			: undefined;
	workspaceFileList.mockClear();
	expect(await scratch.loadScratch(review.id, scratchSignal)).toEqual({
		status: "ready",
		files: [],
		truncated: false,
	});
	expect(workspaceFileList).toHaveBeenCalledWith(
		review.id,
		{ hostId: "dev-01", path: "/srv/repo/.agents/scratch/review" },
		scratchSignal,
	);
	bindingOf = () => undefined;

	// 2 is FiberState.ACTIVE
	expect(fiber.state).toBe(2);
	expect(link.href).toBe("original.ico");
	for (const [sessions, expectedHref] of [
		[[review, secondReview], renderFaviconBadgeUri({ review: 2, running: 0 })],
		[
			[running, review, secondReview],
			renderFaviconBadgeUri({ review: 2, running: 1 }),
		],
		[[running], renderFaviconBadgeUri({ review: 0, running: 1 })],
		[[running, review], renderFaviconBadgeUri({ review: 1, running: 1 })],
		[[], "original.ico"],
		[[running, review], renderFaviconBadgeUri({ review: 1, running: 1 })],
		[[review], renderFaviconBadgeUri({ review: 1, running: 0 })],
	] satisfies [SessionSummary[], string][]) {
		visibleSessions = sessions;
		for (const listener of sessionListeners) listener();
		expect(link.href).toBe(expectedHref);
	}

	const commandView = ctx.slots
		.entries("conversation.chat.commandview")
		.find((slot) => slot.options.key === "kanban");
	expect(commandView).toBeDefined();

	const transitionDropdownSlot = ctx.slots
		.entries("conversation.input.left")
		.find((slot) => slot.options.id === "kanban.transition-dropdown");
	expect(transitionDropdownSlot).toBeDefined();
	const renderFn = commandView?.component as (props?: {
		node: { args?: string | null; outcome?: { text?: string } | null };
	}) => unknown;
	expect(
		renderFn({
			node: { args: '{"action":"done"}', outcome: { text: "done" } },
		}),
	).toBeNull();
	expect(
		renderFn({
			node: { args: "", outcome: { text: "Session enabled in Kanban" } },
		}),
	).toBeNull();
	expect(
		renderFn({
			node: { args: null, outcome: { text: "Session enabled in Kanban" } },
		}),
	).toBeNull();

	// In workspaces mode: top sidebar icon is registered, footer action is removed
	const panelIcon = ctx.slots.entries("sidebar.panellist")[0];
	expect(panelIcon).toBeDefined();
	expect(panelIcon?.options.id).toBe("kanban");
	expect(ctx.slots.entries("sidebar.footer.action")[0]).toBeUndefined();

	// In workspaces mode: sidebar.workspaces is unshadowed so native workspace browser remains 100% intact
	expect(ctx.slots.entries("sidebar.workspaces")[0]).toBeUndefined();

	// In workspaces mode: uiWorkspace.startSession passes straight through to native
	startSessionMock.mockClear();
	ctx.uiWorkspace.startSession();
	expect(startSessionMock).toHaveBeenCalledTimes(1);
	expect(sessionTabsMock.select).not.toHaveBeenCalled();

	// Switch mode to "kanban": sidebar.workspaces is shadowed with priority -10, and top sidebar icon is hidden
	ctx.sidebarMode.setMode("kanban");
	const shadowedWorkspaces = ctx.slots.entries("sidebar.workspaces")[0];
	expect(shadowedWorkspaces).toBeDefined();
	expect(shadowedWorkspaces?.options.priority).toBe(-10);
	expect(ctx.slots.entries("sidebar.panellist")[0]).toBeUndefined();

	const injected = (
		shadowedWorkspaces as unknown as {
			inject: () => {
				startTask: (ws?: string) => Promise<void>;
				markDone: (id: SessionId) => Promise<void>;
			};
		}
	)?.inject();
	expect(injected).toBeDefined();

	// 1. startTask selects the new session as a tab
	openSessionMock.mockClear();
	await injected.startTask("ws-1");
	expect(sessionTabsMock.select).toHaveBeenCalledWith("created-session-1");
	expect(openSessionMock).not.toHaveBeenCalled();
	await injected.startTask("ws-1");
	expect(sessionTabsMock.select).toHaveBeenLastCalledWith("created-session-2");

	// 2b. Native startSession in kanban mode: explicit args pass through, no-arg starts a Kanban task
	startSessionMock.mockClear();
	sessionTabsMock.select.mockClear();
	ctx.uiWorkspace.startSession("ws-1" as never);
	expect(startSessionMock).toHaveBeenCalledWith("ws-1", undefined);
	ctx.uiWorkspace.startSession(undefined, { prompt: "prefill" });
	expect(startSessionMock).toHaveBeenCalledWith(undefined, {
		prompt: "prefill",
	});
	startSessionMock.mockClear();
	ctx.uiWorkspace.startSession();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(startSessionMock).not.toHaveBeenCalled();
	expect(sessionTabsMock.select).toHaveBeenCalledWith("created-session-3");

	// 2c. Blank Kanban session already active in main view: skip duplicate creation
	activePanelId = null;
	snapshot = { ...tabsState };
	const blankKanban: SessionSummary = {
		id: "blank-kanban" as SessionId,
		displayTitle: "New Session",
		running: false,
		blank: true,
		updatedAt: 1000,
		retainedBy: { mainView: 1 },
		projectionValues: {
			kanban: {
				links: [],
				sessionId: "blank-kanban" as SessionId,
				createdAt: 1000,
			},
		},
	};
	visibleSessions = [blankKanban];
	sessionTabsMock.select.mockClear();
	sessionTabsMock.select.mockClear();
	ctx.uiWorkspace.startSession();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(startSessionMock).not.toHaveBeenCalled();
	expect(sessionTabsMock.select).not.toHaveBeenCalled();
	expect(sessionTabsMock.select).not.toHaveBeenCalled();
	snapshot = { ...tabsState, selectedId: running.id };
	activePanelId = "session-tabs";
	visibleSessions = [review];

	// 2d. startPreparedTask prefers edited localStorage draft over initial prompt and clears it
	const draftStore = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => draftStore.get(key) ?? null,
		setItem: (key: string, value: string) => draftStore.set(key, value),
		removeItem: (key: string) => draftStore.delete(key),
	});
	const requestDraftInitializationMock = vi.fn(() => "applied");
	const convFiber = ctx.plugin({
		apply(provider) {
			provider.provide("conversation", {
				input: {
					requestDraftInitialization: requestDraftInitializationMock,
				},
			});
		},
	});
	await convFiber.await();
	const preparedId = "prepared-1" as SessionId;
	draftStore.set(
		`dsh.conversation.${preparedId}`,
		JSON.stringify({ draft: "  edited string draft  ", view: "kanban" }),
	);
	await native.startPreparedTask(preparedId, "initial server prompt");
	expect(promptMock).toHaveBeenLastCalledWith(
		[{ type: "text", text: "edited string draft" }],
		"queue",
	);
	expect(requestDraftInitializationMock).toHaveBeenLastCalledWith(
		expect.objectContaining({ session: expect.any(Object) }),
		{ prompt: "", whenDraftExists: "replace" },
	);
	expect(
		JSON.parse(draftStore.get(`dsh.conversation.${preparedId}`) ?? "{}"),
	).toEqual({
		draft: "",
		view: "kanban",
	});

	draftStore.set(
		`dsh.conversation.${preparedId}`,
		JSON.stringify({
			draft: { text: "edited @file.ts draft", references: [] },
			view: null,
		}),
	);
	await native.startPreparedTask(preparedId, "initial server prompt");
	expect(promptMock).toHaveBeenLastCalledWith(
		[{ type: "text", text: "edited @file.ts draft" }],
		"queue",
	);
	expect(
		JSON.parse(draftStore.get(`dsh.conversation.${preparedId}`) ?? "{}"),
	).toEqual({
		draft: "",
		view: null,
	});

	// Rejected prompt keeps live input and localStorage draft intact
	requestDraftInitializationMock.mockClear();
	const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
	promptMock.mockResolvedValueOnce({
		ok: false,
		error: new Error("admission rejected"),
	});
	draftStore.set(
		`dsh.conversation.${preparedId}`,
		JSON.stringify({ draft: "keep me on failure", view: null }),
	);
	await native.startPreparedTask(preparedId, "initial server prompt");
	expect(warnSpy).toHaveBeenCalledWith(
		"[Kanban] Failed to start prepared task:",
		expect.any(Error),
	);
	expect(requestDraftInitializationMock).not.toHaveBeenCalled();
	expect(
		JSON.parse(draftStore.get(`dsh.conversation.${preparedId}`) ?? "{}"),
	).toEqual({
		draft: "keep me on failure",
		view: null,
	});
	warnSpy.mockRestore();

	// Whitespace-only draft falls back to initial prompt and clears draft
	draftStore.set(
		`dsh.conversation.${preparedId}`,
		JSON.stringify({
			draft: { text: "   \n ", references: [] },
			view: null,
		}),
	);
	await native.startPreparedTask(preparedId, "initial server prompt");
	expect(promptMock).toHaveBeenLastCalledWith(
		[{ type: "text", text: "initial server prompt" }],
		"queue",
	);
	expect(
		JSON.parse(draftStore.get(`dsh.conversation.${preparedId}`) ?? "{}"),
	).toEqual({
		draft: "",
		view: null,
	});

	// Missing localStorage entry falls back to initial prompt without creating storage entry
	draftStore.delete(`dsh.conversation.${preparedId}`);
	await native.startPreparedTask(preparedId, "initial server prompt");
	expect(promptMock).toHaveBeenLastCalledWith(
		[{ type: "text", text: "initial server prompt" }],
		"queue",
	);
	expect(draftStore.has(`dsh.conversation.${preparedId}`)).toBe(false);
	await convFiber.dispose();

	// 3. A shown session that leaves its lane hands the view to the next live one
	activePanelId = "session-tabs";
	const inReview: SessionSummary = {
		...review,
		projectionValues: {
			kanban: {
				createdAt: 1000,
				reviewAt: Date.now(),
				links: [],
				sessionId: review.id,
			},
		},
	};
	visibleSessions = [running, inReview];
	sessionTabsMock.select(running.id);
	sessionTabsMock.select.mockClear();
	sessionTabsMock.close.mockClear();
	visibleSessions = [
		{
			...running,
			running: false,
			projectionValues: {
				kanban: {
					createdAt: 1000,
					doneAt: Date.now(),
					links: [],
					sessionId: running.id,
				},
			},
		},
		inReview,
	];
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.close).toHaveBeenCalledWith(running.id);
	expect(sessionTabsMock.getSnapshot().selectedId).toBe(review.id);

	// 4. The advance never fires twice for the same departure, and closes when nothing is live
	sessionTabsMock.close.mockClear();
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.close).not.toHaveBeenCalled();
	sessionTabsMock.select(inReview.id);
	sessionTabsMock.select.mockClear();
	sessionTabsMock.close.mockClear();
	visibleSessions = [
		{
			...inReview,
			projectionValues: {
				kanban: {
					createdAt: 1000,
					doneAt: Date.now(),
					links: [],
					sessionId: inReview.id,
				},
			},
		},
	];
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.close).toHaveBeenCalledWith(inReview.id);

	// The advance takes the row after the departed one, not the top row
	const row = (
		id: string,
		updatedAt: number,
		lane: "reviewAt" | "doneAt" = "reviewAt",
	): SessionSummary => ({
		...review,
		id: id as SessionId,
		updatedAt,
		projectionValues: {
			kanban: {
				createdAt: 1000,
				[lane]: Date.now(),
				links: [],
				sessionId: id as SessionId,
			},
		},
	});
	const [first, second, third] = [
		row("row-1", 3000),
		row("row-2", 2000),
		row("row-3", 1000),
	];
	visibleSessions = [first, second, third];
	sessionTabsMock.select(second.id);
	sessionTabsMock.select.mockClear();
	visibleSessions = [first, row("row-2", 2000, "doneAt"), third];
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.getSnapshot().selectedId).toBe(third.id);

	// A departure seen from another panel leaves the view alone
	activePanelId = "kanban";
	sessionTabsMock.select.mockClear();
	sessionTabsMock.close.mockClear();
	visibleSessions = [first, row("row-3", 1000, "doneAt")];
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.select).not.toHaveBeenCalled();
	expect(sessionTabsMock.close).not.toHaveBeenCalled();
	activePanelId = "session-tabs";

	// A session the board never listed is not live, so finishing its turn moves nothing
	const unmanaged: SessionSummary = {
		...review,
		id: "unmanaged" as SessionId,
		running: true,
		projectionValues: {},
	};
	visibleSessions = [first, unmanaged];
	sessionTabsMock.select(unmanaged.id);
	sessionTabsMock.select.mockClear();
	visibleSessions = [first, { ...unmanaged, running: false }];
	for (const listener of sessionListeners) listener();
	expect(sessionTabsMock.select).not.toHaveBeenCalled();
	expect(sessionTabsMock.close).not.toHaveBeenCalled();

	await splitProvider.dispose();
	expect(sessionTabsMock.setNextView).toHaveBeenLastCalledWith(undefined);
	expect(sessionTabsListeners.size).toBe(0);
	expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(0);
	native.selectSession(review.id);
	expect(openSessionMock).toHaveBeenCalledWith(review.id);
	splitProvider = installSplit();
	await splitProvider.await();
	expect(nextView).toBeDefined();

	// 5. Board selection selects a tab
	sessionTabsMock.select.mockClear();
	openSessionMock.mockClear();
	native.selectSession(review.id);
	expect(sessionTabsMock.select).toHaveBeenCalledExactlyOnceWith(review.id);
	expect(openSessionMock).not.toHaveBeenCalled();

	visibleSessions = [running, review];
	for (const listener of sessionListeners) listener();
	expect(link.href).toBe(renderFaviconBadgeUri({ review: 1, running: 1 }));
	await favicon.dispose();
	expect(link.href).toBe("original.ico");
	favicon = ctx.plugin(faviconPlugin);
	await favicon.await();
	expect(link.href).toBe(renderFaviconBadgeUri({ review: 1, running: 1 }));
	// Switch mode back to "workspaces": sidebar.workspaces is disposed and top sidebar icon returns
	ctx.sidebarMode.setMode("workspaces");
	expect(ctx.slots.entries("sidebar.workspaces")[0]).toBeUndefined();
	expect(ctx.slots.entries("sidebar.panellist")[0]).toBeDefined();
	const sidebarMode = ctx.sidebarMode;
	// Another plugin wraps startSession on top of Kanban's wrapper
	const inner = ctx.uiWorkspace.startSession;
	const outer = vi.fn((...args: Parameters<typeof inner>) => inner(...args));
	ctx.uiWorkspace.startSession = outer;
	await fiber.dispose();
	// Disposal leaves the later wrapper in place, and Kanban's passes calls through
	expect(
		Object.getOwnPropertyDescriptor(ctx.uiWorkspace, "startSession")?.value,
	).toBe(outer);
	sidebarMode.setMode("kanban");
	startSessionMock.mockClear();
	ctx.uiWorkspace.startSession();
	expect(startSessionMock).toHaveBeenCalledTimes(1);
	ctx.uiWorkspace.startSession = startSessionMock;
	sidebarMode.setMode("workspaces");
	expect(link.href).toBe(renderFaviconBadgeUri({ review: 0, running: 1 }));
	expect(sessionListeners.size).toBe(1);
	await favicon.dispose();
	expect(link.href).toBe("original.ico");
	expect(sessionListeners.size).toBe(0);
	expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(0);
	expect(ctx.slots.entries("sessionTabs.subagent.status")).toHaveLength(0);
	removeSplit();
	removeSplit = declareSplitSlots();
	expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(0);
	expect(ctx.slots.entries("sessionTabs.subagent.status")).toHaveLength(0);
	const reactivated = ctx.plugin(clientPlugin);
	await reactivated.await();
	expect(reactivated.state).toBe(2);
	expect(ctx.slots.entries("sessionTabs.tab.status")).toHaveLength(1);
	expect(ctx.slots.entries("sessionTabs.subagent.status")).toHaveLength(1);
	await reactivated.dispose();
	removeSplit();
	await registryFiber.dispose();
});

test("activates Kanban board and sidebar without remote.kanban and enables search lazily", async () => {
	const { SlotRegistry, clientPlugin } = await loadClientRuntime();
	vi.stubGlobal("window", windowEvents);

	const ctx = new Context();
	const registryFiber = ctx.plugin(SlotRegistry);
	await registryFiber.await();
	ctx.slots.register(
		{
			name: "root",
			children: {
				"sidebar.panellist": { kind: "list", scope: "root" },
				main: { kind: "keyed", scope: "root" },
				"conversation.chat.commandview": { kind: "keyed", scope: "session" },
				"sidebar.workspaces": {
					kind: "single",
					scope: "root",
					inject: {
						hooks: {
							sectionScroller: (_standard, { useSectionScroller }) =>
								useSectionScroller,
						},
					} satisfies SidebarSectionInjected,
				},
				"conversation.input.left": { kind: "list", scope: "session" },
			},
		},
		(
			_props: PropsRenderSlots<
				| "sidebar.panellist"
				| "main"
				| "conversation.chat.commandview"
				| "sidebar.workspaces"
				| "conversation.input.left"
			>,
		) => null,
	);
	ctx.provide("uiWorkspace", { openSession: vi.fn(), startSession: vi.fn() });
	// a running session without a status, so Kanban asks the host to fill it
	const flaky = "flaky" as SessionId;
	const sessionListeners = new Set<() => void>();
	ctx.provide("sessions", {
		create: vi.fn(),
		using: vi.fn(),
		retain: vi.fn(),
		binding: () => undefined,
		refresh: async () => {},
		refreshProjections: async () => {},
		list: {
			getSnapshot: () => ({
				ids: [flaky],
				byId: { [flaky]: { id: flaky, running: true, retainedBy: {} } },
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
			getSnapshot: () => ({ items: [], archivedSessionIds: [] }),
			subscribe: () => () => {},
		},
	});
	ctx.provide("uiSession:sessionStatus", {
		getSnapshot: () => new Map(),
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} },
	});
	ctx.provide("layout", {
		selectPanel: () => {},
		panelInfo: {
			getSnapshot: () => ({ activePanelId: null }),
			subscribe: () => () => {},
		},
	});

	const fiber = ctx.plugin(clientPlugin);
	await fiber.await();
	expect(fiber.state).toBe(2);

	const kanbanSlot = ctx.slots
		.entries("main")
		.find((slot) => slot.options.key === "kanban");
	expect(kanbanSlot).toBeDefined();
	// edge case: slot registry erases injected prop types
	const injected = (
		kanbanSlot as unknown as {
			inject: () => {
				searchStore?: {
					getSnapshot: () => { searchSessions: unknown } | undefined;
					subscribe: (listener: () => void) => () => void;
				};
			};
		}
	).inject();
	expect(injected.searchStore?.getSnapshot()).toBeUndefined();

	const onSearchChange = vi.fn();
	const off = injected.searchStore?.subscribe(onSearchChange);
	const remoteSearch = vi.fn();
	const remoteSearchEvents = vi.fn();
	const fillStatus = vi.fn(async () => ({
		ok: true,
		value: { failed: [flaky] },
	}));
	const kanbanRemote = {
		search: remoteSearch,
		searchEvents: remoteSearchEvents,
		fillStatus,
	};
	const remoteMock: {
		$mount: () => Promise<void>;
		kanban?: typeof kanbanRemote;
	} = {
		$mount: async () => {
			remoteMock.kanban = kanbanRemote;
			ctx.provide("remote:kanban", kanbanRemote);
		},
	};
	ctx.provide("remote", remoteMock);
	await vi.waitFor(() => {
		expect(injected.searchStore?.getSnapshot()).toBeDefined();
	});
	expect(onSearchChange).toHaveBeenCalled();
	off?.();

	// a failed status is asked for again on later list changes, three times at most
	for (let change = 0; change < 6; change += 1) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		for (const listener of sessionListeners) listener();
	}
	expect(fillStatus).toHaveBeenCalledTimes(4);

	await fiber.dispose();
	await registryFiber.dispose();
});
