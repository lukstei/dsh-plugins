// @vitest-environment happy-dom
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	SessionPaneContent,
	SessionTabsView,
	TabOverlayContent,
} from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

const modal = vi.hoisted(() => ({ open: false }));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "button",
	CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
	IconCheckOutlineRegular: () => null,
	IconChevronLeftOutlineRegular: () => null,
	IconCloseOutlineRegular: () => null,
	IconCopyOutlineRegular: () => null,
	isBehindModal: () => modal.open,
	languageForPath: () => undefined,
	MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
		children,
	MarkdownText: () => null,
	PathLabel: ({ path }: { path: string }) => <span>{path}</span>,
	observeComposition: () => ({
		guards: (event: KeyboardEvent) => event.isComposing,
		dispose: () => {},
	}),
	Tag: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
	Tooltip: ({ children }: { children?: ReactNode }) => children,
	useClipboardCopy: () => ({ copied: false, onCopy: () => {} }),
	writeClipboard: () => Promise.resolve(true),
}));
vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

const HOST = "session-1" as SessionId;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	modal.open = false;
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	sessionTabsStore.clear();
	showSessionForTest(HOST);
});
afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

const openFile = (path: string) =>
	act(() => {
		sessionTabsStore.open(
			HOST,
			{
				kind: "file",
				address: `dsh-resource://file/session/session-1/${path}`,
				ownerSessionId: HOST,
				path,
			},
			{ stack: true },
		);
	});

function renderPane() {
	const composer = <div data-composer-input tabIndex={-1} />;
	const paneProps = {
		sessionId: HOST,
		useSession: (select: (s: unknown) => unknown) =>
			select({ pendingSubmissions: [], blank: false, openState: "open" }),
		useInput: (select: (s: unknown) => unknown) => select({ phase: "plain" }),
		useConversation: (select: (s: unknown) => unknown) =>
			select({ activeTargets: new Set() }),
		useSessions: (select: (s: unknown) => unknown) => select({ byId: {} }),
		renderFactorySlot: () => composer,
		openWorkspace: async () => {},
	};
	const renderFactorySlot = (name: string) =>
		name === "conversation.content" ? composer : null;
	act(() =>
		root.render(
			<SessionTabsView
				{...({
					renderSlot: (name: string) =>
						name === "sessionTabs.pane" ? (
							<SessionPaneContent
								{...(paneProps as unknown as ComponentProps<
									typeof SessionPaneContent
								>)}
							/>
						) : null,
					renderFactorySlot,
					useSessions: (
						select: (s: { byId: Record<string, never> }) => unknown,
					) => select({ byId: {} }),
					SessionProvider: ({ children }: { children?: ReactNode }) => children,
				} as unknown as ComponentProps<typeof SessionTabsView>)}
			/>,
		),
	);
}

const pressEscape = (init: KeyboardEventInit = {}) => {
	const event = new KeyboardEvent("keydown", {
		key: "Escape",
		bubbles: true,
		cancelable: true,
		...init,
	});
	act(() => {
		document.body.dispatchEvent(event);
	});
	return event;
};
const windowCount = () =>
	sessionTabsStore.getSnapshot().overlayStacks.get(HOST)?.length ?? 0;

describe("pane windows and the keyboard", () => {
	beforeEach(() => {
		openFile("a.ts");
		openFile("b.md");
		renderPane();
	});

	it("consumes the Escape that closes a window", () => {
		expect(pressEscape().defaultPrevented).toBe(true);
		expect(windowCount()).toBe(1);
	});

	it("ignores IME composition, key repeat and a window behind a dialog", () => {
		pressEscape({ isComposing: true });
		pressEscape({ repeat: true });
		modal.open = true;
		expect(pressEscape().defaultPrevented).toBe(false);
		expect(windowCount()).toBe(2);
	});

	it("moves focus to the next close button, then to the composer", () => {
		const closers = () => [
			...container.querySelectorAll<HTMLButtonElement>(
				'.dsh-tabs-overlay-close[aria-label^="Close "]',
			),
		];
		closers()[1].focus();
		act(() => closers()[1].click());
		expect(document.activeElement).toBe(closers()[0]);
		act(() => closers()[0].click());
		expect(document.activeElement?.hasAttribute("data-composer-input")).toBe(
			true,
		);
	});

	it("does not announce a pressed state on the Source/Rendered toggle", () => {
		const toggle = container.querySelector(".dsh-tabs-overlay-mode");
		expect(toggle?.hasAttribute("aria-pressed")).toBe(false);
	});
});

it("keeps Load more and shows the error when a later page fails", async () => {
	openFile("big.txt");
	const readFile = vi.fn(
		async (_id: unknown, _path: unknown, offset: number) =>
			offset === 1
				? {
						ok: true,
						value: { text: "line-1", lines: 1, offset: 1, eof: false },
					}
				: { ok: false, error: { message: "disconnected" } },
	);
	const props = {
		sessionId: HOST,
		hostSessionId: HOST,
		useSession: () => undefined,
		useConversation: () => undefined,
		useSessions: (select: (s: unknown) => unknown) => select({ byId: {} }),
		renderFactorySlot: () => null,
		readFile,
		readBytes: vi.fn(),
		openInSidebar: vi.fn(),
	};
	await act(async () =>
		root.render(
			<TabOverlayContent
				{...(props as unknown as ComponentProps<typeof TabOverlayContent>)}
			/>,
		),
	);
	const loadMore = () =>
		[...container.querySelectorAll("button")].find(
			(button) => button.textContent === "Load more",
		);
	await act(async () => loadMore()?.click());
	expect(container.textContent).toContain("disconnected");
	expect(loadMore()).toBeDefined();
	const overlay = sessionTabsStore.getOverlay(HOST);
	expect(overlay?.kind === "file" && overlay.contents).toBeFalsy();
});
