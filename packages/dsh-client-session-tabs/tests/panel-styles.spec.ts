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
		expect(docked).toContain("width: 320px");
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
});
