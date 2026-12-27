/**
 * Purpose: Locate a passage's folded words in a rendered answer or message.
 * Contract:
 * - Inputs: an element that renders one message or answer, and the passage text.
 * - Outputs: the first DOM range covering the passage's words, or none.
 * - Throws / Errors: Never throws; text without words, or a root without a match, yields none.
 *
 * The passage comes from the model, a card, or a link label, not from the DOM, so it can
 * still carry Markdown. Decoration and link targets are removed before matching, and an
 * ellipsis leaves its fragments, so a trimmed or decorated passage still finds its words.
 *
 * The words themselves are compared in order and folded the way DSH search folds them
 * (`@lukstei/dsh-util/phrase`'s `findPhrase` is the string sibling of this file,
 * and supplies the shared tokenizer and fold). Line breaks, emphasis,
 * punctuation and block boundaries between the words therefore never prevent a match.
 */
import {
	COLLAPSED_ATTRIBUTE,
	CONTROL_SELECTOR,
	REASONING_SELECTOR,
} from "../hack/chat-dom.ts";
import { fold, TOKEN } from "../phrase.ts";

/**
 * The blocks that separate words, so two paragraphs never glue into one phrase; the paint
 * also ends a highlighted region at each of them, so every region keeps its own corners.
 */
export const BLOCKS = "p,div,li,pre,td,th,h1,h2,h3,h4,h5,h6,blockquote";

/** Prose that may legitimately hold a control: a file mention renders as a button inside it. */
const PROSE = "p,li,code,td,th,h1,h2,h3,h4,h5,h6,blockquote";

/** One text node of a rendered answer and the offset it starts at in the joined text. */
interface Part {
	readonly node: Text;
	readonly start: number;
}

/** A folded word and its offsets in the joined text. */
interface Word {
	readonly fold: string;
	readonly start: number;
	readonly end: number;
}

/** The folded words of a text, with their offsets. */
function wordsOf(text: string): readonly Word[] {
	return [...text.matchAll(TOKEN)].map((match) => ({
		fold: fold(match[0]),
		start: match.index,
		end: match.index + match[0].length,
	}));
}

/**
 * The candidate phrases of a stored passage, longest first: its Markdown removed, then split
 * at an ellipsis so a passage trimmed with one still matches the part it kept.
 * @param quote - the passage as a card or link stored it.
 * @returns the folded word lists to try, each with at least one word.
 */
export function quoteWords(quote: string): readonly (readonly string[])[] {
	const plain = quote
		// edge case: the model quotes the answer's Markdown, not its rendered text
		.replace(/!\[[^\]]*\]\([^)]*\)/gu, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
		.replace(/\|/gu, " ")
		.replace(/[*~`]+/gu, "")
		// edge case: an underscored identifier renders literally, so its underscore must not
		// join the words on one side of it into a word the answer never contains
		.replace(/_+/gu, " ")
		// a list or heading marker would add a word the rendered text does not have
		.replace(/^[ \t]*(?:#{1,6}|>|[-+*]|\d+[.)])[ \t]+/gmu, "");
	return plain
		.split(/\.{2,}|…/u)
		.map((fragment) => wordsOf(fragment).map(({ fold: word }) => word))
		.filter((words) => words.length > 0)
		.sort((left, right) => right.length - left.length);
}

/**
 * Whether a text node is chrome, reasoning or hidden text rather than quotable prose.
 * @param element - the text node's parent element.
 * @returns true when the element sits in chrome rather than prose.
 */
export function isChrome(element: Element): boolean {
	if (
		element.closest(
			`[${COLLAPSED_ATTRIBUTE}],[aria-hidden="true"],${REASONING_SELECTOR},${CONTROL_SELECTOR}`,
		) !== null
	) {
		return true;
	}
	// A standalone control's label is UI, while a file mention sits inside the sentence it belongs to.
	const control = element.closest("button");
	return control !== null && control.closest(PROSE) === null;
}

/**
 * The ranges of one folded word phrase inside a rendered answer, across inline markup and
 * block boundaries, in document order and non-overlapping.
 * @param root - the element that renders the answer.
 * @param words - folded words to match in order.
 * @returns one range per occurrence; empty when the phrase does not occur.
 */
export function phraseRanges(
	root: Element,
	words: readonly string[],
): readonly Range[] {
	if (words.length === 0) return [];
	const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
	const parts: Part[] = [];
	let text = "";
	let block: Element | null = null;
	while (walker.nextNode() !== null) {
		// edge case: SHOW_TEXT yields only Text nodes
		const node = walker.currentNode as Text;
		const parent = node.parentElement;
		if (parent === null || isChrome(parent)) continue;
		const next = parent.closest(BLOCKS);
		if (next !== block) text += "\n";
		block = next;
		parts.push({ node, start: text.length });
		text += node.data;
	}
	const found: readonly Word[] = wordsOf(text);
	const ranges: Range[] = [];
	let index = 0;
	while (index + words.length <= found.length) {
		if (words.every((word, offset) => found[index + offset].fold === word)) {
			const first = found[index];
			const last = found[index + words.length - 1];
			const range = root.ownerDocument.createRange();
			// edge case: an offset on a node boundary starts in the later node and ends in the earlier one
			const start =
				parts[parts.findLastIndex((part) => part.start <= first.start)];
			const end = parts[parts.findLastIndex((part) => part.start < last.end)];
			range.setStart(start.node, first.start - start.start);
			range.setEnd(end.node, last.end - end.start);
			ranges.push(range);
			index += words.length;
		} else {
			index += 1;
		}
	}
	return ranges;
}

/**
 * The first range in one rendered answer that covers the passage.
 * @param root - the element that renders the answer.
 * @param quote - the passage as the card or link stored it.
 * @returns the range of the longest matching fragment, or `null` when none matches.
 */
export function findQuoteRange(root: Element, quote: string): Range | null {
	for (const words of quoteWords(quote)) {
		const [range] = phraseRanges(root, words);
		if (range !== undefined) return range;
	}
	return null;
}
