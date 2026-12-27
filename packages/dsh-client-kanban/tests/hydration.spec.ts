import { Context } from "@deepseek-ai/cordis";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionStatus } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("react", () => ({
	useState: vi.fn(),
	useEffect: vi.fn(),
	useMemo: vi.fn(),
	useCallback: vi.fn(),
	useRef: vi.fn(() => ({ current: null })),
	useSyncExternalStore: vi.fn(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: () => null,
	Fragment: Symbol.for("react.fragment"),
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ Menu: "Menu" }));

import { apply } from "../src/client/index.tsx";

afterEach(() => {
	vi.unstubAllGlobals();
});

test("fills missing statuses of sidebar-relevant sessions in one request, then reloads the list", async () => {
	const ctx = new Context();

	vi.stubGlobal("window", {
		addEventListener: () => {},
		removeEventListener: () => {},
	});
	vi.stubGlobal("localStorage", {
		getItem: (key: string) =>
			key === "dsh-kanban-selected-workspace" ? "ws-1" : null,
	});

	ctx.provide("slots", {
		inject: (_key: string, cb: () => void) => {
			cb();
			return () => {};
		},
		register: () => () => {},
	});

	ctx.provide("uiWorkspace", { openSession: () => {}, startSession: () => {} });
	ctx.provide("sidebarRight", { openResource: () => {} });

	const sActive = "s-active" as SessionId;
	const sRunning = "s-running" as SessionId;
	const sAlert = "s-alert" as SessionId;
	const sIdle = "s-idle" as SessionId;
	const sAlready = "s-already" as SessionId;

	const sessionStatusMap = new Map<SessionId, SessionStatus>([
		[
			sAlert,
			{
				running: false,
				completionUnread: false,
				completionFailed: false,
				pendingInteraction: {
					kind: "question",
				} as unknown as SessionStatus["pendingInteraction"],
			},
		],
	]);

	ctx.provide("uiSession:sessionStatus", {
		getSnapshot: () => sessionStatusMap,
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: {
			getSnapshot: () => sessionStatusMap,
			subscribe: () => () => {},
		},
	});
	ctx.provide("layout", {
		selectPanel: () => {},
		panelInfo: {
			getSnapshot: () => ({ activePanelId: null }),
			subscribe: () => () => {},
		},
	});

	const remoteSearch = async () => ({
		ok: true as const,
		value: { items: [], hasMore: false },
	});
	const remoteSearchEvents = async () => ({
		ok: true as const,
		value: { items: [] },
	});
	const fillStatus = vi.fn(async (_request: { sessionIds: SessionId[] }) => ({
		ok: true as const,
		value: { failed: [] },
	}));
	ctx.provide("remote", {
		$mount: async () => {
			ctx.provide("remote:kanban", {
				search: remoteSearch,
				searchEvents: remoteSearchEvents,
				fillStatus,
			});
		},
		kanban: {
			search: remoteSearch,
			searchEvents: remoteSearchEvents,
			fillStatus,
		},
		workspaceFiles: {},
	});
	ctx.provide("remote:workspaceFiles", {});

	const now = Date.now();
	const sessionsById: Record<string, SessionSummary> = {
		[sActive]: {
			id: sActive,
			displayTitle: "Active Session",
			running: false,
			blank: false,
			updatedAt: now - 1000,
			retainedBy: { mainView: 1 },
		},
		[sRunning]: {
			id: sRunning,
			displayTitle: "Running Session",
			running: true,
			blank: false,
			updatedAt: now - 1000,
			retainedBy: {},
		},
		[sAlert]: {
			id: sAlert,
			displayTitle: "Alert Session",
			running: false,
			blank: false,
			updatedAt: now - 1000,
			retainedBy: {},
		},
		[sIdle]: {
			id: sIdle,
			displayTitle: "Idle Workspace Session",
			running: false,
			blank: false,
			updatedAt: now - 500,
			retainedBy: {},
		},
		[sAlready]: {
			id: sAlready,
			displayTitle: "Already Hydrated Session",
			running: true,
			blank: false,
			updatedAt: now - 500,
			retainedBy: {},
			projectionValues: { kanban: null },
		},
	};

	const refresh = vi.fn(async () => {
		for (const id of [sActive, sRunning, sAlert]) {
			sessionsById[id] = {
				...sessionsById[id],
				projectionValues: { kanban: null },
			};
		}
	});
	const listeners = new Set<() => void>();

	ctx.provide("sessions", {
		create: async () => "session-created" as SessionId,
		using: async () => undefined,
		retain: () => ({ release: () => {} }),
		binding: () => undefined,
		refreshProjections: async () => {},
		search: async () => ({
			ok: true as const,
			value: { items: [], hasMore: false },
		}),
		searchResultLimit: 20,
		refresh,
		list: {
			getSnapshot: () => ({
				ids: [sActive, sRunning, sAlert, sIdle, sAlready],
				byId: sessionsById,
				phase: "settled",
				projectionsBySession: {},
			}),
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		},
	});

	ctx.provide("workspaces", {
		list: {
			getSnapshot: () => ({
				items: [
					{
						workspaceId: "ws-1",
						path: "/path/ws-1",
						sessionIds: [sActive, sRunning, sAlert, sIdle],
						title: "Workspace 1",
						createdAt: "2026-10-29T00:00:00Z",
						updatedAt: "2026-10-29T00:00:00Z",
					},
				],
			}),
			subscribe: () => () => {},
		},
	});

	const fiber = ctx.plugin({ apply });
	await fiber.await();

	await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
	for (const listener of listeners) listener();

	// idle and already-known sessions are left alone, and a repeated list update asks nothing again
	expect(fillStatus.mock.calls.map(([request]) => request)).toEqual([
		{ sessionIds: [sActive, sRunning, sAlert] },
	]);
});

function createClientHarness(options: {
	sessionsById: Record<string, SessionSummary>;
	refresh: () => Promise<void>;
	fillStatus: (
		request: { sessionIds: SessionId[] },
		signal: AbortSignal,
	) => Promise<{ ok: true; value: { failed: SessionId[] } } | { ok: false }>;
}) {
	const ctx = new Context();
	const sids = Object.keys(options.sessionsById) as SessionId[];
	vi.stubGlobal("window", {
		addEventListener: () => {},
		removeEventListener: () => {},
	});
	vi.stubGlobal("localStorage", { getItem: () => null });
	ctx.provide("slots", {
		inject: (_key: string, cb: () => void) => {
			cb();
			return () => {};
		},
		register: () => () => {},
	});
	ctx.provide("uiWorkspace", { openSession: () => {}, startSession: () => {} });
	ctx.provide("sidebarRight", { openResource: () => {} });
	const statusMap = new Map<SessionId, SessionStatus>();
	ctx.provide("uiSession:sessionStatus", {
		getSnapshot: () => statusMap,
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: {
			getSnapshot: () => statusMap,
			subscribe: () => () => {},
		},
	});
	ctx.provide("layout", {
		selectPanel: () => {},
		panelInfo: {
			getSnapshot: () => ({ activePanelId: null }),
			subscribe: () => () => {},
		},
	});
	const remoteSearch = async () => ({
		ok: true as const,
		value: { items: [], hasMore: false },
	});
	const remoteSearchEvents = async () => ({
		ok: true as const,
		value: { items: [] },
	});
	let activeFill = options.fillStatus;
	let remoteFork: ReturnType<Context["plugin"]> | undefined;
	const remoteObj = {
		$mount: async () => {
			await mountRemote();
		},
		kanban: {
			search: remoteSearch,
			searchEvents: remoteSearchEvents,
			fillStatus: options.fillStatus,
		},
		workspaceFiles: {},
	};
	const mountRemote = async () => {
		const kanban = {
			search: remoteSearch,
			searchEvents: remoteSearchEvents,
			fillStatus: activeFill,
		};
		remoteObj.kanban = kanban;
		remoteFork = ctx.plugin({
			apply(subCtx) {
				subCtx.provide("remote:kanban", kanban);
			},
		});
		await remoteFork.await();
	};
	ctx.provide("remote", remoteObj);
	ctx.provide("remote:workspaceFiles", {});
	const listeners = new Set<() => void>();
	ctx.provide("sessions", {
		create: async () => "session-created" as SessionId,
		using: async () => undefined,
		retain: () => ({ release: () => {} }),
		binding: () => undefined,
		refreshProjections: async () => {},
		search: async () => ({
			ok: true as const,
			value: { items: [], hasMore: false },
		}),
		searchResultLimit: 20,
		refresh: options.refresh,
		list: {
			getSnapshot: () => ({
				ids: sids,
				byId: options.sessionsById,
				phase: "settled",
				projectionsBySession: {},
			}),
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		},
	});
	ctx.provide("workspaces", {
		list: {
			getSnapshot: () => ({ items: [] }),
			subscribe: () => () => {},
		},
	});
	return {
		ctx,
		notifyList: () => {
			for (const listener of listeners) listener();
		},
		remountRemote: async (nextFill: typeof options.fillStatus) => {
			activeFill = nextFill;
			await remoteFork?.dispose();
			await mountRemote();
		},
	};
}

test("retries missing statuses after remote.kanban remount and thrown rejections", async () => {
	const s1 = "s-1" as SessionId;
	const sessionsById: Record<string, SessionSummary> = {
		[s1]: {
			id: s1,
			displayTitle: "Session 1",
			running: true,
			blank: false,
			updatedAt: Date.now(),
			retainedBy: {},
		},
	};
	let resolveFirst: ((value: { ok: false }) => void) | undefined;
	const firstFill = vi.fn(
		() =>
			new Promise<{ ok: false }>((resolve) => {
				resolveFirst = resolve;
			}),
	);
	const secondFill = vi
		.fn<
			(
				request: { sessionIds: SessionId[] },
				signal: AbortSignal,
			) => Promise<{ ok: true; value: { failed: SessionId[] } }>
		>()
		.mockRejectedValueOnce(new Error("no active connection"))
		.mockImplementationOnce(async () => ({
			ok: true as const,
			value: { failed: [] },
		}));
	const refresh = vi.fn(async () => {
		sessionsById[s1] = {
			...sessionsById[s1],
			projectionValues: { kanban: null },
		};
	});

	const harness = createClientHarness({
		sessionsById,
		refresh,
		fillStatus: firstFill,
	});
	const fiber = harness.ctx.plugin({ apply });
	await fiber.await();
	await vi.waitFor(() => expect(firstFill).toHaveBeenCalledOnce());

	// Remount before the aborted first call settles, then resolve the stale first call late
	await harness.remountRemote(secondFill);
	resolveFirst?.({ ok: false });

	await vi.waitFor(() => expect(secondFill).toHaveBeenCalledTimes(1));
	// After the thrown rejection cleared requestedStatus, a subsequent list update retries
	await vi.waitFor(() => {
		harness.notifyList();
		expect(secondFill).toHaveBeenCalledTimes(2);
	});
	await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
});

test("re-refreshes once when the first sessions.refresh joins a stale list without kanban projections", async () => {
	const s1 = "s-stale" as SessionId;
	const sessionsById: Record<string, SessionSummary> = {
		[s1]: {
			id: s1,
			displayTitle: "Stale Session",
			running: true,
			blank: false,
			updatedAt: Date.now(),
			retainedBy: {},
		},
	};
	const fillStatus = vi.fn(async () => ({
		ok: true as const,
		value: { failed: [] },
	}));
	const refresh = vi
		.fn<() => Promise<void>>()
		.mockResolvedValueOnce(undefined)
		.mockImplementationOnce(async () => {
			sessionsById[s1] = {
				...sessionsById[s1],
				projectionValues: { kanban: null },
			};
		});

	const harness = createClientHarness({
		sessionsById,
		refresh,
		fillStatus,
	});
	const fiber = harness.ctx.plugin({ apply });
	await fiber.await();

	await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
	expect(fillStatus).toHaveBeenCalledOnce();
});
