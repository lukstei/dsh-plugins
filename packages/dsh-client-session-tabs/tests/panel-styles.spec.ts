import { describe, expect, it } from "vitest";
import { SESSION_TABS_CSS } from "../src/client/styles.ts";

// Flattened so declarations are asserted on their content, not on line wrapping.
const ruleBody = (selector: string): string => {
	const match = new RegExp(`${selector}\\s*\\{([^}]+)\\}`).exec(
		SESSION_TABS_CSS,
	);
	if (match === null) throw new Error(`missing rule: ${selector}`);
	return match[1].replace(/\s+/g, " ");
};

describe("side panel styles", () => {
	it("keeps the session inside a left-aligned, bounded frame with a clean right edge", () => {
		const root = ruleBody("\n\\.dsh-tabs-root");
		expect(root).toContain("--dsh-tabs-content-width: 860px");
		expect(root).toContain("--dsh-tabs-frame-max-width: 1385px");
		expect(root).toContain("--dsh-tabs-panel-width: 305px");
		expect(root).toContain("--dsh-tabs-panel-gutter: 8px");
		expect(root).toContain("background: var(--dsw-specific-sidebar-fill)");

		const frame = ruleBody("\\.dsh-tabs-frame");
		expect(frame).toContain("max-width: var(--dsh-tabs-frame-max-width)");
		expect(frame).toContain("margin-inline-end: auto");
		expect(frame).toContain("background: var(--dsw-alias-bg-base)");
		expect(frame).not.toContain("margin-inline: auto");
		expect(frame).not.toContain("margin: 0 auto");
		expect(frame).not.toContain("justify-content: center");
		expect(frame).toContain("box-sizing: border-box");
		expect(frame).toContain(
			"border-inline-end: 0.5px solid var(--dsw-alias-border-l3)",
		);

		const pane = ruleBody("\\.dsh-tabs-pane");
		expect(pane).toContain("flex: 1 1 0");
		expect(pane).not.toContain("max-width");
	});

	it("takes the workspace direction from the measured presentation", () => {
		// One signal decides both: the container query could disagree with the
		// measured width, and a box column under a floating card takes room.
		expect(ruleBody("\n\\.dsh-tabs-root")).not.toContain("container-type");
		expect(
			ruleBody('\\.dsh-tabs-workspace\\[data-presentation="docked"\\]'),
		).toContain("flex-direction: row");
		expect(ruleBody("\\.dsh-tabs-workspace")).toContain(
			"flex-direction: column",
		);
	});

	it("docks the card in its own column", () => {
		const docked = ruleBody("\n\\.dsh-tabs-panel");
		expect(docked).toContain("width: var(--dsh-tabs-panel-width, 305px)");
		expect(docked).toContain("margin: 12px var(--dsh-tabs-panel-gutter, 8px)");
		expect(docked).toContain("box-shadow: var(--dsw-elevation-panel)");
		expect(docked).not.toContain("position: absolute");
	});

	it("anchors the floating card to the toolbar button, outside the layout", () => {
		const floating = ruleBody(
			'\\.dsh-tabs-panel\\[data-presentation="overlay"\\]',
		);
		expect(floating).toContain("position: fixed");
		expect(floating).toContain("position-anchor: --dsh-tabs-panel");
		expect(floating).toContain("z-index: 1100");
		// The menu material paints the surface, so the card adds none of its own.
		expect(floating).toContain("background: none");
		expect(floating).toContain("box-shadow: var(--dsw-elevation-prominent)");
		expect(floating).toContain("max-height: min(520px, calc(100dvh - 96px))");
		expect(floating).toContain(
			"width: min(var(--dsh-tabs-panel-width, 305px), calc(100vw - 24px))",
		);

		expect(
			ruleBody("\\.dsh-tabs-icon-btn\\[data-session-panel-toggle\\]"),
		).toContain("anchor-name: --dsh-tabs-panel");
	});

	it("hides an empty section and the card with no content", () => {
		expect(SESSION_TABS_CSS).toContain(
			".dsh-tabs-panel-section:not(:has(> .dsh-tabs-panel-body > [data-slot] > [data-slot-item]:not(:empty)))",
		);
		expect(
			ruleBody(
				"\\.dsh-tabs-panel:not\\(:has\\(\\[data-slot-item\\]:not\\(:empty\\)\\)\\)",
			),
		).toContain("display: none");
	});

	it("lays out the native row parts a section marks", () => {
		const row = ruleBody(
			"\\.dsh-tabs-panel :where\\(\\[data-session-panel-row\\]\\)",
		);
		expect(row).toContain("min-height: 28px");
		expect(row).toContain("font: var(--dsw-font-xs-13)");

		const icon = ruleBody(
			'\\.dsh-tabs-panel :where\\(\\[data-session-panel-row\\] \\[data-row-part="icon"\\]\\)',
		);
		expect(icon).toContain("width: 16px");

		const content = ruleBody(
			'\\.dsh-tabs-panel :where\\(\\[data-session-panel-row\\] \\[data-row-part="content"\\]\\)',
		);
		expect(content).toContain("text-overflow: ellipsis");

		// A row whose body is a button takes presses across the line.
		expect(
			ruleBody(
				'\\.dsh-tabs-panel :where\\(\\[data-session-panel-row\\] > button\\[data-row-part="body"\\]\\)::after',
			),
		).toContain("position: absolute");
	});

	it("lays an open window in a side column right of the frame and keeps its warning marks there", () => {
		expect(
			ruleBody('\\.dsh-tabs-root\\[data-overlay-placement="side"\\]'),
		).toContain("flex-direction: row");
		const sideFrame = ruleBody(
			'\\.dsh-tabs-root\\[data-overlay-placement="side"\\] > \\.dsh-tabs-frame',
		);
		expect(sideFrame).toContain("flex: 0 0 var(--dsh-tabs-frame-max-width)");
		expect(sideFrame).toContain("margin-inline-end: 0");
		const side = ruleBody("\\.dsh-tabs-side-window");
		expect(side).toContain("flex: 1 1 0");
		expect(side).toContain("flex-direction: column");
		expect(side).toContain("min-width: 0");
		const body = ruleBody("\\.dsh-tabs-side-window-body");
		expect(body).toContain("position: relative");
		expect(body).toContain("flex: 1 1 0");

		const warn = ruleBody("\\.dsh-tabs-side-window\\.is-warn");
		expect(warn).toContain(
			"--dsw-alias-button-info-fill: var(--dsw-alias-state-warn-primary)",
		);
		const rail = ruleBody(
			"\\.dsh-tabs-side-window\\.is-warn \\.dsh-tabs-side-window-body::after",
		);
		expect(rail).toContain("width: 2px");
		expect(rail).toContain("background: var(--dsw-alias-state-warn-primary)");

		const conversation = ruleBody(
			'\\.dsh-tabs-side-window-body \\[data-slot-factory="conversation.content"\\] > \\[data-conversation-content\\]',
		);
		expect(conversation).toContain(
			"--dsh-chat-content-width: min(100%, var(--dsh-tabs-content-width, 860px))",
		);
		expect(conversation).toContain(
			"--dsh-composer-card-max-width: min(calc(100% - 16px), calc(var(--dsh-tabs-content-width, 860px) + 32px))",
		);
	});
});
