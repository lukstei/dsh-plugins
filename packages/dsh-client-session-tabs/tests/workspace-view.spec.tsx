// @vitest-environment happy-dom
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => {
	const icon =
		(name: string) =>
		({ size }: { size?: number }) =>
			createElement("span", { "data-icon": name, "data-size": size });
	return {
		Button: ({ children, icon, ...props }: Record<string, unknown>) =>
			createElement(
				"button",
				{ type: "button", ...(props as Record<string, unknown>) },
				icon as ReactNode,
				children as ReactNode,
			),
		CodeBlock: () => null,
		IconCheckOutlineRegular: icon("check"),
		IconChevronDownOutlineRegular: icon("chevron-down"),
		IconChevronLeftOutlineRegular: icon("chevron-left"),
		IconCloseOutlineRegular: icon("close"),
		IconCopyOutlineRegular: icon("copy"),
		IconRightUpOutlineRegular: icon("right-up"),
		IconFullscreenOutlineRegular: icon("fullscreen"),
		languageForPath: () => undefined,
		MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
			children,
		MarkdownText: () => null,
		Menu: () => null,
		PathLabel: () => null,
		Tag: ({ children }: { children?: ReactNode }) => children,
		Tooltip: ({ children }: { children?: ReactNode }) => children,
		useClipboardCopy: () => ({ copied: false, onCopy: () => {} }),
	};
});

import { SessionNativeViewAction } from "../src/client/NativeViewAction.tsx";
import { SessionTabsView, SessionToolbar } from "../src/client/SessionTabs.tsx";
import { SessionTitle } from "../src/client/SessionTitle.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

const parentId = "parent" as SessionId;
const childId = "child" as SessionId;

const sessionsState = {
	byId: {
		[parentId]: {
			id: parentId,
			origin: "user",
			displayTitle: "Parent",
			running: false,
		},
		[childId]: {
			id: childId,
			origin: "subagent",
			parentId,
			displayTitle: "Child",
			running: false,
		},
	},
};
const workspacesState = {
	items: [{ workspaceId: "w1", title: "Repo", sessionIds: [parentId] }],
};

const selectorHook =
	(state: unknown) =>
	(selector: (value: never) => unknown): unknown =>
		selector(state as never);

const sessions = {
	retain: () => ({ release: () => {} }),
	list: { getSnapshot: () => ({ phase: "ready", ids: [parentId], byId: {} }) },
} as unknown as ISessions;

const renderSlot = vi.fn((name: string) =>
	name === "sessionTabs.tab.status"
		? "DOT"
		: name === "sessionTabs.pane"
			? "PANE"
			: null,
);

const SessionProvider = ({ children }: { children?: ReactNode }) => children;

