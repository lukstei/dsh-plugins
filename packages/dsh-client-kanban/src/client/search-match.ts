/** Finds multi-term and quoted-phrase search matches in rendered message rows. */

const BLOCKS = "p,div,li,pre,td,th,h1,h2,h3,h4,h5,h6,blockquote";

// edge case: Chat renders file links and mentions as buttons inside prose
const PROSE = "p,li,code,td,th,h1,h2,h3,h4,h5,h6,blockquote";

const isChrome = (element: Element): boolean => {
	if (element.closest("[hidden],[aria-hidden=true],[data-variant=think]"))
		return true;
	const button = element.closest("button");
	return button !== null && button.closest(PROSE) === null;
};

const COMBINING_MARK_RE = /^\p{M}$/u;

/**
 * Fold one NFC-normalized unit using NFKC + lowercase plus targeted Unicode
 * full case-folding equivalences (`ß`/`ẞ` → `ss`, Greek final sigma `ς` → `σ`)
 * to mirror session-search-sqlite without bundling a full case-folding table.
 */
function foldUnit(unit: string): string {
	let out = "";
	for (const char of unit.normalize("NFKC")) {
		if (char === "ß" || char === "ẞ") out += "ss";
		else if (char === "ς") out += "σ";
		else out += char.toLowerCase();
	}
	return out;
}

/** Fold text with NFC combining-mark clustering, NFKC, and case folding while keeping accents significant. */
function foldWithMap(text: string): {
	readonly folded: string;
	readonly rawStarts: number[];
	readonly rawEnds: number[];
} {
	let folded = "";
	const rawStarts: number[] = [];
	const rawEnds: number[] = [];
	const points = Array.from(text);
	let rawOffset = 0;
	for (let idx = 0; idx < points.length; idx += 1) {
		const char = points[idx];
		let cluster = char;
		let rawEnd = rawOffset + char.length;
		// edge case: attach trailing combining marks so NFD text normalizes to NFC and highlights whole glyphs
		while (idx + 1 < points.length && COMBINING_MARK_RE.test(points[idx + 1])) {
			idx += 1;
			cluster += points[idx];
			rawEnd += points[idx].length;
		}
		// edge case: collapse whitespace runs so a query spanning newlines matches rendered text
		const piece = /^\s$/u.test(cluster)
			? folded.endsWith(" ")
				? ""
				: " "
			: foldUnit(cluster.normalize("NFC"));
		for (let i = 0; i < piece.length; i += 1) {
			rawStarts.push(rawOffset);
			rawEnds.push(rawEnd);
		}
		folded += piece;
		rawOffset = rawEnd;
	}
	return { folded, rawStarts, rawEnds };
}

/** Split a query into distinct folded terms; quoted spans keep spaces and unclosed quotes run to the end. */
export function parseSearchTerms(query: string): string[] {
	const normalized = query.normalize("NFC").replace(/\s+/g, " ").trim();
	const seen = new Set<string>();
	const terms: string[] = [];
	for (const match of normalized.matchAll(/"([^"]*)"?|(\S+)/gu)) {
		const raw = (match[1] ?? match[0]).trim();
		const folded = foldUnit(raw);
		if (folded === "" || seen.has(folded)) continue;
		seen.add(folded);
		terms.push(folded);
	}
	return terms;
}

/** Find merged, sorted raw UTF-16 match spans for all query terms inside `text`. */
function findTermSpans(text: string, query: string): [number, number][] {
	const terms = parseSearchTerms(query);
	if (terms.length === 0) return [];
	const { folded, rawStarts, rawEnds } = foldWithMap(text);
	const raw: [number, number][] = [];
	for (const term of terms) {
		let from = 0;
		while (from <= folded.length - term.length) {
			const index = folded.indexOf(term, from);
			if (index === -1) break;
			const end = index + term.length;
			raw.push([rawStarts[index], rawEnds[end - 1]]);
			from = end;
		}
	}
	if (raw.length === 0) return [];
	raw.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
	const merged: [number, number][] = [raw[0]];
	for (let i = 1; i < raw.length; i += 1) {
		const prev = merged[merged.length - 1];
		const next = raw[i];
		if (next[0] <= prev[1]) {
			prev[1] = Math.max(prev[1], next[1]);
		} else {
			merged.push(next);
		}
	}
	return merged;
}

/**
 * Purpose: Find query term matches in the visible text of a rendered message, across inline markup.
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
	return findTermSpans(text, query).map(([start, end]) => {
		const range = root.ownerDocument.createRange();
		// edge case: an offset on a node boundary starts in the later node and ends in the earlier one
		const first = parts.findLastIndex((part) => part.start <= start);
		const last = parts.findLastIndex((part) => part.start < end);
		range.setStart(parts[first].node, start - parts[first].start);
		range.setEnd(parts[last].node, end - parts[last].start);
		return range;
	});
}
