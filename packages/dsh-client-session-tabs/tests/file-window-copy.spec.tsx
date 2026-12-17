// @vitest-environment happy-dom
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	SessionPaneContent,
	TabOverlayHostContext,
} from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

const clipboard = vi.hoisted(() => ({
	/** Text each control was built with, in click order. */
	copied: [] as string[],
	/** Reported success state; set before rendering to cover the feedback label. */
	copiedState: false,
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "button",
	CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
	IconCheckOutlineRegular: () => null,
	IconChevronLeftOutlineRegular: () => null,
	IconCloseOutlineRegular: () => null,
	IconCopyOutlineRegular: () => null,
	isBehindModal: () => false,
	languageForPath: () => undefined,
	MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
		children,
	MarkdownText: () => null,
	PathLabel: ({ path }: { path: string }) => <span data-path>{path}</span>,
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	Tag: ({ tone, children }: { tone: string; children?: ReactNode }) => (
		<span data-tone={tone}>{children}</span>
	),
	Tooltip: ({ children }: { children?: ReactNode }) => children,
	useClipboardCopy: (text: string) => ({
		copied: clipboard.copiedState,
		onCopy: () => {
			clipboard.copied.push(text);
		},
	}),
	writeClipboard: () => Promise.resolve(true),
}));
vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

const HOST = "session-1" as SessionId;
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
	clipboard.copied = [];
	clipboard.copiedState = false;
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

function openFile(path: string, fullPath?: string): void {
	act(() => {
		sessionTabsStore.open(
			HOST,
			{
				kind: "file",
				address: `dsh-resource://file/session/session-1/${path}`,
				ownerSessionId: HOST,
				path,
				...(fullPath === undefined ? {} : { fullPath }),
			},
			{ stack: true },
		);
	});
}

function renderPane(): void {
	const props = {
		sessionId: HOST,
		useSession: (select: (s: unknown) => unknown) =>
			select({ pendingSubmissions: [], blank: false, openState: "open" }),
		useInput: (select: (s: unknown) => unknown) => select({ phase: "plain" }),
		useConversation: (select: (s: unknown) => unknown) =>
			select({ activeTargets: new Set() }),
		useSessions: (select: (s: unknown) => unknown) => select({ byId: {} }),
		renderSlot: () => null,
		renderFactorySlot: () => <div data-composer-input tabIndex={-1} />,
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

const titleRows = () => [
	...container.querySelectorAll<HTMLElement>(".dsh-tabs-overlay-tab"),
];

const pathCopies = () => [
	...container.querySelectorAll<HTMLButtonElement>("[data-file-path-copy]"),
];

const contentsCopies = () => [
	...container.querySelectorAll<HTMLButtonElement>(
		'[aria-label="Copy contents"]',
	),
];

describe("file window copy controls", () => {
	it("offers a path copy leading every stacked window's path", () => {
		openFile("doc.md", "/abs/doc.md");
		openFile("src/app.ts", "/abs/src/app.ts");
		renderPane();

		expect(titleRows()).toHaveLength(2);
		for (const row of titleRows()) {
			const pathCopy = row.querySelector("[data-file-path-copy]");
			const path = row.querySelector("[data-path]");
			expect(pathCopy).not.toBeNull();
			expect(path).not.toBeNull();
			if (pathCopy === null || path === null) {
				throw new Error("the file title row is missing its path controls");
			}
			expect(pathCopy.getAttribute("aria-label")).toBe("Copy path");
			// leading: the button sits before the path it copies
			expect(
				pathCopy.compareDocumentPosition(path) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		}
		expect(pathCopies()).toHaveLength(2);
	});

	it("marks the file badge as the blue classification chip", () => {
		openFile("doc.md", "/abs/doc.md");
		renderPane();

		const badge = titleRows()[0].querySelector("[data-tone]");
		expect(badge?.getAttribute("data-tone")).toBe("info");
		expect(badge?.textContent).toBe("File");
	});

	it("keeps the contents copy on the front window only", () => {
		openFile("doc.md", "/abs/doc.md");
		openFile("src/app.ts", "/abs/src/app.ts");
		renderPane();

		expect(contentsCopies()).toHaveLength(1);
		expect(titleRows()[0].querySelector('[aria-label="Copy contents"]')).toBe(
			null,
		);
		expect(
			titleRows()[1].querySelector('[aria-label="Copy contents"]'),
		).not.toBe(null);
	});

	it("copies the path each row shows, covered rows included", () => {
		openFile("doc.md", "/abs/doc.md");
		openFile("src/app.ts", "/abs/src/app.ts");
		renderPane();

		const [covered, front] = pathCopies();
		act(() => covered.click());
		act(() => front.click());

		expect(clipboard.copied).toEqual(["/abs/doc.md", "/abs/src/app.ts"]);
	});

	it("copies the bare path while the full path is unresolved", () => {
		openFile("src/app.ts");
		renderPane();

		act(() => pathCopies()[0].click());

		expect(clipboard.copied).toEqual(["src/app.ts"]);
	});

	it("offers the path for an image and no contents copy", () => {
		openFile("diagram.png", "/abs/diagram.png");
		renderPane();

		expect(pathCopies()).toHaveLength(1);
		expect(contentsCopies()).toHaveLength(0);
	});

	it("shows copied feedback on the path control", () => {
		clipboard.copiedState = true;
		openFile("doc.md", "/abs/doc.md");
		renderPane();

		const pathCopy = pathCopies()[0];
		expect(pathCopy.getAttribute("data-copied")).toBe("true");
		expect(pathCopy.getAttribute("aria-label")).toBe("Copied path");
	});

	it("has no copy control on a session window", () => {
		act(() => {
			sessionTabsStore.open(
				HOST,
				{
					kind: "session",
					target: "child-session" as SessionId,
					title: "Child",
				},
				{ stack: true },
			);
		});
		renderPane();

		expect(pathCopies()).toHaveLength(0);
		expect(contentsCopies()).toHaveLength(0);
	});
});