describe("SessionToolbar", () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;

	beforeEach(() => {
		Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		renderSlot.mockClear();
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	const renderToolbar = (sessionId: SessionId) => {
		function Harness() {
			return SessionToolbar({
				sessionId,
				renderSlot: renderSlot as never,
				renderFactorySlot: () => null,
			});
		}
		act(() => {
			root.render(createElement(Harness));
		});
	};

	it("is a draggable toolbar row", () => {
		renderToolbar(parentId);
		const row = container.querySelector("[role='toolbar']");
		expect(row?.getAttribute("data-window-drag")).not.toBeNull();
	});

	it("shows status, breadcrumb and title buttons that open from their depth", () => {
		const open = vi
			.spyOn(sessionTabsStore, "open")
			.mockImplementation(() => {});
		let openSession: ((id: SessionId) => void) | undefined;
		function Harness() {
			return SessionTitle({
				sessionId: childId,
				hostSessionId: parentId,
				depth: 2,
				useSessions: selectorHook(sessionsState) as never,
				useWorkspaces: selectorHook(workspacesState) as never,
				useFactorySlot: (() => () => "DOT") as never,
				renderSlot: ((
					name: string,
					owner: { openSession: (id: SessionId) => void },
				) => {
					openSession = owner.openSession;
					return name === "sessionTabs.title.prefix" ? "UP" : "LINKS";
				}) as never,
			} as never);
		}
		act(() => {
			root.render(createElement(Harness));
		});
		// the window row carries the origin badge, so the crumb drops the prefix
		expect(container.textContent).toBe("DOTRepoParentUPChildchildLINKS");
		expect(
			container.querySelectorAll(".dsh-tabs-crumb-sep[aria-hidden='true']"),
		).toHaveLength(2);
		openSession?.(parentId);
		expect(open).toHaveBeenCalledWith(
			parentId,
			{ kind: "session", target: parentId },
			{ from: 2 },
		);
		open.mockRestore();
	});

	it("keeps the subagent prefix on the toolbar title, which has no badge", () => {
		function Harness() {
			return SessionTitle({
				sessionId: childId,
				hostSessionId: parentId,
				depth: 0,
				useSessions: selectorHook(sessionsState) as never,
				useWorkspaces: selectorHook(workspacesState) as never,
				useFactorySlot: (() => () => "DOT") as never,
				renderSlot: ((name: string) =>
					name === "sessionTabs.title.prefix" ? "UP" : "LINKS") as never,
			} as never);
		}
		act(() => {
			root.render(createElement(Harness));
		});
		// the toolbar adds the short session id inside the title's line, before the suffix slot
		expect(container.textContent).toBe(
			"DOTRepoParentUPSubagent: ChildchildLINKS",
		);
	});

	it("opens the native view from its own button", () => {
		sessionTabsStore.clear();
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() => sessions,
			() => "session-tabs",
		);
		sessionTabsStore.select(parentId);
		act(() => {
			root.render(createElement(SessionNativeViewAction));
		});
		const button = Array.from(container.querySelectorAll("button")).find(
			(item) =>
				item.getAttribute("aria-label") ===
				"Open this session in the native view",
		);
		act(() => {
			button?.click();
		});
		expect(sessionTabsStore.getSnapshot().native).toBe(true);
	});
});

describe("SessionTabsView", () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;

	beforeEach(() => {
		Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		renderSlot.mockClear();
		sessionTabsStore.clear();
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() => sessions,
			() => "session-tabs",
		);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		sessionTabsStore.clear();
	});

	const renderView = () => {
		function Harness() {
			return SessionTabsView({
				SessionProvider,
				renderSlot: renderSlot as never,
				renderFactorySlot: () => null,
				useSessions: selectorHook(sessionsState) as never,
				useSessionStatus: selectorHook(new Map()) as never,
				useWorkspaces: selectorHook(workspacesState) as never,
			} as never);
		}
		act(() => {
			root.render(createElement(Harness));
		});
	};

	it("renders nothing while no session is shown", () => {
		renderView();
		expect(container.innerHTML).toBe("");
	});

	it("renders the toolbar and exactly one pane", () => {
		sessionTabsStore.select(childId);
		renderView();
		expect(container.querySelector("[role='toolbar']")).not.toBeNull();
		expect(container.querySelectorAll("[data-session-pane]")).toHaveLength(1);
		expect(container.textContent).toContain("PANE");
	});

	it("keeps the toolbar and workspace inside one frame", () => {
		sessionTabsStore.select(childId);
		renderView();
		const frame = container.querySelector(".dsh-tabs-frame");
		expect(frame?.parentElement?.classList.contains("dsh-tabs-root")).toBe(
			true,
		);
		expect(frame?.querySelector("[role='toolbar']")).not.toBeNull();
		expect(frame?.querySelector(".dsh-tabs-workspace")).not.toBeNull();
		expect(container.querySelectorAll(".dsh-tabs-frame")).toHaveLength(1);
	});

	it("renders nothing in the native view", () => {
		sessionTabsStore.select(childId);
		sessionTabsStore.openNative();
		renderView();
		expect(container.innerHTML).toBe("");
	});
});
