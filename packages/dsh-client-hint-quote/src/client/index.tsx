import type { Context } from "@deepseek-ai/cordis";
import type { InputActions } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import { QuoteButton } from "@lukstei/dsh-util/client/QuoteButton.tsx";
import { quoteOf, quoteToComposer } from "@lukstei/dsh-util/client/quote.ts";
import { useSelectionQuote } from "@lukstei/dsh-util/client/useSelectionQuote.ts";
import {
	COMPOSER_CARD_SELECTOR,
	CONVERSATION_SELECTOR,
} from "@lukstei/dsh-util/hack/chat-dom";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { alternateSlots } from "./colors.ts";
import { advance, isHotkey } from "./keys.ts";
import { labeledTargets } from "./labels.ts";
import {
	type Box,
	collectTargets,
	type Granularity,
	type HintTarget,
	isBoxVisible,
	isStepSelection,
	isVisible,
	lineBoxes,
} from "./targets.ts";

export const inject = ["slots"] as const;

const MARKER = "data-hint-quote-composer";
type Session = Pick<Composer, "actions" | "cwd">;
const composers = new WeakMap<Element, Session>();

interface Composer {
	actions: InputActions;
	/** Session folder; quoted file paths inside it are relative. */
	cwd: string | undefined;
	card: Element;
}

function composerOf(card: Element): Composer | null {
	const marker = card.querySelector(`[${MARKER}]`);
	if (marker === null) return null;
	const session = composers.get(marker);
	return session === undefined ? null : { ...session, card };
}

/** Puts the caret back in the prompt so typing continues after a quote. */
function focusComposer(card: Element): void {
	card
		.querySelector<HTMLElement>(
			'[data-slot="conversation.composer.bar"] [contenteditable="true"]',
		)
		?.focus();
}

/** The focused composer, else the only composer that currently has layout (single view, maximized pane). */
function resolveComposer(): Composer | null {
	const active = document.activeElement;
	const focused =
		active === null ? null : active.closest(COMPOSER_CARD_SELECTOR);
	if (focused !== null) return composerOf(focused);
	const shown = [...document.querySelectorAll(`[${MARKER}]`)]
		.map((marker) => marker.closest(COMPOSER_CARD_SELECTOR))
		.filter((card): card is Element => card !== null)
		.filter((card) => card.getClientRects().length > 0);
	return shown.length === 1 ? composerOf(shown[0]) : null;
}

type CaptureProps = Pick<
	PropsRuntime<"conversation.input.right">,
	"inputActions" | "sessionId" | "useSessions"
>;

/**
 * Renders an inert marker inside the composer card, maps it to the session's
 * actions and offers a Quote button for selections in intermediate agent text.
 */
function ComposerCapture({
	inputActions,
	sessionId,
	useSessions,
}: CaptureProps) {
	const ref = useRef<HTMLSpanElement>(null);
	const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
	useEffect(() => {
		const el = ref.current;
		if (el === null) return;
		composers.set(el, { actions: inputActions, cwd });
	}, [inputActions, cwd]);
	const container = useMemo(
		() => ({
			get current() {
				return ref.current === null
					? null
					: ref.current.closest<HTMLElement>(CONVERSATION_SELECTOR);
			},
		}),
		[],
	);
	const isEligible = useCallback(
		(range: Range) => isStepSelection(range, container.current),
		[container],
	);
	const { floatingQuote, clearFloatingQuote } = useSelectionQuote({
		containerRef: container,
		enabled: true,
		isEligible,
	});
	return (
		<>
			<span ref={ref} hidden {...{ [MARKER]: "" }} />
			{floatingQuote !== null && (
				<QuoteButton
					top={floatingQuote.top}
					left={floatingQuote.left}
					onQuote={() => {
						quoteToComposer(
							quoteOf(floatingQuote.range, floatingQuote.text, cwd),
							inputActions,
						);
						clearFloatingQuote();
						const card =
							ref.current === null
								? null
								: ref.current.closest(COMPOSER_CARD_SELECTOR);
						if (card !== null) focusComposer(card);
					}}
				/>
			)}
		</>
	);
}

// Neighbouring sentences alternate between two colours so each label maps to its text.
const PALETTE = [
	{
		badge: "#ffe08a",
		border: "#d9b44a",
		text: "#3b2f00",
		tint: "255,200,60,.22",
	},
	{
		badge: "#d9ccfb",
		border: "#9a84e0",
		text: "#2a1a5e",
		tint: "167,139,250,.2",
	},
] as const;
const BADGE_HEIGHT = 14;
const SCROLL_IDLE_MS = 150;

