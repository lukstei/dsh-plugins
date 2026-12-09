import type { Context } from "@deepseek-ai/cordis";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installNavigation } from "../src/client/navigation.ts";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

const SHOWN = "session-shown" as SessionId;
const BLANK = "session-blank" as SessionId;

function setup(items: unknown[]) {
	const binding = { session: BLANK };
	const sessions = {
		retain: vi.fn(() => ({ release: vi.fn() })),
		binding: vi.fn(() => binding),
		list: {
			getSnapshot: () => ({
				phase: "ready",
				ids: [SHOWN, BLANK],
				byId: { [SHOWN]: { updatedAt: 1 }, [BLANK]: { updatedAt: 2 } },
			}),
		},
	} as unknown as ISessions;
	const original = vi.fn();
	const uiWorkspace = {
		openSession: vi.fn(),
		startSession: original as (...args: unknown[]) => void,
		connectWorkspace: vi.fn(async () => BLANK),
	};
	const requestDraftInitialization = vi.fn(() => "accepted");
	let navigation = new AbortController();
	const ctx = {
		uiWorkspace,
		sidebarRight: {},
		layout: {
			panelInfo: {
				getSnapshot: () => ({ activePanelId: "session-tabs" }),
			},
			beginNavigation: () => {
				navigation.abort();
				navigation = new AbortController();
				return navigation.signal;
			},
		},
		workspaces: { list: { getSnapshot: () => ({ items }) } },
		conversation: { input: { requestDraftInitialization } },
	} as unknown as Context;
	sessionTabsStore.setCallbacks(
		vi.fn(),
		vi.fn(),
		() => sessions,
		() => "session-tabs",
	);
	sessionTabsStore.select(SHOWN);
	const dispose = installNavigation(ctx, sessions, () => undefined);
	return {
		uiWorkspace,
		original,
		requestDraftInitialization,
		binding,
		dispose,
	};
}

const workspaces = [
	{
		workspaceId: "ws-other",
		sessionIds: [BLANK],
		createdAt: "2026-01-02T00:00:00Z",
	},
	{
		workspaceId: "ws-shown",
		sessionIds: [SHOWN],
		createdAt: "2026-01-01T00:00:00Z",
	},
];
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => sessionTabsStore.clear());
afterEach(() => sessionTabsStore.clear());

describe("New Session while the tabs are shown", () => {
	it("reuses the shown workspace's blank session", async () => {
		const world = setup(workspaces);
		world.uiWorkspace.startSession();
		await settled();
		expect(world.uiWorkspace.connectWorkspace).toHaveBeenCalledWith(
			"ws-shown",
			{},
		);
		expect(sessionTabsStore.getSnapshot().selectedId).toBe(BLANK);
		expect(world.requestDraftInitialization).not.toHaveBeenCalled();
	});

	it("carries the preset and applies the prepared prompt", async () => {
		const world = setup(workspaces);
		world.uiWorkspace.startSession("ws-other", {
			agentPreset: "plugin",
			prompt: "prefill",
		});
		await settled();
		expect(world.uiWorkspace.connectWorkspace).toHaveBeenCalledWith(
			"ws-other",
			{ agentPreset: "plugin" },
		);
		expect(world.requestDraftInitialization).toHaveBeenCalledWith(
			world.binding,
			{ prompt: "prefill" },
		);
	});

	it("drops a request a later navigation superseded", async () => {
		const world = setup(workspaces);
		world.uiWorkspace.startSession();
		world.uiWorkspace.startSession("ws-other", { prompt: "second" });
		await settled();
		expect(world.requestDraftInitialization).toHaveBeenCalledTimes(1);
	});

	it("leaves a host without any workspace to the original", () => {
		const world = setup([]);
		world.uiWorkspace.startSession();
		expect(world.original).toHaveBeenCalledTimes(1);
	});
});

describe("startSession wrapper disposal", () => {
	it("keeps a later wrapper in place and passes calls through", () => {
		const world = setup(workspaces);
		const inner = world.uiWorkspace.startSession;
		const outer = vi.fn((...args: unknown[]) => inner(...args));
		world.uiWorkspace.startSession = outer;
		world.dispose();
		expect(world.uiWorkspace.startSession).toBe(outer);
		world.uiWorkspace.startSession();
		expect(world.original).toHaveBeenCalledTimes(1);
	});

	it("restores the original when its wrapper is still current", () => {
		const world = setup(workspaces);
		world.dispose();
		expect(world.uiWorkspace.startSession).toBe(world.original);
	});
});
