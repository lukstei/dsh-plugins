/** Matches a query the way DSH session search does. */

/** A word: letters, digits, combining marks and private-use glyphs, mirroring SQLite FTS5 `unicode61`. */
export const TOKEN = /[\p{L}\p{N}\p{M}\p{Co}]+/gu;

/** Fold one word the way FTS5 `unicode61` normalizes it (diacritics and final sigma). */
export const fold = (word: string): string =>
	// edge case: JS lowercases a word-final capital sigma to `ς`, which the index treats as `σ`
	word
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replaceAll("ς", "σ");

/**
 * Purpose: Locate the query as one phrase of whole words, as the host full-text search matches it.
 * Contract:
 * - Inputs: Any text and the raw search query.
 * - Outputs: Non-overlapping `[start, end)` offsets into `text`, in order; punctuation between words is ignored.
 * - Throws / Errors: Never throws.
 */
export function findPhrase(
	text: string,
	query: string,
): (readonly [number, number])[] {
	const words = [...query.matchAll(TOKEN)].map(([word]) => fold(word));
	const tokens = [...text.matchAll(TOKEN)];
	const found: (readonly [number, number])[] = [];
	if (words.length === 0) return found;
	let index = 0;
	while (index + words.length <= tokens.length) {
		if (
			words.every((word, offset) => fold(tokens[index + offset][0]) === word)
		) {
			const last = tokens[index + words.length - 1];
			found.push([tokens[index].index, last.index + last[0].length]);
			index += words.length;
		} else {
			index += 1;
		}
	}
	return found;
}
