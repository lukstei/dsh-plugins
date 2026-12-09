import {
	diffRowLines,
	displayQuotePath,
} from "@lukstei/util-review-ui/client/quote.ts";

export type Granularity = "sentence" | "block";

export interface HintTarget {
	text: string;
	range: Range;
	/** The message or file view the target belongs to, used for occlusion checks. */
	source: Element;
	/** Identity across scroll relabels. */
	key: string;
}

/** Every agent text node (final, intermediate, streaming); user messages have other kinds. */
const ASSISTANT_STEP = '[data-chat-flow-kind="assistant-step"]';
// A step also contains reasoning rows, which are not quotable prose.
const REASONING = "[data-variant]";
// Text of controls (code-block copy buttons, banners) is not part of the prose.
const CONTROL = "[data-code-block-banner]";
export const CARD = "[data-composer-card]";
/** One conversation with its composer; a session window nests one inside another. */
export const CONVERSATION = "[data-conversation-content]";
// File and diff views declare themselves with `data-quote` (see util-review-ui's QuoteSource).
const SOURCE = `${ASSISTANT_STEP}, [data-quote]`;
const BLOCK = "p, li, blockquote, h1, h2, h3, h4, h5, h6, pre, td, th";
export const MAX_TARGETS = 150;

const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
// edge case: ICU treats the period of a leading list/outline marker as a sentence end
const LEADING_MARKER = /^(?:\d+|[A-Z]|[IVXLCDM]+)\.$/;

interface TextSlice {
	node: Text;
	start: number;
}

/** A link's markdown form, substituted for the visible text it wraps. */
interface Replacement {
	start: number;
	end: number;
	text: string;
}

/** Splits text into sentences as [start, end) offsets into the concatenated text. */
export function sentenceOffsets(text: string): [number, number][] {
	const fragments: [number, number][] = [];
	for (const seg of segmenter.segment(text)) {
		const raw = seg.segment;
		const lead = raw.length - raw.trimStart().length;
		const trimmed = raw.trim();
		if (trimmed === "") continue;
		fragments.push([seg.index + lead, seg.index + lead + trimmed.length]);
	}
	// The marker belongs to the sentence it numbers, not to a one-token target.
	const out: [number, number][] = [];
	let marker: number | null = null;
	let lastEnd = 0;
	for (const [start, end] of fragments) {
		lastEnd = end;
		if (LEADING_MARKER.test(text.slice(start, end))) {
			if (marker === null) marker = start;
			continue;
		}
		out.push([marker ?? start, end]);
		marker = null;
	}
	// edge case: a block that ends on a marker has no sentence to attach it to
	if (marker !== null) out.push([marker, lastEnd]);
	return out;
}

/** Splits a code block into its non-empty lines as [start, end) offsets. */
export function lineOffsets(text: string): [number, number][] {
	const out: [number, number][] = [];
	let start = 0;
	for (;;) {
		const newline = text.indexOf("\n", start);
		const line = text.slice(start, newline === -1 ? text.length : newline);
		const lead = line.length - line.trimStart().length;
		const trimmed = line.trim();
		if (trimmed !== "") out.push([start + lead, start + lead + trimmed.length]);
		if (newline === -1) return out;
		start = newline + 1;
	}
}

/** True when the node's text belongs to the block and is prose, not code-block chrome or reasoning. */
function isProse(node: Node, block: Element): boolean {
	const parent = node.parentElement;
	if (parent === null) return false;
	// A block root owns its own text; text of a nested block belongs to that block.
	const owner = parent.closest(BLOCK);
	// edge case: a file mention is a <button>, wrapped in inline code or bare, and carries its path in `title`
	const button = parent.closest("button");
	return (
		(owner === null || owner === block) &&
		(button === null ||
			button.hasAttribute("title") ||
			parent.closest("code") !== null) &&
		parent.closest(CONTROL) === null &&
		parent.closest(REASONING) === null
	);
}

/** The renderer emits `<br>` followed by a "\n" text node for a hard break. */
function afterHardBreak(node: Text): boolean {
	const previous = node.previousSibling;
	return previous instanceof Element && previous.tagName === "BR";
}

/**
 * The node's text as the splitter should see it. A source line break inside a
 * paragraph is a soft wrap (the renderer keeps its "\n"), and UAX #29 treats
 * every newline as a paragraph break, so it would end a sentence mid-sentence.
 * Replacing the newline with a space keeps the length, so masked offsets still map.
 */
function splitText(node: Text): string {
	// edge case: the "\n" of a hard break is a real line break, not a soft wrap
	const hard = afterHardBreak(node) && node.data.startsWith("\n") ? 1 : 0;
	return node.data.slice(0, hard) + node.data.slice(hard).replace(/\n/g, " ");
}

