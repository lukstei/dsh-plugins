import "../src/client/dsh.d.ts";
import { Context } from "@deepseek-ai/cordis";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, expect, test, vi } from "vitest";
import * as zod from "zod";
import {
	SESSION_TABS_STORAGE_KEY,
	sessionTabsStore,
} from "../src/client/session-tabs-store.ts";

const RESTORED_ID = "session-restored" as SessionId;

interface ClientPlugin {
	inject: readonly string[];
	apply: (ctx: Context) => void;
}

let loadedClientPlugin: ClientPlugin | undefined;

/** Load the client bundle with the same stubs the activation spec uses. */
async function loadClientPlugin(): Promise<ClientPlugin> {
	// edge case: the bundle is evaluated once per test file, so later tests reuse the factory result
	if (loadedClientPlugin !== undefined) return loadedClientPlugin;
	const loaded: { plugin?: ClientPlugin } = {};
	vi.stubGlobal("window", {
		innerWidth: 1200,
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
				id: string;
				factory: (require: (mod: string) => unknown) => unknown;
			}) => {
				loaded.plugin = factory((module) => {
					if (module === "zod") return zod;
					if (module === "react")
						return {
							Component: class {},
							createContext: () => ({ Provider: () => null }),
						};
					return {};
				}) as ClientPlugin;
			},
		},
	});
	// @ts-expect-error Bundle output has no generated declaration file
	await import("../dist/client.js");
	loadedClientPlugin = loaded.plugin as ClientPlugin;
	return loadedClientPlugin;
}

/** Browser globals the plugin touches during activation and hydration. */
function stubBrowserStorage(): void {
	vi.stubGlobal("document", {
		querySelectorAll: () => [],
		createElement: () => ({ setAttribute: () => {}, remove: () => {} }),
		head: { appendChild: () => {} },
		addEventListener: () => {},
		removeEventListener: () => {},
	});
	const storage = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => {
			storage.set(key, value);
		},
		removeItem: (key: string) => {
			storage.delete(key);
		},
	});
}

/**
 * Activation world where `layout.selectPanel` rejects an unregistered main key,
 * exactly as `ILayout.selectPanel` does.
 */
function createHarness(options?: {
	archivedSessionIds?: readonly SessionId[];
	workspacesPending?: boolean;
}): {
	finishWorkspaces: () => void;
	ctx: Context;
	activePanelId: () => string | null;
	emitSessionList: (ids: readonly SessionId[], omitById?: boolean) => void;
	retain: ReturnType<typeof vi.fn>;
} {
	const registeredMainKeys = new Set<string>();
	const listListeners = new Set<() => void>();
	let listedIds: SessionId[] = [RESTORED_ID];
	const retain = vi.fn((id: SessionId) => ({
		release: () => {},
		sessionId: id,
	}));
	let byIdMap: Record<string, SessionSummary> = {
		[RESTORED_ID]: {
			id: RESTORED_ID,
			displayTitle: "restored",
			running: false,
			blank: false,
			updatedAt: 1,
			retainedBy: {},
			projectionValues: {},
		},
	};
	let activePanelId: string | null = null;
	const workspaceListeners = new Set<() => void>();
	let workspacePhase = options?.workspacesPending ? "pending" : "ready";
	const ctx = new Context();

	ctx.provide("slots", {
		entriesOfSlot: () => [],
		getVersion: () => 0,
		subscribe: () => () => {},
		registerFactory: () => () => {},
		inject: (_key: string, callback: () => void) => {
			callback();
			return () => {};
		},
		register: (def: { name: string; key?: string }) => {
			if (def.name === "main" && def.key !== undefined) {
				registeredMainKeys.add(def.key);
			}
			return () => {
				if (def.key !== undefined) registeredMainKeys.delete(def.key);
			};
		},
	});
	ctx.provide("layout", {
		selectPanel: (id: string | null) => {
			if (id !== null && !registeredMainKeys.has(id)) {
				throw new Error(
					`layout.selectPanel: main panel "${id}" is not registered`,
				);
			}
			activePanelId = id;
		},
		panelInfo: {
			getSnapshot: () => ({ activePanelId }),
			subscribe: () => () => {},
		},
	});
	ctx.provide("sessions", {
		list: {
			getSnapshot: () => ({
				ids: [...listedIds],
				byId: byIdMap,
				phase: "ready",
				projectionsBySession: {},
			}),
			subscribe: (listener: () => void) => {
				listListeners.add(listener);
				return () => {
					listListeners.delete(listener);
				};
			},
		},
		retain,
		subagentAddress: () => undefined,
	});
	ctx.provide("workspaces", {
		list: {
			getSnapshot: () => ({
				items: [],
				archivedSessionIds: [...(options?.archivedSessionIds ?? [])],
				pinnedSessionIds: [],
				state: "idle",
				phase: workspacePhase,
				error: null,
			}),
			subscribe: (listener: () => void) => {
				workspaceListeners.add(listener);
				return () => {
					workspaceListeners.delete(listener);
				};
			},
		},
	});
	ctx.provide("uiSession.sessionStatus", {
		getSnapshot: () => new Map(),
		subscribe: () => () => {},
	});
	ctx.provide("uiSession", {
		sessionStatus: {
			getSnapshot: () => new Map(),
			subscribe: () => () => {},
		},
	});
	ctx.provide("uiWorkspace", {
		openSession: () => {},
		startSession: () => {},
	});
	ctx.provide("sidebarRight", { openResource: () => {} });
	const workspaceFiles = { read: vi.fn(), readBytes: vi.fn() };
	ctx.provide("remote", { workspaceFiles });
	ctx.provide("remote.workspaceFiles", workspaceFiles);

	return {
		ctx,
		activePanelId: () => activePanelId,
		retain,
		finishWorkspaces: () => {
			workspacePhase = "ready";
			for (const listener of workspaceListeners) listener();
		},
		emitSessionList: (ids, omitById = false) => {
			listedIds = [...ids];
			if (omitById) {
				byIdMap = {};
			}
			for (const listener of listListeners) listener();
		},
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
	sessionTabsStore.clear();
});

