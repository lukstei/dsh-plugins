/** Finds a search query in rendered message rows. */
import { findPhrase } from "../phrase.ts";

const BLOCKS = "p,div,li,pre,td,th,h1,h2,h3,h4,h5,h6,blockquote";

// edge case: Chat renders file links and mentions as buttons inside prose
const PROSE = "p,li,code,td,th,h1,h2,h3,h4,h5,h6,blockquote";

const isChrome = (element: Element): boolean => {
	if (element.closest("[hidden],[aria-hidden=true],[data-variant=think]"))
		return true;
	const button = element.closest("button");
	return button !== null && button.closest(PROSE) === null;
};

/**
 * Purpose: Find the query phrase in the visible text of a rendered message, across inline markup.
 * Contract:
 * - Inputs: A mounted element and the raw search query.
 * - Outputs: One DOM Range per occurrence; text in controls outside prose, reasoning and hidden subtrees is skipped.
 * - Throws / Errors: Never throws.
 */
export function phraseRanges(root: Element, query: string): Range[] {
	const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
	const parts: { readonly node: Text; readonly start: number }[] = [];
	let text = "";
	let block: Element | null = null;
	while (walker.nextNode() !== null) {
		// edge case: SHOW_TEXT only yields Text nodes
		const node = walker.currentNode as Text;
		const parent = node.parentElement;
		if (parent === null || isChrome(parent)) continue;
		const next = parent.closest(BLOCKS);
		if (next !== block) text += "\n";
		block = next;
		parts.push({ node, start: text.length });
		text += node.data;
	}
	return findPhrase(text, query).map(([start, end]) => {
		const range = root.ownerDocument.createRange();
		// edge case: an offset on a node boundary starts in the later node and ends in the earlier one
		const first = parts.findLastIndex((part) => part.start <= start);
		const last = parts.findLastIndex((part) => part.start < end);
		range.setStart(parts[first].node, start - parts[first].start);
		range.setEnd(parts[last].node, end - parts[last].start);
		return range;
	});
}
