// @vitest-environment happy-dom
import type { ReactNode, RefObject } from "react";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "button",
	IconFlatListOutlineRegular: () => <span data-icon="flat-list" />,
	isBehindModal: () => false,
	MenuSurface: "div",
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	Tooltip: ({ children }: { children?: ReactNode }) => children,
}));

import {
	PANEL_STORAGE_KEY,
	sessionPanelStore,
} from "../src/client/panel-store.ts";
import {
	SessionPanelToggle,
	SessionSidePanel,
	type SessionSidePanelProps,
} from "../src/client/SidePanel.tsx";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let workspace: HTMLDivElement;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	sessionPanelStore.clear();
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	workspace = document.createElement("div");
	document.body.appendChild(workspace);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	workspace.remove();
	sessionPanelStore.clear();
});

function setWorkspaceWidth(width: number): void {
	Object.defineProperty(workspace, "clientWidth", {
		configurable: true,
		value: width,
	});
}

function FakeSection({ label }: { label: string }) {
	return (
		<div data-session-panel-row="">
			<span data-row-part="body">
				<span data-row-part="content">{label}</span>
			</span>
		</div>
	);
}

interface RenderCalls {
	owners: unknown[];
	only: (string | undefined)[];
}

function renderPanel({
	width,
	sections = [{ id: "sidecar", label: "Sidecar" }],
}: {
	width: number;
	sections?: readonly { id: string; label: string }[];
}): RenderCalls {
	setWorkspaceWidth(width);
	sessionPanelStore.setSections(sections);
	const calls: RenderCalls = { owners: [], only: [] };
	const renderSlot = ((
		name: string,
		owner: Record<string, unknown>,
		options?: { only?: string },
	): ReactNode => {
		// The title row's trailing content is not a section body: it renders nothing here.
		if (name === "sessionTabs.panel.section.actions") return null;
		calls.owners.push(owner);
		calls.only.push(options?.only);
		return <FakeSection label={`Body of ${options?.only}`} />;
	}) as unknown as SessionSidePanelProps["renderSlot"];
	act(() => {
		root.render(
			<SessionSidePanel
				container={{ current: workspace } as RefObject<HTMLDivElement | null>}
				renderSlot={renderSlot}
			/>,
		);
	});
	// The floating card starts hidden; open it as the toolbar button would.
	act(() => sessionPanelStore.setOpen(true));
	return calls;
}

// The floating card is portaled to the page body, past the pane's overflow clip.
const panel = (): HTMLElement | null =>
	document.querySelector<HTMLElement>(".dsh-tabs-panel");

const outside = (): void => {
	document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
};