test("restores a persisted session-tabs snapshot into the session-tabs panel", async () => {
	stubBrowserStorage();
	localStorage.setItem(
		SESSION_TABS_STORAGE_KEY,
		JSON.stringify({
			version: 2,
			selectedId: RESTORED_ID,
			native: false,
		}),
	);

	const clientPlugin = await loadClientPlugin();
	const { ctx, activePanelId } = createHarness();
	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber;
	// 2 is FiberState.ACTIVE
	expect(fiber.state).toBe(2);
	expect(activePanelId()).toBe("session-tabs");
	await fiber.dispose();
});

test("keeps a restored session whose summary remains retained in byId, and drops it when deleted", async () => {
	stubBrowserStorage();
	localStorage.setItem(
		SESSION_TABS_STORAGE_KEY,
		JSON.stringify({
			version: 2,
			selectedId: RESTORED_ID,
			native: false,
		}),
	);

	const clientPlugin = await loadClientPlugin();
	const { ctx, emitSessionList } = createHarness();
	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber;

	// Full list pull that omits id from `ids` while `byId` still holds the retained summary keeps it.
	emitSessionList([]);
	expect(ctx.sessionTabs.getSnapshot().selectedId).toBe(RESTORED_ID);

	// Deletion removes it from both ids and byId -> the workspace lets go.
	emitSessionList([], true);
	expect(ctx.sessionTabs.getSnapshot().selectedId).toBeUndefined();

	await fiber.dispose();
});

test("does not restore an archived session or load its conversation", async () => {
	stubBrowserStorage();
	localStorage.setItem(
		SESSION_TABS_STORAGE_KEY,
		JSON.stringify({
			version: 2,
			selectedId: RESTORED_ID,
			native: false,
		}),
	);

	const clientPlugin = await loadClientPlugin();
	const { ctx, activePanelId, retain } = createHarness({
		archivedSessionIds: [RESTORED_ID],
	});
	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber;

	expect(ctx.sessionTabs.getSnapshot().selectedId).toBeUndefined();
	expect(retain).not.toHaveBeenCalled();
	expect(activePanelId()).toBeNull();

	await fiber.dispose();
});

test("restores nothing until the workspace list has loaded", async () => {
	stubBrowserStorage();
	localStorage.setItem(
		SESSION_TABS_STORAGE_KEY,
		JSON.stringify({ version: 2, selectedId: RESTORED_ID, native: false }),
	);

	const clientPlugin = await loadClientPlugin();
	const { ctx, retain, finishWorkspaces } = createHarness({
		workspacesPending: true,
	});
	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber;

	expect(retain).not.toHaveBeenCalled();
	finishWorkspaces();
	expect(ctx.sessionTabs.getSnapshot().selectedId).toBe(RESTORED_ID);

	await fiber.dispose();
});
