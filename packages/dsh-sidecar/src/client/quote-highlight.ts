/**
 * Purpose: Paint the passage a hovered next step was taken from, in the transcript.
 * Contract:
 * - Inputs: the step's source session, its turn, and the quote the card stored.
 * - Outputs: the quoted text wrapped in marked spans, one region per block, or nothing.
 * - Effects: it wraps and unwraps the answer's text nodes; it never scrolls, pages,
 *   expands a folded group or navigates, and the click on the row keeps its own action.
 * - Throws / Errors: Never throws. A missing conversation, turn or match leaves nothing
 *   painted; an earlier mark is cleared before a new one is looked up.
 *
 * The paint is a background on the wrapped text rather than a `::highlight()`: a custom
 * highlight accepts no padding and no radius, which is what makes the passage read as a
 * stripe of lines instead of one region. The span bridges the leading with a vertical
 * padding and rounds only the region's outer corners. Its tint is opaque, pre-blended over
 * the transcript surface, because consecutive line boxes overlap once they cover the
 * leading, and two translucent layers would composite into a darker seam.
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	ASSISTANT_STEP_SELECTOR,
	CHAT_TURN_ATTRIBUTE,
} from "@lukstei/dsh-util/hack/chat-dom";
import { BLOCKS, findQuoteRange, isChrome } from "./quote-match.ts";
import { visibleConversation } from "./reveal.ts";

/** The marker every painted span carries; the card's stylesheet does the painting. */
export const SOURCE_ATTRIBUTE = "data-sidecar-source";

/** The region edge a span closes: `start` and `end` round the region's outer corners. */
export const SOURCE_EDGE_ATTRIBUTE = "data-sidecar-source-edge";

/** Where a next step's text came from: its source session and turn, plus the quote itself. */
export interface QuoteSource {
	/** The host session that wrote the answer; a carried block names a previous session. */
	readonly session: string;
	readonly turn: number;
	readonly quote: string;
}

/** One quoted slice of a text node, ready to be wrapped. */
interface Slice {
	readonly node: Text;
	readonly start: number;
	readonly end: number;
	/** The block the slice sits in; a change of block ends a region, so it keeps its corners. */
	readonly block: Element | null;
}

/** The spans of the current paint, in document order. */
let painted: HTMLElement[] = [];

/** A text node the paint split, and the part it created, so clearing can rejoin that pair. */
interface Split {
	readonly from: Text;
	readonly to: Text;
}

/** The splits of the current paint, oldest first. */
let splits: Split[] = [];

/**
 * Highlight the quoted passage of the source session's answer.
 * @param source - the step's session, turn and stored quote.
 */
export function showQuoteSource(source: QuoteSource): void {
	clearQuoteSource();
	// Restore the brand at this boundary: the card persists a plain host id.
	const conversation = visibleConversation(source.session as SessionId);
	if (conversation === null) return;
	const rows = [
		...conversation.querySelectorAll<HTMLElement>(
			`[${CHAT_TURN_ATTRIBUTE}="${source.turn}"]${ASSISTANT_STEP_SELECTOR}`,
		),
	].reverse();
	for (const row of rows) {
		// The card summarized the turn's last agent message, so its last answer is tried first.
		const range = findQuoteRange(row, source.quote);
		if (range === null) continue;
		painted = mark(range, row);
		return;
	}
}

/** Remove the painted passage; safe to call when nothing is painted. */
export function clearQuoteSource(): void {
	// edge case: a re-render may already have taken a span out of the answer, and
	// replaceWith does nothing then
	for (const span of painted) span.replaceWith(...span.childNodes);
	painted = [];
	rejoinSplits();
}

/**
 * Merge the split parts back into the text nodes they came from.
 *
 * Only the pairs the paint created are merged. A paragraph can hold text nodes a component
 * rendered separately, and merging those would detach a node React still writes to, so its
 * later update would silently never reach the page.
 */
function rejoinSplits(): void {
	// Newest first: the innermost split of a node is recorded last, and rejoining that one
	// makes the older pair adjacent again.
	for (const { from, to } of [...splits].reverse()) {
		// A re-render may have moved the node away; leave any pair that is no longer adjacent.
		if (to.previousSibling !== from) continue;
		from.appendData(to.data);
		to.remove();
	}
	splits = [];
}

/**
 * Wrap the quoted slice of every text node the range touches.
 * @param range - the matched passage, from the answer's first quoted word to its last.
 * @param row - the element that renders the answer.
 * @returns the spans, in document order.
 */
function mark(range: Range, row: Element): HTMLElement[] {
	// Collect before mutating: splitting a text node inserts a sibling the walker would revisit.
	const slices: Slice[] = [];
	const walker = row.ownerDocument.createTreeWalker(row, 4 /* SHOW_TEXT */);
	while (walker.nextNode() !== null) {
		const node = walker.currentNode as Text;
		if (!range.intersectsNode(node)) continue;
		const start = node === range.startContainer ? range.startOffset : 0;
		const end =
			node === range.endContainer ? range.endOffset : node.data.length;
		if (start >= end) continue;
		const owner = node.parentElement;
		if (owner === null) continue;
		// A control standing in the quoted span keeps its own look; only prose is painted.
		if (isChrome(owner)) continue;
		slices.push({ node, start, end, block: owner.closest(BLOCKS) });
	}
	const spans: HTMLElement[] = [];
	let region: HTMLElement[] = [];
	let block: Element | null = null;
	const closeRegion = () => {
		const first = region[0];
		const last = region.at(-1);
		if (first === undefined || last === undefined) return;
		first.setAttribute(SOURCE_EDGE_ATTRIBUTE, "start");
		last.setAttribute(
			SOURCE_EDGE_ATTRIBUTE,
			last === first ? "start end" : "end",
		);
		region = [];
	};
	for (const { node, start, end, block: sliceBlock } of slices) {
		if (sliceBlock !== block) {
			closeRegion();
			block = sliceBlock;
		}
		const span = row.ownerDocument.createElement("span");
		span.setAttribute(SOURCE_ATTRIBUTE, "");
		const slice = cut(node, start, end);
		slice.replaceWith(span);
		span.append(slice);
		spans.push(span);
		region.push(span);
	}
	closeRegion();
	return spans;
}

/**
 * Isolate the quoted part of a text node.
 * @returns the text node that now holds exactly `[start, end)`.
 */
function cut(node: Text, start: number, end: number): Text {
	if (end < node.data.length) {
		splits.push({ from: node, to: node.splitText(end) });
	}
	if (start === 0) return node;
	const slice = node.splitText(start);
	splits.push({ from: node, to: slice });
	return slice;
}
