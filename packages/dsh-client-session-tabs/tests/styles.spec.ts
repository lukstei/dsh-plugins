import { describe, expect, it, vi } from "vitest";
import {
	registerSessionTabsStyles,
	SESSION_TABS_CSS,
} from "../src/client/styles.ts";

interface MockStyleElement {
	textContent: string;
	setAttribute: (k: string, v: string) => void;
	remove: () => void;
}

// Flattened so declarations are asserted on their content, not on line wrapping.
const ruleBody = (selector: string): string => {
	const match = new RegExp(`${selector}\\s*\\{([^}]+)\\}`).exec(
		SESSION_TABS_CSS,
	);
	if (match === null) throw new Error(`missing rule: ${selector}`);
	return match[1].replace(/\s+/g, " ");
};

/** Bodies of every rule whose selector mentions both parts, flattened like `ruleBody`. */
const ruleBodiesWhere = (...parts: string[]): string[] =>
	[...SESSION_TABS_CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)]
		.filter(([, selector]) => parts.every((part) => selector.includes(part)))
		.map(([, , body]) => body.replace(/\s+/g, " "));

describe("registerSessionTabsStyles", () => {
	it("lays the toolbar row out with a status dot and a truncating breadcrumb", () => {
		const row = ruleBody("\\.dsh-tabs-toolbar-row");
		expect(row).toContain("height: 36px");
		expect(row).toContain("container-type: inline-size");
		expect(ruleBody("\\.dsh-tabs-crumbs")).toContain("overflow: hidden");
		expect(ruleBody("\\.dsh-tabs-crumb")).toContain("text-overflow: ellipsis");
		expect(ruleBody("\\.dsh-tabs-toolbar-actions")).toContain(
			"margin-inline-start: auto",
		);
	});

	it("tints the short session id as secondary text", () => {
		const id = ruleBody("\\.dsh-tabs-session-id");
		expect(id).toContain("color: var(--dsw-alias-label-caption)");
		// digits keep the toolbar from shifting when the id changes
		expect(id).toContain("font-variant-numeric: tabular-nums");
		expect(id).toContain("flex: none");
		// out of the layout until the title is hovered, so the idle title keeps its room
		expect(id).toContain("display: none");
		// a smaller size lifts the id's baseline above the title's, so it inherits the title's type
		expect(id).not.toContain("font-size");
		expect(SESSION_TABS_CSS).toContain(
			".dsh-tabs-crumb-seg:last-child:hover .dsh-tabs-session-id",
		);
		expect(SESSION_TABS_CSS).toContain(
			".dsh-tabs-crumb-seg:last-child:focus-within .dsh-tabs-session-id",
		);
		expect(SESSION_TABS_CSS).toContain("display: inline-flex");

		// the copy glyph is laid out from the start, so revealing it never resizes the title
		expect(ruleBody("\\.dsh-tabs-copy-icon")).toContain("opacity: 0");
		expect(ruleBody("\\.dsh-tabs-copy-text")).toContain(
			"text-overflow: ellipsis",
		);
		expect(SESSION_TABS_CSS).toContain(
			".dsh-tabs-copy:hover .dsh-tabs-copy-icon",
		);
		expect(SESSION_TABS_CSS).toContain(
			'.dsh-tabs-copy[data-copied="true"] .dsh-tabs-copy-icon',
		);
	});

	it("paints the review card's hover surface behind a copy control", () => {
		const copy = ruleBody("\\.dsh-tabs-copy");
		// the idle control stays flat; only the hovered or focused one gets a surface
		expect(copy).toContain("background: none");
		expect(copy).toContain("border-radius: var(--dsw-radius-xs, 4px)");
		expect(copy).toContain("transition: background-color 100ms ease");
		// the padding is cancelled by the margin, so the surface grows around the text instead of
		// moving it (and the change cannot be caught by a layout assertion elsewhere)
		expect(copy).toContain("padding: 1px 4px");
		expect(copy).toContain("margin-inline: -4px");

		expect(ruleBody("\\.dsh-tabs-copy:hover")).toContain(
			"background: var(--dsw-alias-interactive-bg-hover)",
		);
		// keyboard focus gets the same surface; the title has no other focus indication
		expect(ruleBody("\\.dsh-tabs-copy:focus-visible")).toContain(
			"background: var(--dsw-alias-interactive-bg-hover)",
		);

		// the id rides inside the title's row and must not inherit the title's negative margin
		expect(ruleBody("\\.dsh-tabs-session-id")).toContain("margin-inline: 0");
	});

	it("highlights the title bar of every window that holds another session", () => {
		const overlayTab = ruleBody("\\.dsh-tabs-overlay-tab");
		expect(overlayTab).toContain("position: relative");
		expect(overlayTab).toContain("z-index: 11");
		expect(overlayTab).toContain(
			"background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, var(--dsw-alias-bg-base))",
		);
		expect(overlayTab).toContain(
			"border-bottom: 0.5px solid var(--dsw-alias-border-l2)",
		);
		// stacked rows share every edge; a top border would draw it twice
		expect(overlayTab).not.toContain("border-top");
		expect(ruleBody("\\.dsh-tabs-toolbar-row")).toContain(
			"border-bottom: 0.5px solid var(--dsw-alias-border-l3)",
		);

		const sessionTab = ruleBody(
			'\\.dsh-tabs-overlay-tab\\[data-kind="subagent"\\],\\s*\\.dsh-tabs-overlay-tab\\[data-kind="session"\\]',
		);
		expect(sessionTab).toContain(
			"background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--dsw-alias-bg-base))",
		);
		expect(sessionTab).toContain(
			"border-bottom-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 38%, var(--dsw-alias-border-l2))",
		);
		const sessionRuleBodies = [
			...SESSION_TABS_CSS.matchAll(
				/\.dsh-tabs-overlay-tab\[data-kind="session"\][^{]*\{([^}]*)\}/g,
			),
		].map((match) => match[1]);
		expect(sessionRuleBodies.length).toBeGreaterThan(0);
		for (const body of sessionRuleBodies) {
			expect(body).not.toContain("var(--dsw-alias-state-business-primary)");
		}
	});

	it("fills the window badge with the ring colour and an amber-tinted label", () => {
		const badge = ruleBody(
			'\\.dsh-tabs-overlay-tab\\[data-kind="subagent"\\] \\.dsh-tabs-overlay-badge,\\s*\\.dsh-tabs-overlay-tab\\[data-kind="session"\\] \\.dsh-tabs-overlay-badge',
		);
		expect(badge).toContain(
			"background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)",
		);
		expect(badge).toContain(
			"color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-label-primary))",
		);
	});

	it("marks an open window's body with a rail", () => {
		const rail = ruleBody(
			"\\.dsh-tabs-pane-wrapper\\.is-warn\\.has-overlay \\.dsh-tabs-pane-body::after,\\s*\\.dsh-tabs-side-window\\.is-warn \\.dsh-tabs-side-window-body::after",
		);
		expect(rail).toContain("position: absolute");
		expect(rail).toContain("width: 2px");
		expect(rail).toContain("background: var(--dsw-alias-state-warn-primary)");

		// the seat tint and its hairline made four orange surfaces; the rail is the one body mark
		expect(
			ruleBodiesWhere("is-warn.has-overlay", "data-composer-seat"),
		).toHaveLength(0);

		// amber on the cream bar is 2:1, so the warning lives on surfaces and never on a crumb
		expect(
			ruleBodiesWhere("dsh-tabs-crumb", "state-warn-primary"),
		).toHaveLength(0);
	});

	it("keeps the title's icon buttons clickable and free of per-icon offsets", () => {
		expect(ruleBody("\n\\.dsh-tabs-icon-btn\\.dsh-pin")).toContain(
			"cursor: pointer",
		);
		const iconRules = ruleBodiesWhere("dsh-tabs-icon-btn", "svg");
		expect(iconRules.length).toBeGreaterThan(0);
		// an offset on the glyph would push one slot's icon off the text line
		for (const body of iconRules) {
			expect(body).not.toMatch(/(?:^|[;\s])(?:top|margin-top|transform):/);
		}
	});

	it("pins the title chrome against the host components it restyles", () => {
		// the crumb rule must outrank the 28px base rule it sits above in the sheet
		const crumb = ruleBody("\\.dsh-tabs-title \\.dsh-tabs-icon-btn\\.dsh-pin");
		expect(crumb).toContain("width: 20px");
		expect(crumb).toContain("height: 20px");

		const icon = ruleBody("\n\\.dsh-tabs-icon-btn\\.dsh-pin");
		expect(icon).toContain("padding: 0");
		expect(icon).toContain("border-radius: var(--dsw-radius-xs)");

		const svg = ruleBody("\\.dsh-tabs-icon-btn svg");
		expect(svg).toContain("width: 14px");

		const restore = ruleBody("\\.dsh-tabs-restore-btn\\.dsh-pin");
		expect(restore).toContain("gap: 6px");

		// PathLabel declares 12px on the same element at equal specificity
		const path = ruleBody("\\.dsh-tabs-overlay-tab-path\\.dsh-pin");
		expect(path).toContain("font-size: var(--dsh-content-font-size, 13px)");
		expect(path).toContain("user-select: text");

		// the marker replaces every !important these rules used to carry
		for (const selector of [
			"\\.dsh-tabs-title \\.dsh-tabs-icon-btn\\.dsh-pin",
			"\n\\.dsh-tabs-icon-btn\\.dsh-pin",
			"\\.dsh-tabs-icon-btn svg",
			"\\.dsh-tabs-restore-btn\\.dsh-pin",
		]) {
			expect(ruleBody(selector)).not.toContain("!important");
		}
	});

	it("keeps the status slot on the dot's width and its controls on the title's line", () => {
		// a wider slot pushed the dot's right air from 7px to 11px and moved the whole title
		expect(ruleBody("\\.dsh-tabs-title")).toContain("gap: 2px");

		const status = ruleBody("\\.dsh-tabs-toolbar-status");
		expect(status).toContain("width: 16px");
		// a vertical offset on the slot moved the dot and the close ✕ off the line the plugin
		// buttons sit on; the slot stays flex-centred on the crumb line instead
		expect(status).not.toMatch(/(?:^|[;\s])top:/);
		expect(status).not.toContain("position: relative");

		// the control fits the dot's square, so the title's anchor holds in both states
		const close = ruleBody("\\.dsh-tabs-toolbar-status > button");
		expect(close).toContain("width: 16px");
		expect(close).toContain("height: 16px");

		// the session-list plugin renders a 12px glyph for its 16px sidebar slot
		const glyph = ruleBody("\\.dsh-tabs-toolbar-status > button svg");
		expect(glyph).toContain("width: 14px");
		expect(glyph).toContain("height: 14px");
	});

	it("hides the host code banner's copy inside a file window", () => {
		// the title row owns copy for the whole file; the banner's button duplicated it.
		// Scope stays on the file body: chat and tool code blocks keep their copy action.
		const body = ruleBody(
			'\\.dsh-tabs-file-code \\[data-code-block-banner\\] button:has\\(svg\\[data-icon="dsw-icon-copy-outline-regular"\\]\\)',
		);
		expect(body).toContain("display: none");
		// the language label and the wrap toggle live in the same banner and stay visible
		expect(
			ruleBodiesWhere("dsh-tabs-file-code", "data-code-block-banner"),
		).toHaveLength(1);
	});

	it("keeps the breadcrumb punctuation independent of the plugin buttons", () => {
		// a negative margin on the icon-bearing segment narrowed the separator's spacing only
		// while a prefix/suffix button rendered, so the same title moved its "/" between sessions
		for (const body of ruleBodiesWhere("dsh-tabs-crumb-seg")) {
			expect(body).not.toMatch(/margin-inline(?:-start|-end)?:\s*-/);
		}

		// the pull-back sits on the button's own box instead: the segment keeps 8px before its
		// first child and 4px after it, which read uneven around a narrow glyph
		expect(
			ruleBody("\\.dsh-tabs-crumbs \\.dsh-tabs-icon-btn\\.dsh-pin"),
		).toContain("margin-inline-start: -4px");
		// the pulled-back box extends outside the segment, so the segment must not clip it
		expect(
			ruleBody("\\.dsh-tabs-crumb-seg:has\\(\\.dsh-tabs-icon-btn\\)"),
		).toContain("overflow: visible");
	});

	it("draws the breadcrumb separator centred without font metrics", () => {
		// A '/' glyph's ink sits below the line box centre by a font-specific amount, so a fixed
		// lift broke when the theme changed the text font. The drawn slash has no font dependency.
		const sep = ruleBody("\\.dsh-tabs-crumb-sep");
		expect(sep).toContain("display: inline-flex");
		expect(sep).toContain("align-items: center");
		expect(sep).toContain("justify-content: center");
		expect(sep).not.toMatch(/translateY/);
		expect(sep).not.toMatch(/(?:^|[;\s])top:/);
		expect(sep).not.toContain("font-family");
		const line = ruleBody("\\.dsh-tabs-crumb-sep::before");
		expect(line).toContain('content: ""');
		expect(line).toContain("transform: rotate(18deg)");
		expect(line).toContain("background: currentColor");
	});

	it("puts both header rows' last control on one right edge", () => {
		// The toolbar's actions are 28px host buttons (14px glyph, 19px inside the row). The
		// window rows used 8px padding and 24px controls, so their ✕ hung 4px further right.
		expect(ruleBody("\\.dsh-tabs-toolbar-row")).toContain(
			"padding-inline: 12px",
		);
		expect(ruleBody("\\.dsh-tabs-overlay-tab")).toContain("padding: 0 12px");

		const controls = ruleBody(
			"\\.dsh-tabs-overlay-close,\\s*\\.dsh-tabs-overlay-icon-btn",
		);
		expect(controls).toContain("width: 28px");
		expect(controls).toContain("height: 28px");
		const mode = ruleBody("\\.dsh-tabs-overlay-mode");
		expect(mode).toContain("height: 28px");
	});

	it("pins the session pills against the host Button's own declarations", () => {
		const pillBodies = [
			...ruleBodiesWhere("dsh-tabs-subagent-pill"),
			...ruleBodiesWhere("dsh-tabs-jobs-pill"),
		];
		expect(pillBodies.length).toBeGreaterThan(0);
		for (const body of pillBodies) {
			// edge case: the host Button declares these on its own element, so
			// redeclaring them at equal specificity only creates an order tie.
			expect(body).not.toMatch(
				/(?:^|[;\s])(?:display|align-items|font-size|line-height):/,
			);
			expect(body).not.toContain("!important");
		}

		const pinned = ruleBody(
			"\\.dsh-tabs-subagent-pill\\.dsh-pin,\\s*\\.dsh-tabs-jobs-pill\\.dsh-pin",
		);
		expect(pinned).toContain("gap: 6px");
		expect(pinned).toContain("padding: 0 8px");
		expect(pinned).toContain("color: var(--dsw-alias-label-secondary)");

		// type rides on our own span: inheritance outranks the host font-size
		for (const body of [
			...ruleBodiesWhere("dsh-tabs-subagent-text"),
			...ruleBodiesWhere("dsh-tabs-jobs-text"),
		]) {
			expect(body).toContain("font-size: 11px");
		}
	});

	it("escalates the pills' state rules past the host's hover rule", () => {
		const hover = ruleBody(
			"\\.dsh-tabs-subagent-pill\\.dsh-pin:hover:not\\(:disabled\\),\\s*\\.dsh-tabs-jobs-pill\\.dsh-pin:hover:not\\(:disabled\\)",
		);
		expect(hover).toContain("color: var(--dsw-alias-label-primary)");
		// the host .ghost:hover:not(:disabled) paints the same token, so our
		// background declaration was dead weight in a rule that could lose
		expect(hover).not.toContain("background");

		const active = ruleBody(
			"\\.dsh-tabs-subagent-pill\\.dsh-pin\\.is-active:not\\(:disabled\\),\\s*\\.dsh-tabs-jobs-pill\\.dsh-pin\\.is-active:not\\(:disabled\\)",
		);
		expect(active).toContain(
			"background: var(--dsw-alias-interactive-bg-hover)",
		);
		expect(active).toContain("color: var(--dsw-alias-label-primary)");
	});

	it("recolours the send button in panes that hold another session", () => {
		const body = ruleBody(
			"\\.dsh-tabs-pane-wrapper\\.is-warn,\\s*\\.dsh-tabs-side-window\\.is-warn",
		);
		expect(body).toContain(
			"--dsw-alias-button-info-fill: var(--dsw-alias-state-warn-primary)",
		);
		expect(body).toContain(
			"--dsw-alias-button-info-hover: var(--dsw-alias-state-warn-secondary)",
		);
	});

	it("registers style tag with layout rules constraining conversation content and scroll", () => {
		let attachedStyle: MockStyleElement | null = null;

		const documentMock = {
			createElement: (tag: string) => {
				if (tag === "style") {
					attachedStyle = {
						textContent: "",
						setAttribute: vi.fn(),
						remove: vi.fn(),
					};
					return attachedStyle;
				}
				return {};
			},
			head: {
				appendChild: (el: unknown) => el,
			},
		};

		vi.stubGlobal("document", documentMock);

		const cleanup = registerSessionTabsStyles("test-plugin");
		const style = attachedStyle as MockStyleElement | null;
		expect(style).not.toBeNull();
		if (style) {
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content]',
			);
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll]',
			);
			expect(style.textContent).toContain("height: 100%");
			expect(style.textContent).toContain("overflow-x: hidden");
			expect(style.textContent).toContain(
				"--dsh-chat-content-width: min(100%, var(--dsh-tabs-content-width, 860px))",
			);
			expect(style.textContent).toContain(
				"--dsh-composer-card-max-width: min(calc(100% - 16px), calc(var(--dsh-tabs-content-width, 860px) + 32px))",
			);
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-body [data-conversation-scroll] :is([class*="_scroll"], :has(> [data-chat-flow]))',
			);
			expect(style.textContent).toContain("padding: 16px 12px");
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-body [data-conversation-content] :is([class*="md-table-wide"], .md-table-wide)',
			);
			expect(style.textContent).toContain("width: 100% !important");
			expect(style.textContent).toContain("margin-left: 0 !important");
			expect(style.textContent).toContain(".dsh-tabs-file-markdown");
			expect(style.textContent).toContain(".dsh-tabs-file-code");
			const preRule = ruleBody(
				"\\.dsh-tabs-file-code \\.md-code-block\\[data-line-numbers\\] pre",
			);
			expect(preRule).toContain("padding: 6px 0 20px");
			const lineRule = ruleBody(
				"\\.dsh-tabs-file-code \\.md-code-block\\[data-line-numbers\\] pre code > \\.line",
			);
			expect(lineRule).toContain(
				"padding-inline: calc(var(--dsl-code-block-line-number-width) + 34px) 22px",
			);
			const gutterRule = ruleBody(
				"\\.dsh-tabs-file-code \\.md-code-block\\[data-line-numbers\\] pre code > \\.line::before",
			);
			expect(gutterRule).toContain("inset-inline-start: 22px");
			expect(style.textContent).toContain(
				".dsh-tabs-file-code pre code > .line.dsh-tabs-linked-line",
			);
			const linkedLine = ruleBody(
				"\\.dsh-tabs-file-code pre code > \\.line\\.dsh-tabs-linked-line",
			);
			expect(linkedLine).toContain(
				"background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent)",
			);
			expect(linkedLine).toContain(
				"box-shadow: inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)",
			);
			expect(style.textContent).toContain("max-width: 860px");
			// The docked card keeps its own column: an embedded conversation never reserves room.
			expect(style.textContent).not.toContain("--dsh-chat-end-reserve");
			// Beside that card the scrollbar shows only under the pointer.
			expect(style.textContent).toContain(
				`.dsh-tabs-workspace[data-presentation="docked"]:has(> .dsh-tabs-panel [data-slot-item]:not(:empty)) [data-conversation-scroll]:not(:hover) {
  --dsh-scrollbar-thumb: transparent;
}`,
			);
			expect(style.textContent).toContain(
				".dsh-tabs-subagent-pill.dsh-pin.is-active:not(:disabled)",
			);
			expect(style.textContent).toContain(".dsh-tabs-subagent-menu-item");
			expect(style.textContent).toContain(".dsh-tabs-overlay-tab-path");
			expect(style.textContent).toContain("user-select: text");
			expect(style.textContent).toContain("max-width: 85px");
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-body:has(.dsh-tabs-overlay-view) > [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll]',
			);
			// The composer seat keeps its box under a file window: restyling it moved the
			// composer and the window's bottom edge when a window opened.
			expect(style.textContent).not.toContain("composer-seat");
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-wrapper[data-overlay-kind="file"] .dsh-tabs-file',
			);
			expect(style.textContent).toContain(
				'.dsh-tabs-pane-wrapper[data-overlay-kind="file"] .dsh-tabs-overlay-view::after',
			);
			expect(style.textContent).not.toContain(
				".dsh-tabs-pane-body:has(.dsh-tabs-overlay-view) [data-composer-seat]",
			);
			expect(style.textContent).toContain(
				"color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent)",
			);
			expect(style.textContent).toContain(
				"[data-sidebar-drawer] [data-global-panel]:has(.dsh-tabs-toolbar-row)",
			);
			expect(style.textContent).toContain("padding-top: 0 !important");
			expect(style.textContent).toContain(
				"[data-sidebar-drawer] .dsh-tabs-toolbar-row",
			);

			cleanup();
			expect(style.remove).toHaveBeenCalled();
		}

		vi.unstubAllGlobals();
	});
});
