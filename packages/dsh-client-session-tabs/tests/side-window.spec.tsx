// @vitest-environment happy-dom
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ComponentProps, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: ({ children, icon, ...props }: Record<string, unknown>) => (
		<button type="button" {...(props as Record<string, unknown>)}>
			{icon as ReactNode}
			{children as ReactNode}
		</button>
	),
	CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
	IconCheckOutlineRegular: () => null,
	IconChevronDownOutlineRegular: () => null,
	IconChevronLeftOutlineRegular: () => null,
	IconCloseOutlineRegular: () => null,
	IconCopyOutlineRegular: () => null,
	IconFullscreenOutlineRegular: () => null,
	isBehindModal: () => false,
	languageForPath: () => undefined,
	MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
		children,
	MarkdownText: () => null,
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	PathLabel: ({ path }: { path: string }) => <span data-path>{path}</span>,
	Tag: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
	Tooltip: ({ children }: { children?: ReactNode }) => children,
	useClipboardCopy: () => ({ copied: false, onCopy: () => {} }),
}));
vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

import { sessionPanelStore } from "../src/client/panel-store.ts";
import {
	SessionPaneContent,
	SessionTabsView,
	TabOverlayContent,
} from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

const HOST = "host" as SessionId;
const CHILD = "child" as SessionId;
const FRAME_WIDTH = 1385;

const sessionsState: { byId: Record<string, SessionSummary> } = { byId: {} };
const useSessions = ((selector: (s: typeof sessionsState) => unknown) =>
	selector(sessionsState)) as never;

let rootWidth = 2085;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const observerCallbacks = new Set<() => void>();
const factoryCalls: Array<{
	name: string;
	props: unknown;
	options: unknown;
}> = [];

const conversations = () =>
	factoryCalls.filter((call) => call.name === "conversation.content");

class FakeResizeObserver {
	constructor(private readonly callback: () => void) {
		observerCallbacks.add(callback);
	}
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {
		observerCallbacks.delete(this.callback);
	}
}

const observe = () => {
	for (const callback of [...observerCallbacks]) callback();
};

const resize = (width: number) => {
	rootWidth = width;
	act(() => observe());
};

type RenderFactorySlot = ComponentProps<
	typeof SessionTabsView
>["renderFactorySlot"];
type RenderSlot = ComponentProps<typeof SessionTabsView>["renderSlot"];

function createFactoryRenderer(
	slotBody?: (name: string, props: unknown) => ReactNode,
): RenderFactorySlot {
	return ((
		name: string,
		props: { depth?: number; variant?: string },
		options?: unknown,
	): ReactNode => {
		factoryCalls.push({ name, props, options });
		if (name === "sessionTabs.title") {
			return <span data-window-title={props.depth}>Window title</span>;
		}
		if (name === "conversation.content") {
			return (
				<div data-slot-factory="conversation.content">
					<div
						data-conversation-content={props.variant}
						data-options={options !== undefined ? "yes" : "no"}
						data-composer-input=""
						tabIndex={-1}
					/>
				</div>
			);
		}
		return slotBody?.(name, props) ?? null;
	}) as RenderFactorySlot;
}

function createSlotRenderer(
	renderFactorySlot: RenderFactorySlot,
	overlay?: (owner?: { hostSessionId?: SessionId }) => ReactNode,
): RenderSlot {
	const renderSlot = ((
		name: string,
		owner?: { hostSessionId?: SessionId },
	): ReactNode => {
		switch (name) {
			case "sessionTabs.pane":
				return (
					<SessionPaneContent
						{...({
							sessionId: HOST,
							useSession: (selector: (s: unknown) => unknown) =>
								selector({
									pendingSubmissions: [],
									blank: false,
									openState: "open",
								}),
							useInput: (selector: (s: unknown) => unknown) =>
								selector({ phase: "plain" }),
							useConversation: (selector: (s: unknown) => unknown) =>
								selector({ activeTargets: new Set() }),
							useSessions,
							renderSlot,
							renderFactorySlot,
							openWorkspace: async () => {},
						} as unknown as ComponentProps<typeof SessionPaneContent>)}
					/>
				);
			case "sessionTabs.overlay":
				return (
					overlay?.(owner) ?? (
						<div data-overlay-body={owner?.hostSessionId}>Overlay body</div>
					)
				);
			case "sessionTabs.panel.section":
				return <div data-test-section>Panel card</div>;
			default:
				return null;
		}
	}) as RenderSlot;
	return renderSlot;
}

