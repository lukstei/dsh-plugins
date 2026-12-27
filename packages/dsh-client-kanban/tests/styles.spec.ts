import { describe, expect, it } from "vitest";
import { KANBAN_CSS } from "../src/client/styles.ts";

const escapeSelector = (selector: string): string =>
	selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Flattened so declarations are asserted on their content, not on line wrapping;
// anchored to a line start so descendant selectors do not shadow the rule.
const rule = (selector: string): string => {
	const match = new RegExp(
		`(?:^|\\n)${escapeSelector(selector)}\\s*\\{([^}]+)\\}`,
	).exec(KANBAN_CSS);
	if (match === null) throw new Error(`missing rule: ${selector}`);
	return match[1].replace(/\s+/g, " ");
};

// Rules inside a media query are indented, so their anchor tolerates it. The same
// query can appear in several blocks, so the block holding the rule is the target.
// A block ends at the first brace in column 0, which is how the stylesheet closes
// every media query.
const mediaRule = (query: string, selector: string): string => {
	const open = `@media ${query} {`;
	const pattern = new RegExp(
		`(?:^|\\n)\\s*${escapeSelector(selector)}\\s*\\{([^}]+)\\}`,
	);
	for (const block of KANBAN_CSS.split(open).slice(1)) {
		const match = pattern.exec(block.split("\n}")[0]);
		if (match !== null) return match[1].replace(/\s+/g, " ");
	}
	throw new Error(`missing rule: ${selector} in ${query}`);
};

describe("in-flight session row geometry", () => {
	it("preserves native paint insets on hover and selection", () => {
		for (const selector of [
			".dsh-inflight-header-clickable:hover",
			".dsh-inflight-ws-header-row:hover",
			".dsh-inflight-card:hover",
		]) {
			expect(rule(selector)).toContain(
				"background-color: var(--dsw-alias-interactive-bg-hover)",
			);
		}
		expect(rule(".dsh-inflight-card.is-shown")).toContain(
			"background-color: var(--dsw-alias-interactive-bg-active)",
		);
	});

	it("matches the native session row box", () => {
		const card = rule(".dsh-inflight-card");
		expect(card).toContain("height: 32px");
		expect(card).toContain("border-radius: var(--dsw-radius-md)");
		expect(card).toContain("box-sizing: border-box");
		expect(card).toMatch(
			/border-inline: var\(--dsh-sidebar-paint-inset, 3px\) solid transparent/,
		);
		expect(card).toContain("background-clip: padding-box");
		expect(card).toContain("padding: 0 8px");
		expect(card).toMatch(
			/padding-inline-start: calc\(\s*var\(--dsh-sidebar-row-padding, 12px\) - var\(--dsh-sidebar-paint-inset, 3px\)\s*\)/,
		);
		expect(card).toContain("gap: 0");
	});

	it("keeps the native 6px slot-to-title gap on the content cell", () => {
		expect(rule(".dsh-inflight-card-content")).toContain(
			"margin-inline-start: var(--dsh-sidebar-label-gap, 6px)",
		);
		expect(rule(".dsh-inflight-card-time")).toContain(
			"margin-inline-end: -1px",
		);
	});

	it("keeps the 16x20 status slot on every row", () => {
		expect(rule(".dsh-inflight-card-slot")).toContain("width: 16px");
		expect(rule(".dsh-inflight-card-slot")).toContain("height: 20px");
	});

	it("marks alerts without shifting row content", () => {
		const alert = rule(".dsh-inflight-card.is-alert");
		expect(alert).toContain(
			"border-inline-start-color: var(--dsw-alias-state-error-primary)",
		);
	});

	it("matches the native row action chip", () => {
		expect(rule(".dsh-inflight-card-actions")).toContain("gap: 13px");
		const action = rule(".dsh-inflight-btn-action");
		expect(action).toContain("width: 24px");
		expect(action).toContain("height: 24px");
		expect(action).toContain("margin: -4px");
		expect(action).toContain("border-radius: var(--dsw-radius-xs)");
	});

	it("keeps the native label gap after the title", () => {
		expect(rule(".dsh-inflight-card-title")).toContain(
			"margin-inline-end: var(--dsh-sidebar-label-gap, 6px)",
		);
	});
});

