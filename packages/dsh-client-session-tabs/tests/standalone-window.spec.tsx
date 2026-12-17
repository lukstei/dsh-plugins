// @vitest-environment happy-dom
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	SessionPaneContent,
	TabOverlayHostContext,
} from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "button",
	CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
	IconCheckOutlineRegular: () => null,
	IconChevronLeftOutlineRegular: () => null,
	IconCloseOutlineRegular: () => null,
	IconCopyOutlineRegular: () => null,
	IconRightUpOutlineRegular: () => null,
	IconFullscreenOutlineRegular: () => null,
	languageForPath: () => undefined,
	MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
		children,
	MarkdownText: () => null,
	PathLabel: () => null,
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	Tag: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
	Tooltip: ({ children }: { children?: ReactNode }) => children,
	useClipboardCopy: () => ({ copied: false, onCopy: () => {} }),
}));
vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

const HOST = "host" as SessionId;
const REGULAR = "regular" as SessionId;
const SUBAGENT = "subagent" as SessionId;

const summaries = {
	[HOST]: { id: HOST, displayTitle: "Host", origin: "user" },
	[REGULAR]: { id: REGULAR, displayTitle: "Regular", origin: "user" },
	[SUBAGENT]: { id: SUBAGENT, displayTitle: "Child", origin: "subagent" },
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const SessionProvider = ({ children }: { children?: ReactNode }) => children;
const hostValue = {
	sessionId: HOST,
	placement: "stacked" as const,
	SessionProvider,
	renderOverlay: () => null,
	setRefocusOnClose: () => {},
};

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	sessionTabsStore.clear();
	const sessions = {
		retain: () => ({ release: () => {} }),
		list: {
			getSnapshot: () => ({
				phase: "ready",
				ids: [HOST],
				byId: summaries,
			}),
		},
	} as unknown as ISessions;
	sessionTabsStore.setCallbacks(
		() => {},
		() => {},
		() => sessions,
		() => "session-tabs",
	);
	sessionTabsStore.select(HOST);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	sessionTabsStore.clear();
});

function renderPane(): void {
	const props = {
		sessionId: HOST,
		useSession: (select: (s: unknown) => unknown) =>
			select({ pendingSubmissions: [], blank: false, openState: "open" }),
		useInput: (select: (s: unknown) => unknown) => select({ phase: "plain" }),
		useConversation: (select: (s: unknown) => unknown) =>
			select({ activeTargets: new Set() }),
		useSessions: (select: (s: unknown) => unknown) =>
			select({ byId: summaries }),
		renderSlot: () => null,
		renderFactorySlot: () => null,
		SessionProvider: ({ children }: { children?: ReactNode }) => children,
		openWorkspace: async () => {},
	};
	act(() =>
		root.render(
			<TabOverlayHostContext.Provider value={hostValue}>
				<SessionPaneContent
					{...(props as unknown as ComponentProps<typeof SessionPaneContent>)}
				/>
			</TabOverlayHostContext.Provider>,
		),
	);
}

describe("session window standalone action", () => {
	it("promotes a regular session window to the root", () => {
		act(() => {
			sessionTabsStore.open(HOST, { kind: "session", target: REGULAR });
		});
		renderPane();
		const button = container.querySelector<HTMLButtonElement>(
			"[data-standalone-session]",
		);
		expect(button?.getAttribute("aria-label")).toBe(
			"Open as standalone session",
		);
		act(() => {
			button?.click();
		});
		expect(sessionTabsStore.getSnapshot().selectedId).toBe(REGULAR);
		expect(sessionTabsStore.getSnapshot().overlayStacks.size).toBe(0);
	});

	it("does not offer it on subagent or file windows", () => {
		act(() => {
			sessionTabsStore.open(HOST, { kind: "session", target: SUBAGENT });
		});
		renderPane();
		expect(container.querySelector("[data-standalone-session]")).toBeNull();
		act(() => {
			sessionTabsStore.closeOverlay(HOST);
			sessionTabsStore.open(HOST, {
				kind: "file",
				address: "dsh-resource://file/session/host/a.ts",
				ownerSessionId: HOST,
				path: "a.ts",
			});
		});
		expect(container.querySelector("[data-standalone-session]")).toBeNull();
	});
});