function mountView(
	renderSlot: RenderSlot,
	renderFactorySlot: RenderFactorySlot,
	prePaint = false,
): void {
	const element = (
		<SessionTabsView
			{...({
				renderSlot,
				renderFactorySlot,
				useSessions,
				SessionProvider: ({ children }: { children?: ReactNode }) => (
					<>{children}</>
				),
			} as unknown as ComponentProps<typeof SessionTabsView>)}
		/>
	);
	if (prePaint) {
		flushSync(() => root.render(element));
		return;
	}
	act(() => {
		root.render(element);
	});
	act(() => observe());
}

function renderView(prePaint = false): void {
	const renderFactorySlot = createFactoryRenderer();
	const renderSlot = createSlotRenderer(renderFactorySlot);
	mountView(renderSlot, renderFactorySlot, prePaint);
}

function renderViewWithOverlay(
	slotBody?: (name: string, props: unknown) => ReactNode,
): void {
	const renderFactorySlot = createFactoryRenderer(slotBody);
	const readFile = async () => ({
		ok: true as const,
		value: { text: "one\ntwo", lines: 2, offset: 1, eof: true },
	});
	const useOverlaySession = (selector: (s: unknown) => unknown) =>
		selector({ pendingSubmissions: [], blank: false, openState: "open" });
	const useOverlayInput = (selector: (s: unknown) => unknown) =>
		selector({ phase: "plain" });
	const useOverlayConversation = (selector: (s: unknown) => unknown) =>
		selector({ activeTargets: new Set() });
	const overlay = (owner?: { hostSessionId?: SessionId }): ReactNode => {
		const hostSessionId = owner?.hostSessionId ?? HOST;
		return (
			<div data-slot="sessionTabs.overlay" style={{ display: "contents" }}>
				<TabOverlayContent
					{...({
						sessionId: hostSessionId,
						hostSessionId,
						useSession: useOverlaySession,
						useInput: useOverlayInput,
						useConversation: useOverlayConversation,
						useSessions,
						renderFactorySlot,
						readFile,
						readBytes: async () => ({
							ok: true as const,
							value: { data: new Uint8Array() },
						}),
						openInSidebar: () => {},
						openWorkspace: async () => {},
					} as unknown as ComponentProps<typeof TabOverlayContent>)}
				/>
			</div>
		);
	};
	const renderSlot = createSlotRenderer(renderFactorySlot, overlay);
	mountView(renderSlot, renderFactorySlot);
}