describe("SessionSidePanel", () => {
	it("measures the workspace on first mount, when the panel is the ref's own child", () => {
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		function Workspace() {
			const ref = useRef<HTMLDivElement>(null);
			return (
				<div ref={ref}>
					<SessionSidePanel
						container={ref}
						renderSlot={(() => null) as never}
					/>
				</div>
			);
		}
		act(() => root.render(<Workspace />));
		expect(panel()?.getAttribute("data-presentation")).toBe("docked");
		vi.restoreAllMocks();
	});

	it("draws no card before the pane was measured", () => {
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		act(() =>
			root.render(
				<SessionSidePanel
					container={{ current: null }}
					renderSlot={(() => null) as never}
				/>,
			),
		);
		expect(panel()).toBeNull();
	});

	it("hands focus to the toggle when Escape closes the card around it", () => {
		const toggle = document.createElement("button");
		toggle.setAttribute("data-session-panel-toggle", "");
		document.body.appendChild(toggle);
		renderPanel({ width: 600 });
		const inner = document.createElement("button");
		panel()?.appendChild(inner);
		inner.focus();

		act(() => {
			document.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});

		expect(document.activeElement).toBe(toggle);
		toggle.remove();
	});

	it("draws each registered section with its label as the title and the section body", () => {
		const calls = renderPanel({ width: 600 });
		const card = panel();
		expect(card).not.toBeNull();
		expect(card?.getAttribute("aria-label")).toBe("Session panel");
		expect(card?.getAttribute("data-presentation")).toBe("overlay");
		expect(card?.querySelector(".dsh-tabs-panel-title")?.textContent).toBe(
			"Sidecar",
		);
		expect(card?.textContent).toContain("Body of sidecar");
		// The section receives its id and the panel's owner values.
		expect(new Set(calls.only)).toEqual(new Set(["sidecar"]));
		expect(calls.owners.at(-1)).toMatchObject({ presentation: "overlay" });

		// A section in the floating card can dismiss it.
		act(() =>
			(calls.owners.at(-1) as { dismissOverlay: () => void }).dismissOverlay(),
		);
		expect(sessionPanelStore.getSnapshot().open).toBe(false);
	});

	it("docks the card on a wide workspace", () => {
		const calls = renderPanel({ width: 1200 });
		const card = panel();
		expect(card?.getAttribute("data-presentation")).toBe("docked");
		// Docked, the card is a box in the workspace, not a portal.
		expect(host.contains(card)).toBe(true);
		// There is no overlay to dismiss while docked.
		act(() =>
			(calls.owners.at(-1) as { dismissOverlay: () => void }).dismissOverlay(),
		);
		expect(sessionPanelStore.getSnapshot().open).toBe(true);
	});

	it("portals the floating card out of the workspace so it takes no room", () => {
		renderPanel({ width: 600 });
		const card = panel();
		expect(card?.parentElement).toBe(document.body);
		expect(host.contains(card)).toBe(false);
	});

	it("renders nothing while closed or without a registered section", () => {
		renderPanel({ width: 600 });
		act(() => sessionPanelStore.setOpen(false));
		expect(panel()).toBeNull();
		act(() => sessionPanelStore.setOpen(true));
		expect(panel()).not.toBeNull();

		act(() => sessionPanelStore.setSections([]));
		expect(panel()).toBeNull();
	});

	it("closes the floating card on Escape and on an outside press", () => {
		renderPanel({ width: 600 });

		act(() => {
			document.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		expect(sessionPanelStore.getSnapshot().open).toBe(false);
		expect(panel()).toBeNull();

		act(() => sessionPanelStore.setOpen(true));
		outside();
		expect(sessionPanelStore.getSnapshot().open).toBe(false);
	});

	it("closes the floating card when focus leaves it for anywhere else", () => {
		renderPanel({ width: 600 });
		const inside = document.createElement("button");
		panel()?.appendChild(inside);
		act(() => inside.focus());
		expect(sessionPanelStore.getSnapshot().open).toBe(true);

		// The toolbar toggle is the card's own trigger, not a place it loses focus to.
		const toggle = document.createElement("button");
		toggle.setAttribute("data-session-panel-toggle", "");
		document.body.appendChild(toggle);
		act(() => toggle.focus());
		expect(sessionPanelStore.getSnapshot().open).toBe(true);

		const composer = document.createElement("textarea");
		document.body.appendChild(composer);
		act(() => composer.focus());
		expect(sessionPanelStore.getSnapshot().open).toBe(false);
		toggle.remove();
		composer.remove();
	});

	it("keeps the card on a press inside it, its toggle, or a wide docked card", () => {
		renderPanel({ width: 600 });
		act(() => {
			panel()?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(sessionPanelStore.getSnapshot().open).toBe(true);

		// The toolbar toggle is the panel's own show/hide.
		const toggleHost = document.createElement("div");
		toggleHost.setAttribute("data-session-panel-toggle", "");
		document.body.appendChild(toggleHost);
		act(() => {
			toggleHost.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(sessionPanelStore.getSnapshot().open).toBe(true);
		toggleHost.remove();

		// Docked, neither gesture closes it: the composer keeps its Escape.
		act(() => sessionPanelStore.setSections([]));
		renderPanel({ width: 1200 });
		act(() => {
			document.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		outside();
		expect(sessionPanelStore.getSnapshot().open).toBe(true);
	});
});

describe("SessionPanelToggle", () => {
	const toggle = (): HTMLElement | null =>
		host.querySelector("[data-session-panel-toggle]");

	it("shows only while a section is registered and the pane was measured", () => {
		act(() => {
			root.render(<SessionPanelToggle />);
		});
		expect(toggle()).toBeNull();

		act(() =>
			sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]),
		);
		expect(toggle()).toBeNull();

		act(() => sessionPanelStore.setDocked(true));
		expect(toggle()).not.toBeNull();
	});

	it("is one pressed icon button, and docked it stores the choice", () => {
		sessionPanelStore.setDocked(true);
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		act(() => {
			root.render(<SessionPanelToggle />);
		});
		const button = toggle() as HTMLButtonElement;
		expect(button.getAttribute("aria-pressed")).toBe("true");
		expect(button.getAttribute("aria-label")).toBe("Session panel");
		expect(button.className).toContain("dsh-tabs-icon-btn");
		expect(button.className).toContain("is-pressed");

		act(() => button.click());
		expect(sessionPanelStore.getSnapshot().open).toBe(false);
		expect(localStorage.getItem(PANEL_STORAGE_KEY)).toBe("false");
		expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
		expect((toggle() as HTMLElement).className).not.toContain("is-pressed");
	});

	it("is a toggle button that stays pressed while the card floats", () => {
		sessionPanelStore.setDocked(false);
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		act(() => {
			root.render(<SessionPanelToggle />);
		});
		const button = toggle() as HTMLButtonElement;
		expect(button.getAttribute("aria-pressed")).toBe("false");
		expect(button.getAttribute("aria-label")).toBe("Session panel");
		expect(button.className).not.toContain("is-pressed");

		act(() => button.click());
		expect(sessionPanelStore.getSnapshot().open).toBe(true);
		expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
		expect((toggle() as HTMLElement).className).toContain("is-pressed");
	});
});
