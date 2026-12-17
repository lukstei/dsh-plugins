// @vitest-environment happy-dom
import type { Context } from "@deepseek-ai/cordis";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installNavigation } from "../src/client/navigation.ts";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import {
	OVERLAY_VIEW_CLASS,
	SIDE_WINDOW_CLASS,
} from "../src/client/window-classes.ts";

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
	const openResource = vi.fn();
	const requestDraftInitialization = vi.fn(() => "accepted");
	let navigation = new AbortController();
	const ctx = {
		uiWorkspace,
		sidebarRight: { openResource },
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
		sidebarRight: ctx.sidebarRight as {
			openResource: (address: string) => void;
		},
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

describe("opens while the tabs are shown", () => {
	const A = "session-a" as SessionId;
	const B = "session-b" as SessionId;
	const titles = () =>
		sessionTabsStore
			.getSnapshot()
			.overlayStacks.get(SHOWN)
			?.map((window) => (window.kind === "session" ? window.target : "?"));

	it.each([SIDE_WINDOW_CLASS, OVERLAY_VIEW_CLASS])(
		"replaces the open windows, and stacks only for a click inside .%s",
		async (windowClass) => {
			const world = setup(workspaces);
			world.uiWorkspace.openSession(A);
			world.uiWorkspace.openSession(B);
			expect(titles()).toEqual([B]);

			const inWindow = document.createElement("div");
			inWindow.className = windowClass;
			const link = document.createElement("span");
			inWindow.append(link);
			document.body.append(inWindow);
			inWindow.addEventListener("click", () =>
				world.uiWorkspace.openSession(A),
			);
			link.click();
			expect(titles()).toEqual([B, A]);
			await settled();

			world.uiWorkspace.openSession(B);
			expect(titles()).toEqual([B]);
			inWindow.remove();
			world.dispose();
		},
	);
});

describe("file opens while the tabs are shown", () => {
	const A = "session-a" as SessionId;
	const paths = () =>
		sessionTabsStore
			.getSnapshot()
			.overlayStacks.get(SHOWN)
			?.map((window) => (window.kind === "file" ? window.path : "?"));
	const owners = () =>
		sessionTabsStore
			.getSnapshot()
			.overlayStacks.get(SHOWN)
			?.map((window) => (window.kind === "file" ? window.ownerSessionId : "?"));

	function inWindowAnd(run: () => void): void {
		const inWindow = document.createElement("div");
		inWindow.className = SIDE_WINDOW_CLASS;
		const inner = document.createElement("span");
		inWindow.append(inner);
		document.body.append(inWindow);
		inWindow.addEventListener("click", run);
		inner.click();
		inWindow.remove();
	}

	function fileLink(path: string): HTMLAnchorElement {
		const anchor = document.createElement("a");
		anchor.href = `file://${path}`;
		document.body.append(anchor);
		return anchor;
	}

	it("replaces for a file link in the conversation and owns it by the shown session", async () => {
		const world = setup(workspaces);
		world.uiWorkspace.openSession(A);
		fileLink("/repo/a.ts").click();
		expect(paths()).toEqual(["/repo/a.ts"]);
		expect(owners()).toEqual([SHOWN]);
		await settled();
		world.dispose();
	});

	it("stacks a file link clicked inside a window under that window's owner", async () => {
		const world = setup(workspaces);
		world.uiWorkspace.openSession(A);
		const inWindow = document.createElement("div");
		inWindow.className = SIDE_WINDOW_CLASS;
		const anchor = fileLink("/repo/a.ts");
		inWindow.append(anchor);
		document.body.append(inWindow);
		anchor.click();
		inWindow.remove();
		expect(paths()).toEqual(["?", "/repo/a.ts"]);
		expect(owners()?.at(-1)).toBe(A);
		await settled();
		world.dispose();
	});

	it("replaces for an openResource call outside a window and stacks inside one", async () => {
		const world = setup(workspaces);
		const address = (path: string) =>
			`dsh-resource://file/session/${SHOWN}/${path}`;
		world.sidebarRight.openResource(address("/repo/a.ts"));
		world.sidebarRight.openResource(address("/repo/b.ts"));
		expect(paths()).toEqual(["/repo/b.ts"]);
		await settled();
		inWindowAnd(() => world.sidebarRight.openResource(address("/repo/c.ts")));
		expect(paths()).toEqual(["/repo/b.ts", "/repo/c.ts"]);
		await settled();
		world.dispose();
	});
});