const openFile = (path = "a.ts") => {
	sessionTabsStore.open(
		HOST,
		{
			kind: "file",
			address: `dsh-resource://file/session/${HOST}/${path}`,
			ownerSessionId: HOST,
			path,
		},
		{ stack: true },
	);
};

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	rootWidth = 2085;
	observerCallbacks.clear();
	factoryCalls.length = 0;
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	vi.stubGlobal(
		"ResizeObserver",
		FakeResizeObserver as unknown as typeof ResizeObserver,
	);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
		function (this: HTMLElement) {
			if (this.classList.contains("dsh-tabs-root")) return rootWidth;
			if (this.classList.contains("dsh-tabs-frame")) {
				return Math.min(rootWidth, FRAME_WIDTH);
			}
			return 1200;
		},
	);
	vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
		function (this: HTMLElement) {
			if (this.classList.contains("dsh-tabs-frame")) {
				return Math.min(rootWidth, FRAME_WIDTH);
			}
			return 0;
		},
	);
	sessionsState.byId = {
		[HOST]: {
			id: HOST,
			displayTitle: "Host",
			origin: "user",
		} as unknown as SessionSummary,
		[CHILD]: {
			id: CHILD,
			displayTitle: "Child",
			origin: "subagent",
			parentId: HOST,
		} as unknown as SessionSummary,
	};
	sessionTabsStore.clear();
	sessionPanelStore.clear();
	showSessionForTest(HOST);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	sessionTabsStore.clear();
	sessionPanelStore.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("session-tabs side window placement", () => {
	it("moves an open window right of the border at 700px free space and back", () => {
		rootWidth = 2084;
		openFile();
		renderView();

		const rootEl = container.querySelector(".dsh-tabs-root");
		expect(rootEl?.getAttribute("data-overlay-placement")).toBe("stacked");
		expect(container.querySelector(".dsh-tabs-side-window")).toBeNull();
		const stackedPane = container.querySelector(".dsh-tabs-pane-wrapper");
		expect(stackedPane?.className).toContain("has-overlay");
		expect(stackedPane?.getAttribute("data-overlay-kind")).toBe("file");
		expect(
			container.querySelectorAll(
				".dsh-tabs-pane-wrapper .dsh-tabs-overlay-tab",
			),
		).toHaveLength(1);

		resize(2085);

		expect(rootEl?.getAttribute("data-overlay-placement")).toBe("side");
		expect(conversations().at(-1)?.options).toBeDefined();
		const side = container.querySelector(".dsh-tabs-side-window");
		expect(side).not.toBeNull();
		expect(
			side?.previousElementSibling?.classList.contains("dsh-tabs-frame"),
		).toBe(true);
		expect(side?.querySelectorAll(".dsh-tabs-overlay-tab")).toHaveLength(1);
		expect(side?.querySelector("[data-overlay-body='host']")).not.toBeNull();
		const sidePane = container.querySelector(".dsh-tabs-pane-wrapper");
		expect(sidePane?.className).not.toContain("has-overlay");
		expect(sidePane?.getAttribute("data-overlay-kind")).toBeNull();
		expect(
			container.querySelectorAll(
				".dsh-tabs-pane-wrapper .dsh-tabs-overlay-tab",
			),
		).toHaveLength(0);
		expect(
			container.querySelector(
				".dsh-tabs-pane-wrapper [data-conversation-content]",
			),
		).not.toBeNull();
		expect(sessionTabsStore.getOverlay(HOST)?.kind).toBe("file");

		resize(2084);

		expect(rootEl?.getAttribute("data-overlay-placement")).toBe("stacked");
		expect(container.querySelector(".dsh-tabs-side-window")).toBeNull();
		expect(
			container.querySelectorAll(
				".dsh-tabs-pane-wrapper .dsh-tabs-overlay-tab",
			),
		).toHaveLength(1);
		expect(sessionTabsStore.getOverlay(HOST)?.kind).toBe("file");
	});

	it("keeps the side panel visible beside a side window and hidden in stacked placement", () => {
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		sessionPanelStore.setOpen(true);
		rootWidth = 2084;
		openFile();
		renderView();
		expect(
			container.querySelector(".dsh-tabs-workspace > .dsh-tabs-panel"),
		).toBeNull();

		resize(2085);

		expect(
			container.querySelector(".dsh-tabs-workspace > .dsh-tabs-panel"),
		).not.toBeNull();
		expect(container.querySelector("[data-test-section]")).not.toBeNull();

		resize(2084);

		expect(
			container.querySelector(".dsh-tabs-workspace > .dsh-tabs-panel"),
		).toBeNull();
	});

	it("puts the warning tone on the side session window only, not the host pane", () => {
		sessionTabsStore.open(
			HOST,
			{
				kind: "session",
				target: CHILD,
				title: "Child",
			},
			{ stack: true },
		);
		renderView();

		const side = container.querySelector(".dsh-tabs-side-window");
		expect(side?.className).toContain("is-warn");
		expect(side?.getAttribute("data-overlay-kind")).toBe("subagent");
		const paneWrapper = container.querySelector(".dsh-tabs-pane-wrapper");
		expect(paneWrapper?.className).not.toContain("is-warn");
		expect(paneWrapper?.className).not.toContain("has-overlay");
		expect(paneWrapper?.getAttribute("data-overlay-kind")).toBeNull();
	});

	it("keeps the host pane warning when the host is a subagent and the side window is a file", () => {
		sessionsState.byId[HOST] = {
			...sessionsState.byId[HOST],
			origin: "subagent",
		} as unknown as SessionSummary;
		openFile();
		renderView();

		const side = container.querySelector(".dsh-tabs-side-window");
		expect(side?.className).not.toContain("is-warn");
		expect(side?.getAttribute("data-overlay-kind")).toBe("file");
		const paneWrapper = container.querySelector(".dsh-tabs-pane-wrapper");
		expect(paneWrapper?.className).toContain("is-warn");
		expect(paneWrapper?.className).not.toContain("has-overlay");
	});

	it("keeps the draft-preserving conversation view for file windows and a fresh host view for session windows", () => {
		openFile();
		renderView();
		expect(conversations().at(-1)?.options).toBeDefined();

		act(() => sessionTabsStore.closeOverlay(HOST));
		factoryCalls.length = 0;
		act(() => {
			sessionTabsStore.open(
				HOST,
				{
					kind: "session",
					target: CHILD,
					title: "Child",
				},
				{ stack: true },
			);
		});

		const calls = conversations();
		expect(calls).toHaveLength(1);
		expect(calls[0].options).toBeUndefined();
	});

	it("closes the top side window on Escape and refocuses the host composer", () => {
		openFile("a.ts");
		openFile("b.ts");
		renderView();
		const side = container.querySelector(".dsh-tabs-side-window");
		expect(side?.querySelectorAll(".dsh-tabs-overlay-close")).toHaveLength(2);

		act(() => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});

		expect(side?.querySelectorAll(".dsh-tabs-overlay-tab")).toHaveLength(1);
		const remaining = sessionTabsStore.getOverlay(HOST);
		expect(
			remaining?.kind === "file" ? remaining.address : undefined,
		).toContain("a.ts");
		expect(
			document.activeElement?.classList.contains("dsh-tabs-overlay-close"),
		).toBe(true);

		act(() => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});

		expect(sessionTabsStore.getOverlay(HOST)).toBeUndefined();
		expect(document.activeElement?.hasAttribute("data-composer-input")).toBe(
			true,
		);
	});

	it("places an already-open window beside the frame before the first paint", () => {
		rootWidth = 2085;
		openFile();
		renderView(true);

		expect(container.querySelector(".dsh-tabs-side-window")).not.toBeNull();
		expect(
			container
				.querySelector(".dsh-tabs-root")
				?.getAttribute("data-overlay-placement"),
		).toBe("side");
	});

	it("renders a side session window through the production overlay slot anchor", () => {
		rootWidth = 2085;
		sessionTabsStore.open(
			HOST,
			{
				kind: "session",
				target: CHILD,
				title: "Child",
			},
			{ stack: true },
		);
		renderViewWithOverlay();

		const side = container.querySelector(".dsh-tabs-side-window");
		expect(
			side?.querySelector(
				'.dsh-tabs-side-window-body > [data-slot="sessionTabs.overlay"] > [data-slot-factory="conversation.content"] > [data-conversation-content]',
			),
		).not.toBeNull();
		expect(
			side?.querySelector(
				'.dsh-tabs-side-window-body > [data-slot-factory="conversation.content"]',
			),
		).toBeNull();
	});

	it("renders a plugin slot window body in the side column at 2085px", () => {
		rootWidth = 2085;
		sessionTabsStore.open(
			HOST,
			{
				kind: "slot",
				slotName: "sessionTabs.test",
				title: "Review",
				props: {},
			} as never,
			{ stack: true },
		);
		renderViewWithOverlay((name, props) =>
			name === "sessionTabs.test" ? (
				<div data-slot-factory="sessionTabs.test">
					<div data-slot-body="sessionTabs.test">{JSON.stringify(props)}</div>
				</div>
			) : null,
		);

		const side = container.querySelector(".dsh-tabs-side-window");
		expect(
			side?.querySelector(
				'[data-slot="sessionTabs.overlay"] [data-slot-body="sessionTabs.test"]',
			),
		).not.toBeNull();
		expect(
			container.querySelector(
				'.dsh-tabs-pane-wrapper [data-slot-body="sessionTabs.test"]',
			),
		).toBeNull();
	});

	it("keeps a multi-window stack and its order across the threshold", () => {
		rootWidth = 2084;
		openFile("a.ts");
		openFile("b.ts");
		renderView();

		const paths = (root: ParentNode | null | undefined) =>
			[
				...(root?.querySelectorAll(".dsh-tabs-overlay-tab [data-path]") ?? []),
			].map((element) => element.textContent);
		expect(paths(container.querySelector(".dsh-tabs-pane-wrapper"))).toEqual([
			"a.ts",
			"b.ts",
		]);

		resize(2085);
		expect(paths(container.querySelector(".dsh-tabs-side-window"))).toEqual([
			"a.ts",
			"b.ts",
		]);

		resize(2084);
		expect(paths(container.querySelector(".dsh-tabs-pane-wrapper"))).toEqual([
			"a.ts",
			"b.ts",
		]);
	});

	it("keeps file scroll, loaded contents and the host conversation across the threshold", async () => {
		rootWidth = 2085;
		openFile("a.ts");
		renderViewWithOverlay();
		await act(async () => {
			await Promise.resolve();
		});

		const sideFile = container.querySelector<HTMLElement>(
			".dsh-tabs-side-window .dsh-tabs-file",
		);
		if (sideFile === null) throw new Error("side file did not render");
		expect(sessionTabsStore.getOverlay(HOST)).toMatchObject({
			kind: "file",
			contents: "one\ntwo",
		});

		await act(async () => {
			sideFile.scrollTop = 120;
			sideFile.dispatchEvent(new Event("scroll", { bubbles: true }));
		});
		expect(sessionTabsStore.getOverlay(HOST)).toMatchObject({
			kind: "file",
			scrollTop: 120,
			contents: "one\ntwo",
		});
		const hostConversation = container.querySelector(
			".dsh-tabs-pane-wrapper [data-conversation-content]",
		);
		expect(hostConversation).not.toBeNull();

		resize(2084);
		expect(container.querySelector(".dsh-tabs-side-window")).toBeNull();
		expect(sessionTabsStore.getOverlay(HOST)).toMatchObject({
			kind: "file",
			scrollTop: 120,
			contents: "one\ntwo",
		});
		expect(
			container.querySelector(
				".dsh-tabs-pane-wrapper [data-conversation-content]",
			),
		).toBe(hostConversation);

		resize(2085);
		await act(async () => {
			await Promise.resolve();
		});
		const reopened = container.querySelector<HTMLElement>(
			".dsh-tabs-side-window .dsh-tabs-file",
		);
		expect(reopened?.scrollTop).toBe(120);
		expect(sessionTabsStore.getOverlay(HOST)).toMatchObject({
			kind: "file",
			scrollTop: 120,
			contents: "one\ntwo",
		});
	});

	it("does not re-render when a resize keeps the same threshold result", () => {
		rootWidth = 2085;
		openFile();
		renderView();
		const calls = factoryCalls.length;

		resize(2086);
		expect(factoryCalls.length).toBe(calls);

		resize(2084);
		expect(factoryCalls.length).toBeGreaterThan(calls);
	});
});
