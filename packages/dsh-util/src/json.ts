/**
 * Persisted-JSON helpers. Every plugin reads payloads back out of a session log as
 * `JSON.parse` of an event's `args`; a hand-written or truncated record must be
 * ignored rather than take the whole projection down.
 */

/**
 * Parses persisted JSON.
 *
 * Malformed text is the only failure that yields `undefined` (a successful parse
 * can never produce it). Any other throw is a bug in the caller's input, not bad
 * persisted data, so it propagates instead of being mistaken for an empty record.
 */
export function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch (error: unknown) {
		if (!(error instanceof SyntaxError)) throw error;
		return undefined;
	}
}

/** A non-null, non-array object: the only JSON shape that indexes like a record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `value` as an indexable record; anything that is not a record indexes as one
 * with no keys, which is the "carries no arguments" state callers want.
 */
export function asRecord(value: unknown): Record<string, unknown> {
	return isRecord(value) ? value : {};
}