/**
 * Concatenates a block's text nodes. `masked` keeps the length but replaces inline
 * code with capital filler, so the splitter cannot break a verbatim chip apart but
 * still ends a sentence before one (lowercase filler would swallow that boundary).
 */
function blockText(
	block: Element,
	cwd: string | undefined,
): {
	raw: string;
	masked: string;
	slices: TextSlice[];
	replacements: Replacement[];
} {
	const walker = block.ownerDocument.createTreeWalker(
		block,
		NodeFilter.SHOW_TEXT,
	);
	const slices: TextSlice[] = [];
	// One entry per link container: a button's icon still belongs to one link.
	const links = new Map<Element, Replacement>();
	let raw = "";
	let masked = "";
	for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
		if (!isProse(n, block)) continue;
		const node = n as Text;
		if (node.data.length === 0) continue;
		const start = raw.length;
		slices.push({ node, start });
		raw += node.data;
		const parent = node.parentElement;
		const inCode = parent !== null && parent.closest("code") !== null;
		masked += inCode ? "X".repeat(node.data.length) : splitText(node);
		if (parent !== null) {
			// edge case: a file mention is a button, a hyperlink an anchor; both carry the destination
			const link = parent.closest("a[href], button[title]");
			if (link !== null)
				appendLink(links, link, start, start + node.data.length, cwd);
		}
	}
	return { raw, masked, slices, replacements: [...links.values()] };
}

/** Records the container's text span once, keeping the markdown link for it. */
function appendLink(
	links: Map<Element, Replacement>,
	link: Element,
	start: number,
	end: number,
	cwd: string | undefined,
): void {
	const title = link.getAttribute("title");
	const destination =
		link.tagName === "A"
			? link.getAttribute("href")
			: title === null
				? null
				: displayQuotePath(cwd, title);
	const label = link.textContent ?? "";
	if (destination === null || destination === "" || destination === label)
		return;
	const known = links.get(link);
	if (known !== undefined) {
		known.end = end;
		return;
	}
	// edge case: a path with spaces is not a bare markdown destination
	const url = /\s/.test(destination) ? `<${destination}>` : destination;
	links.set(link, { start, end, text: `[${label}](${url})` });
}

/** The span's text with its links written back as markdown links. */
function targetText(
	raw: string,
	start: number,
	end: number,
	replacements: readonly Replacement[],
): string {
	let out = "";
	let at = start;
	for (const replacement of replacements) {
		if (replacement.start < start || replacement.end > end) continue;
		out += raw.slice(at, replacement.start) + replacement.text;
		at = replacement.end;
	}
	return out + raw.slice(at, end);
}

function locate(slices: TextSlice[], offset: number, isEnd: boolean) {
	for (let i = slices.length - 1; i >= 0; i--) {
		const s = slices[i];
		const inside = isEnd ? offset > s.start : offset >= s.start;
		if (inside) return { node: s.node, offset: offset - s.start };
	}
	return { node: slices[0].node, offset: 0 };
}

const viewIds = new WeakMap<Element, number>();
let viewCount = 0;

/** Identity of a file view, independent of what else is on the page. */
function viewKey(view: Element): string {
	let id = viewIds.get(view);
	if (id === undefined) {
		id = ++viewCount;
		viewIds.set(view, id);
	}
	return `view-${id}`;
}

function blockTargets(
	block: Element,
	source: Element,
	blockIndex: number,
	granularity: Granularity,
	cwd: string | undefined,
): HintTarget[] {
	const { raw, masked, slices, replacements } = blockText(block, cwd);
	if (slices.length === 0 || raw.trim() === "") return [];
	const doc = block.ownerDocument;
	// edge case: a step without a flow key falls back to its text, so only then can labels collide
	const key = source.hasAttribute("data-quote")
		? viewKey(source)
		: (source
				.closest("[data-chat-flow-key]")
				?.getAttribute("data-chat-flow-key") ?? raw);
	const spans: [number, number][] =
		granularity === "block"
			? [[0, raw.length]]
			: block.tagName === "PRE"
				? lineOffsets(raw)
				: sentenceOffsets(masked).filter(([start, end]) =>
						// edge case: a stray symbol alone (a lone backtick) is not a sentence
						/[\p{L}\p{N}]/u.test(raw.slice(start, end)),
					);
	return spans.map(([start, end]) => {
		const range = doc.createRange();
		const a = locate(slices, start, false);
		const b = locate(slices, end, true);
		range.setStart(a.node, a.offset);
		range.setEnd(b.node, b.offset);
		return {
			text: targetText(raw, start, end, replacements),
			range,
			source,
			key: `${key}\u0000${blockIndex}\u0000${start}`,
		};
	});
}

