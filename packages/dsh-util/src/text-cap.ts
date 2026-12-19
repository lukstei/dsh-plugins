/**
 * Shared message-text cap for stored transcript rows and title requests: keeps the
 * start and end of long text and drops the middle, without adding a marker.
 */

/** Longest message text kept; anything longer loses its middle. */
const TEXT_LIMIT = 2_000;
/** Characters kept from the start of long message text. */
const TEXT_HEAD = 500;
/** Characters kept from the end of long message text. */
const TEXT_TAIL = 1_500;

/**
 * Cap message text to the first 500 and last 1,500 characters.
 * @param text - raw message text.
 * @returns the text unchanged when it is within the 2,000-character budget.
 */
export function capText(text: string): string {
	if (text.length <= TEXT_LIMIT) return text;
	return text.slice(0, TEXT_HEAD) + text.slice(-TEXT_TAIL);
}
