// @vitest-environment happy-dom
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	PathLabel: ({ path }: { path: string }) => <span>{path}</span>,
	Tag: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
	Tooltip: ({ children }: { children?: ReactNode }) => children,
	useClipboardCopy: (text: string) => ({ copied: false, onCopy: () => text }),
}));

vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

import { sessionPanelStore } from "../src/client/panel-store.ts";
import { SessionTabsView } from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

const HOST = "session-1" as SessionId;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	sessionTabsStore.clear();
	sessionPanelStore.clear();
	// happy-dom has no layout: give the workspace a width that docks the panel.
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
	vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1200);
	showSessionForTest(HOST);
	sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	sessionTabsStore.clear();
	sessionPanelStore.clear();
});

function renderView(): void {
	const renderSlot = ((name: string): ReactNode => {
		switch (name) {
			case "sessionTabs.pane":
				return <div data-test-pane="">Pane</div>;
			case "sessionTabs.toolbar.actions":
				return <div data-test-actions="">Actions</div>;
			case "sessionTabs.panel.section":
				return <div data-test-section="">Card body</div>;
			default:
				return null;
		}
	}) as never;
	const renderFactorySlot = (() => null) as never;
	act(() => {
		root.render(
			<SessionTabsView
				{...({
					renderSlot,
					renderFactorySlot,
					useSessions: ((
						selector: (s: { byId: Record<string, never> }) => unknown,
					) => selector({ byId: {} })) as never,
					SessionProvider: ({ children }: { children?: ReactNode }) => (
						<>{children}</>
					),
				} as unknown as Parameters<typeof SessionTabsView>[0])}
			/>,
		);
	});
}

const panel = (): Element | null =>
	container.querySelector(".dsh-tabs-workspace > .dsh-tabs-panel");

describe("SessionTabsView side panel", () => {
	it("draws the panel beside the pane and keeps it out of a window", () => {
		renderView();
		expect(container.querySelector(".dsh-tabs-workspace")).not.toBeNull();
		expect(panel()).not.toBeNull();
		expect(container.querySelector("[data-test-section]")).not.toBeNull();
		// The pane slot stays inside the pane column, the card beside it.
		const pane = container.querySelector(".dsh-tabs-pane");
		expect(pane?.querySelector("[data-test-pane]")).not.toBeNull();
		expect(pane?.querySelector(".dsh-tabs-panel")).toBeNull();

		act(() => {
			sessionTabsStore.open(HOST, {
				kind: "file",
				address: "dsh-resource://file/session-1/docs/PLAN.md",
				ownerSessionId: HOST,
				path: "docs/PLAN.md",
			});
		});
		expect(panel()).toBeNull();
		expect(container.querySelector("[data-test-pane]")).not.toBeNull();

		act(() => sessionTabsStore.closeOverlay(HOST));
		expect(panel()).not.toBeNull();
	});

	it("draws no card while the panel is closed", () => {
		sessionPanelStore.setOpen(false);
		renderView();
		expect(panel()).toBeNull();
		expect(container.querySelector(".dsh-tabs-workspace")).not.toBeNull();
	});
});