describe("in-flight sidebar header geometry", () => {
	it("restores the shell inset around the stable scrollbar", () => {
		const list = rule(".dsh-inflight-sidebar-list");
		expect(list).toContain("margin-inline-end: 2px");
		expect(list).toContain("width: calc(100% - 2px)");
		expect(list).toContain(
			"padding: 0 calc(var(--dsh-sidebar-inline-padding, 8px) - 5px - 2px) 16px 0",
		);
		const header = rule(".dsh-inflight-sidebar-header");
		expect(header).toContain(
			"width: calc(100% - var(--dsh-sidebar-inline-padding, 8px))",
		);
		expect(header).toContain("padding: 0 8px 0 0");
	});

	it("gives the section header the native panel-row box", () => {
		const header = rule(".dsh-inflight-header-clickable");
		expect(header).toMatch(
			/border-inline: var\(--dsh-sidebar-paint-inset, 3px\) solid transparent/,
		);
		expect(header).toContain("background-clip: padding-box");
		expect(header).toMatch(
			/padding: 7px calc\(\s*var\(--dsh-sidebar-row-padding, 12px\) - var\(--dsh-sidebar-paint-inset, 3px\)\s*\)/,
		);
		expect(header).toContain("gap: var(--dsh-sidebar-label-gap, 6px)");
		expect(rule(".dsh-inflight-sidebar-header")).toContain("margin: 0 0 4px");
	});

	it("gives the workspace header the native project-row box", () => {
		const row = rule(".dsh-inflight-ws-header-row");
		expect(row).toContain("height: 34px");
		expect(row).toMatch(
			/border-inline: var\(--dsh-sidebar-paint-inset, 3px\) solid transparent/,
		);
		expect(row).toContain("background-clip: padding-box");
		expect(row).toMatch(
			/padding-inline-start: calc\(\s*var\(--dsh-sidebar-row-padding, 12px\) - var\(--dsh-sidebar-paint-inset, 3px\)\s*\)/,
		);
	});

	it("sizes the header close chip like a native row icon button", () => {
		const close = rule(".dsh-inflight-btn-close");
		expect(close).toContain("width: 24px");
		expect(close).toContain("height: 24px");
		expect(close).toContain("margin: 0");
		expect(close).toContain("border-radius: var(--dsw-radius-xs)");
	});
});

describe("search preview layout and read-only rules", () => {
	it("hides the embedded composer seat inside the search preview", () => {
		expect(rule(".dsh-kanban-preview-body [data-composer-seat]")).toContain(
			"display: none",
		);
	});

	it("uses hairline preview borders and tinted focus without thick left borders", () => {
		expect(rule(".dsh-kanban-preview")).toContain(
			"border: 0.5px solid var(--dsw-alias-border-l2, #e2e8f0)",
		);
		const focused = rule(".dsh-kanban-result.is-focused");
		expect(focused).toContain("color-mix");
		expect(focused).not.toContain("border-left: 3px");
	});
});

describe("Done lane truncation", () => {
	it("shows the truncation note as muted centered text", () => {
		const note = rule(".dsh-kanban-hidden-note");
		expect(note).toContain("font-size: 11px");
		expect(note).toContain("text-align: center");
		expect(note).toContain("color: var(--dsw-alias-label-tertiary, #94a3b8)");
	});
});

describe("card footer alignment", () => {
	it("keeps the lane note and session links in one trailing group", () => {
		const trailing = rule(".dsh-kanban-card-footer-trailing");
		expect(trailing).toContain("display: inline-flex");
		expect(trailing).toContain("align-items: center");
		expect(trailing).toContain("gap: 8px");
		expect(trailing).toContain("flex: none");
	});
});

describe("lane header affordance", () => {
	// regression: the wide-screen override used to sit above the base rule, so the
	// pointer cursor won at every width while folding only worked on narrow screens
	it("only advertises a click where the lane actually folds", () => {
		// a cursor or pointer-events declaration here would win over every media block
		expect(rule(".dsh-kanban-section-header")).not.toMatch(/\bcursor:/);
		expect(rule(".dsh-kanban-section-header")).not.toContain("pointer-events");
		expect(
			mediaRule("(max-width: 767px)", ".dsh-kanban-section-header"),
		).toContain("cursor: pointer");
		expect(
			mediaRule("(min-width: 768px)", ".dsh-kanban-section-header"),
		).toContain("pointer-events: none");
	});
});