export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/**
 * Merges a range's client rects into one gap-free box per visual line, so inline
 * chips (code spans) and the spaces between them do not break the highlight.
 */
export function lineBoxes(rects: readonly Box[]): Box[] {
	const sorted = [...rects].sort((a, b) => a.top - b.top || a.left - b.left);
	const lines: Box[] = [];
	for (const r of sorted) {
		const line = lines.at(-1);
		const middle = (r.top + r.bottom) / 2;
		if (line !== undefined && middle >= line.top && middle <= line.bottom) {
			line.left = Math.min(line.left, r.left);
			line.right = Math.max(line.right, r.right);
			line.top = Math.min(line.top, r.top);
			line.bottom = Math.max(line.bottom, r.bottom);
		} else {
			lines.push({
				left: r.left,
				top: r.top,
				right: r.right,
				bottom: r.bottom,
			});
		}
	}
	return lines;
}

/** True when the topmost element at the box centre is inside the message (not under a sticky bar). */
export function isBoxVisible(box: Box, source: Element): boolean {
	const hit = source.ownerDocument.elementFromPoint(
		(box.left + box.right) / 2,
		(box.top + box.bottom) / 2,
	);
	return hit !== null && source.contains(hit);
}

/** True when the sentence's first line is visible, so covered text is dropped. */
export function isVisible({ range, source }: HintTarget): boolean {
	const rect = range.getClientRects()[0];
	return rect !== undefined && isBoxVisible(rect, source);
}

/** Code and diff views: one target per non-empty row of file content, taken verbatim. */
function rowTargets(
	source: Element,
	inViewport: (rect: DOMRect) => boolean,
): HintTarget[] {
	const rows = [...source.querySelectorAll(".line")];
	const diff =
		source.getAttribute("data-quote") === "diff" ? diffRowLines(rows) : null;
	return rows.flatMap((row, index) => {
		const text = row.textContent ?? "";
		// a diff row's first character is its marker, not content
		const content = diff === null ? text : text.slice(1);
		if (
			content.trim() === "" ||
			diff?.[index] === null ||
			!inViewport(row.getBoundingClientRect())
		)
			return [];
		const range = row.ownerDocument.createRange();
		range.selectNodeContents(row);
		const key = `${viewKey(source)}\u0000${index}`;
		return [{ text, range, source, key }];
	});
}

/**
 * Collects quotable targets from visible agent text and file views: blocks are
 * measured first and sentence-split only when they intersect the viewport.
 */
export function collectTargets(
	root: ParentNode,
	granularity: Granularity,
	viewportHeight: number,
	cwd?: string,
): HintTarget[] {
	const inViewport = (rect: DOMRect) =>
		rect.bottom > 0 && rect.top < viewportHeight;
	const targets: HintTarget[] = [];
	for (const source of root.querySelectorAll(SOURCE)) {
		if (!inViewport(source.getBoundingClientRect())) continue;
		const kind = source.getAttribute("data-quote");
		let found: HintTarget[];
		if (kind === "code" || kind === "diff") {
			found = rowTargets(source, inViewport);
		} else {
			const blocks = [...source.querySelectorAll(BLOCK)];
			found = (blocks.length > 0 ? blocks : [source]).flatMap((block, index) =>
				inViewport(block.getBoundingClientRect())
					? blockTargets(block, source, index, granularity, cwd)
					: [],
			);
		}
		for (const t of found) {
			if (isVisible(t)) targets.push(t);
			if (targets.length >= MAX_TARGETS) return targets;
		}
	}
	return targets;
}

/**
 * Selection inside one agent step of this conversation, outside reasoning,
 * controls and upstream's own quote popup.
 */
export function isStepSelection(
	range: Range,
	conversation: Element | null,
): boolean {
	const elementOf = (node: Node) =>
		node instanceof Element ? node : node.parentElement;
	const start = elementOf(range.startContainer);
	const end = elementOf(range.endContainer);
	if (start === null || end === null) return false;
	const step = start.closest(ASSISTANT_STEP);
	if (step === null || step !== end.closest(ASSISTANT_STEP)) return false;
	// edge case: the outer conversation also contains a session window's steps
	if (step.closest(CONVERSATION) !== conversation) return false;
	return [start, end].every(
		(el) =>
			el.closest(
				// buttons are links for hint mode but chrome for a selection: quoting a chip's label alone would lose its destination
				`button, ${REASONING}, ${CONTROL}, [data-text-interaction-exclude], [data-text-interaction-source]`,
			) === null,
	);
}