function badge(label: string, slot: number): HTMLElement {
	const c = PALETTE[slot];
	const el = document.createElement("span");
	el.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;background:${c.badge};color:${c.text};border:1px solid ${c.border};border-radius:3px;padding:0 3px;font:700 10px/${BADGE_HEIGHT - 2}px ui-monospace,monospace;box-shadow:0 1px 2px rgba(0,0,0,.3);opacity:.75`;
	el.textContent = label;
	return el;
}

function tint(box: Box, slot: number): HTMLElement {
	const el = document.createElement("span");
	el.style.cssText = `position:fixed;pointer-events:none;border-radius:3px;background:rgba(${PALETTE[slot].tint});left:${box.left}px;top:${box.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`;
	return el;
}

const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "AltGraph"]);
const DISMISS = ["pointerdown", "mousedown", "contextmenu", "focusin"] as const;

function startHints(composer: Composer, onDone: () => void): () => void {
	let granularity: Granularity = "sentence";
	let typed = "";
	// One entry per target, in scan order: label and colour persist for the hint session.
	let labeled: { target: HintTarget; label: string; slot: number }[] = [];
	const assigned = new Map<string, string>();
	const seed = Date.now();
	const tints = document.createElement("div");
	const badges = document.createElement("div");
	const layer = document.createElement("div");
	layer.style.cssText =
		"position:fixed;inset:0;pointer-events:none;z-index:2147483647";
	layer.append(tints, badges);
	document.body.append(layer);

	const position = () => {
		const shown = labeled.map(
			({ target, label }) => label.startsWith(typed) && isVisible(target),
		);
		badges.childNodes.forEach((node, i) => {
			const el = node as HTMLElement;
			el.hidden = !shown[i];
			if (!shown[i]) return;
			// Top-left corner of the sentence, in the gap above its first line.
			const rect = labeled[i].target.range.getClientRects()[0];
			el.style.left = `${rect.left}px`;
			el.style.top = `${rect.top - BADGE_HEIGHT + 2}px`;
		});
		tints.replaceChildren(
			...labeled.flatMap(({ target, slot }, i) =>
				shown[i]
					? lineBoxes([...target.range.getClientRects()])
							.filter((box) => isBoxVisible(box, target.source))
							.map((box) => tint(box, slot))
					: [],
			),
		);
	};
	const rebuild = () => {
		// The whole page: hidden and covered text is dropped by the visibility check.
		const targets = collectTargets(
			document,
			granularity,
			window.innerHeight,
			composer.cwd,
		);
		const previous = new Map(
			labeled.map(({ target, slot }) => [target.key, slot]),
		);
		const slots = alternateSlots(
			targets.map((target) => target.key),
			previous,
		);
		for (const [key, label] of labeledTargets(targets, assigned, seed)) {
			assigned.set(key, label);
		}
		labeled = targets.map((target, index) => {
			const label = assigned.get(target.key);
			if (label === undefined) throw new Error("target without label");
			return { target, label, slot: slots[index] };
		});
		typed = "";
		badges.replaceChildren(
			...labeled.map(({ label, slot }) => badge(label, slot)),
		);
		position();
	};
	let frame = 0;
	let idle = 0;
	// New text scrolls into view: follow it now, then relabel once scrolling settles.
	const reposition = () => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(position);
		clearTimeout(idle);
		idle = window.setTimeout(rebuild, SCROLL_IDLE_MS);
	};
	const stop = () => {
		cancelAnimationFrame(frame);
		clearTimeout(idle);
		document.removeEventListener("keydown", onKey, true);
		for (const type of DISMISS) document.removeEventListener(type, stop, true);
		window.removeEventListener("blur", stop);
		window.removeEventListener("scroll", reposition, true);
		window.removeEventListener("resize", reposition);
		layer.remove();
		onDone();
	};
	function onKey(e: KeyboardEvent) {
		if (isHotkey(e)) {
			e.preventDefault();
			e.stopImmediatePropagation();
			stop();
			return;
		}
		if (MODIFIER_KEYS.has(e.key)) return;
		// Any other chord is an interaction: leave hint mode but let it through.
		if (e.metaKey || e.ctrlKey || e.altKey) {
			stop();
			return;
		}
		e.preventDefault();
		e.stopImmediatePropagation();
		const result = advance(
			typed,
			e.key,
			labeled.map(({ label }) => label),
		);
		switch (result.kind) {
			case "exit":
				stop();
				return;
			case "toggle":
				granularity = granularity === "sentence" ? "block" : "sentence";
				rebuild();
				return;
			case "typed":
				typed = result.typed;
				position();
				return;
			case "picked": {
				const { range, text } = labeled[result.index].target;
				quoteToComposer(quoteOf(range, text, composer.cwd), composer.actions);
				stop();
				focusComposer(composer.card);
				return;
			}
		}
	}
	document.addEventListener("keydown", onKey, true);
	for (const type of DISMISS) document.addEventListener(type, stop, true);
	window.addEventListener("blur", stop);
	window.addEventListener("scroll", reposition, true);
	window.addEventListener("resize", reposition);
	rebuild();
	return stop;
}

export function apply(ctx: Context): void {
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.input.right", () =>
				ctx.slots.register(
					{
						name: "conversation.input.right",
						id: "hint-quote.capture",
						order: 900,
					},
					ComposerCapture,
				),
			),
		"hint-quote: composer capture",
	);

	ctx.effect(() => {
		let stop: (() => void) | null = null;
		const onKey = (e: KeyboardEvent) => {
			if (stop !== null || !isHotkey(e)) return;
			const composer = resolveComposer();
			if (composer === null) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			focusComposer(composer.card);
			stop = startHints(composer, () => {
				stop = null;
			});
		};
		document.addEventListener("keydown", onKey, true);
		return () => {
			document.removeEventListener("keydown", onKey, true);
			if (stop !== null) stop();
		};
	}, "hint-quote: hotkey");
}
