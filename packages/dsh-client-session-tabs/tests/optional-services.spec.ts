import "../src/client/dsh.d.ts";
import { Context, Service } from "@deepseek-ai/cordis";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, expect, test, vi } from "vitest";
import * as zod from "zod";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

interface ClientPlugin {
	inject: readonly string[];
	apply: (ctx: Context) => void;
}

let loadedClientPlugin: ClientPlugin | undefined;

async function loadClientPlugin(): Promise<ClientPlugin> {
	if (loadedClientPlugin !== undefined) return loadedClientPlugin;
	const loaded: { plugin?: ClientPlugin } = {};
	vi.stubGlobal("window", {
		__ModuleLoader__: {
			load: ({
				factory,
			}: {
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

afterEach(() => {
	vi.unstubAllGlobals();
	sessionTabsStore.clear();
});

/** The services the pane needs, without the file and sidebar services behind its windows. */
function paneContext() {
	vi.stubGlobal("document", {
		querySelectorAll: () => [],
		createElement: () => ({ setAttribute: () => {}, remove: () => {} }),
		head: { appendChild: () => {} },
		addEventListener: () => {},
		removeEventListener: () => {},
	});

	const ctx = new Context();
	const registered: string[] = [];
	const injected = new Map<string, () => unknown>();
	ctx.provide("slots", {
		entriesOfSlot: () => [],
		getVersion: () => 0,
		subscribe: () => () => {},
		registerFactory: () => () => {},
		inject: (_key: string, callback: () => void) => {
			callback();
			return () => {};
		},
		register: (def: { name: string; inject?: () => unknown }) => {
			registered.push(def.name);
			if (def.inject !== undefined) injected.set(def.name, def.inject);
			return () => {
				const index = registered.lastIndexOf(def.name);
				if (index !== -1) registered.splice(index, 1);
			};
		},
	});
	ctx.provide("layout", {
		selectPanel: () => {},
		panelInfo: { getSnapshot: () => ({ activePanelId: null }) },
	});
	ctx.provide("sessions", {
		list: {
			getSnapshot: () => ({
				ids: [],
				byId: {},
				phase: "ready",
				projectionsBySession: {},
			}),
			subscribe: () => () => {},
		},
		retain: () => ({ release: () => {} }),
	});
	ctx.provide("workspaces", {
		list: {
			getSnapshot: () => ({
				items: [],
				archivedSessionIds: [] as SessionId[],
				pinnedSessionIds: [],
				state: "idle",
				phase: "ready",
				error: null,
			}),
			subscribe: () => () => {},
		},
	});
	ctx.provide("uiWorkspace", {
		openSession: () => {},
		startSession: () => {},
		openWorkspace: () => {},
	});

	return { ctx, registered, injected };
}

test("activates without the optional window services and keeps the pane available", async () => {
	const { ctx, registered } = paneContext();

	const clientPlugin = await loadClientPlugin();
	const fiber = ctx.plugin(clientPlugin as never, undefined as never);
	await fiber;
	expect(fiber.state).toBe(2);
	expect(ctx.sessionTabs).toBeDefined();
	expect(registered).toContain("main");
	expect(registered).toContain("sessionTabs.pane");
	// The window occupants wait for the file and sidebar services they need.
	expect(registered).not.toContain("sessionTabs.overlay");

	await fiber.dispose();
});

test("file windows read through a remote that a sibling plugin provides", async () => {
	const { ctx, injected } = paneContext();
	const read = vi.fn(async () => "text");
	// The gateway installs `remote` and each namespace from its own fiber, so both need `inject`.
	class Remote extends Service {
		constructor(owner: Context) {
			super(owner, "remote");
		}
	}
	await ctx.plugin({
		name: "api-gateway",
		apply: (gatewayCtx: Context) => {
			new Remote(gatewayCtx);
		},
	});
	await ctx.plugin({
		name: "api-workspace-files",
		apply: (filesCtx: Context) => {
			filesCtx.provide("remote.workspaceFiles", { read });
		},
	});
	ctx.provide("sidebarRight", {
		openResource: () => {},
		openTab: () => {},
		openContent: () => {},
		openResourceIn: () => {},
		openTabIn: () => {},
	});

	const fiber = ctx.plugin(
		(await loadClientPlugin()) as never,
		undefined as never,
	);
	await fiber;
	const services = injected.get("sessionTabs.overlay")?.() as {
		readFile: (...args: unknown[]) => Promise<unknown>;
	};

	await expect(services.readFile("s1", "/a.ts", 1)).resolves.toBe("text");
	await fiber.dispose();
});
