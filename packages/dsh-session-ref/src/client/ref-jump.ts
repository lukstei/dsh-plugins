/**
 * Locates a seq's Chat node and rendered row, and paints its phrase ranges with
 * wrapped highlight spans. It deliberately owns no session or window state.
 */
import type {
	ChatNode,
	ChatSnapshot,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { BLOCKS, isChrome } from "@lukstei/dsh-util/client/quote-match.ts";
import {
	CHAT_NODE_KEY_ATTRIBUTE,
	CONVERSATION_SELECTOR,
	CONVERSATION_SESSION_ATTRIBUTE,
} from "@lukstei/dsh-util/hack/chat-dom";

/** The marker every painted match span carries; the stylesheet does the painting. */
export const MATCH_ATTRIBUTE = "data-session-ref-match";

/** The region edge a span closes: `start` and `end` round the region's outer corners. */
export const MATCH_EDGE_ATTRIBUTE = "data-session-ref-match-edge";

interface Slice {
	readonly node: Text;
	readonly start: number;
	readonly end: number;
	readonly block: Element | null;
}

interface Split {
	readonly from: Text;
	readonly to: Text;
}

let painted: HTMLElement[] = [];
let splits: Split[] = [];

/**
 * Find the Chat node that renders the durable message at `seq`.
 * @param chat - the session's Chat snapshot.
 * @param seq - durable session event seq.
 * @returns the node rendering that message, unless it is not loaded yet.
 */
export function findMessageNode(
	chat: ChatSnapshot,
	seq: number,
): ChatNode | undefined {
	const found = chat.nodes.values().find((value) => {
		// edge case: the node store is typed by its base shape; `kind` selects the payload
		const node = value as ChatNode;
		switch (node.kind) {
			case "user":
			case "steering":
				return node.data.seq === seq;
			// edge case: the display anchor can be an earlier streaming event
			case "assistant-step":
				return node.data.finalNode?.seq === seq;
			default:
				return false;
		}
	});
	return found as ChatNode | undefined;
}

/**
 * Find the rendered rows for one Chat node in the visible copy of a session's transcript.
 * @param root - document or element to query.
 * @param sessionId - session whose transcript to search.
 * @param nodeKey - Chat node key whose rows to collect.
 * @returns the non-reasoning rows of the visible transcript copy; empty when not mounted.
 */
export function transcriptRowsFor(
	root: Document,
	sessionId: SessionId,
	nodeKey: string,
): readonly HTMLElement[] {
	const conversations = [
		...root.querySelectorAll<HTMLElement>(
			`${CONVERSATION_SELECTOR}[${CONVERSATION_SESSION_ATTRIBUTE}="${CSS.escape(sessionId)}"]`,
		),
	];
	const candidates = conversations.flatMap((conversation) => {
		const rows = [
			...conversation.querySelectorAll<HTMLElement>(
				`[${CHAT_NODE_KEY_ATTRIBUTE}="${CSS.escape(nodeKey)}"]:not([data-chat-group-part="reasoning"])`,
			),
		];
		return rows.length === 0 ? [] : [{ conversation, rows }];
	});
	const visible = candidates.find(
		({ conversation, rows }) =>
			isOnScreen(conversation) || rows.some(isOnScreen),
	);
	const chosen = visible ?? candidates[0];
	return chosen === undefined ? [] : chosen.rows;
}

/**
 * Remove any painted match spans and rejoin text nodes this helper split.
 * Safe to call when nothing is painted.
 */
export function clearRefHighlight(): void {
	// edge case: a re-render may already have detached a span; replaceWith is a no-op then.
	for (const span of painted) span.replaceWith(...span.childNodes);
	painted = [];
	rejoinSplits();
}

/**
 * Wrap the matched ranges in marked spans.
 * @param ranges - text ranges to highlight; empty clears any previous highlight.
 * @param rows - transcript rows that contain those ranges.
 * @returns the wrapped spans in document order.
 */
export function paintRefHighlight(
	ranges: readonly Range[],
	rows: readonly Element[],
): readonly HTMLElement[] {
	clearRefHighlight();
	if (ranges.length === 0) return [];
	// Collect before mutating: splitting a text node inserts a sibling the walker would revisit.
	const slices: Slice[] = [];
	const seen = new Set<Text>();
	for (const row of rows) {
		const walker = row.ownerDocument.createTreeWalker(row, 4 /* SHOW_TEXT */);
		while (walker.nextNode() !== null) {
			const node = walker.currentNode as Text;
			if (seen.has(node)) continue;
			const matching = ranges.filter((range) => range.intersectsNode(node));
			if (matching.length === 0) continue;
			const owner = node.parentElement;
			if (owner === null || isChrome(owner)) continue;
			seen.add(node);
			const block = owner.closest(BLOCKS);
			for (const range of matching) {
				const start = node === range.startContainer ? range.startOffset : 0;
				const end =
					node === range.endContainer ? range.endOffset : node.data.length;
				if (start < end) slices.push({ node, start, end, block });
			}
		}
	}
	// Group slices belonging to the same text node so end-to-start splits preserve offsets.
	const byNode = new Map<Text, Slice[]>();
	for (const slice of slices) {
		const group = byNode.get(slice.node);
		if (group === undefined) byNode.set(slice.node, [slice]);
		else group.push(slice);
	}
	const ordered: Slice[] = [];
	for (const [node, group] of byNode) {
		group.sort((left, right) => right.start - left.start);
		// Re-slice offsets from highest to lowest within a single node, then emit in document order.
		const local: { span: HTMLElement; block: Element | null }[] = [];
		for (const item of group) {
			const span = node.ownerDocument.createElement("span");
			span.setAttribute(MATCH_ATTRIBUTE, "");
			const cutNode = cut(node, item.start, item.end);
			cutNode.replaceWith(span);
			span.append(cutNode);
			local.push({ span, block: item.block });
		}
		for (const entry of local.reverse()) {
			ordered.push({
				node: entry.span as unknown as Text,
				start: 0,
				end: 0,
				block: entry.block,
			});
			painted.push(entry.span);
		}
	}
	let region: HTMLElement[] = [];
	let block: Element | null = null;
	const closeRegion = () => {
		const first = region[0];
		const last = region.at(-1);
		if (first === undefined || last === undefined) return;
		first.setAttribute(MATCH_EDGE_ATTRIBUTE, "start");
		last.setAttribute(
			MATCH_EDGE_ATTRIBUTE,
			last === first ? "start end" : "end",
		);
		region = [];
	};
	for (let index = 0; index < painted.length; index += 1) {
		const span = painted[index];
		const sliceBlock = ordered[index].block;
		if (sliceBlock !== block) {
			closeRegion();
			block = sliceBlock;
		}
		region.push(span);
	}
	closeRegion();
	return [...painted];
}

/** Merge only the pairs this helper created so React text nodes stay intact. */
function rejoinSplits(): void {
	for (const { from, to } of [...splits].reverse()) {
		if (to.previousSibling !== from) continue;
		from.appendData(to.data);
		to.remove();
	}
	splits = [];
}

/** Isolate `[start, end)` of a text node; record each split for clean teardown. */
function cut(node: Text, start: number, end: number): Text {
	if (end < node.data.length) {
		splits.push({ from: node, to: node.splitText(end) });
	}
	if (start === 0) return node;
	const slice = node.splitText(start);
	splits.push({ from: node, to: slice });
	return slice;
}

/** Whether the element has a laid-out box inside the viewport. */
function isOnScreen(element: HTMLElement): boolean {
	const box = element.getBoundingClientRect();
	return (
		box.width > 0 &&
		box.height > 0 &&
		box.top + box.height > 0 &&
		box.top < window.innerHeight
	);
}
