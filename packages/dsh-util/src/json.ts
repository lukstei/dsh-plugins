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

/**
 * Throws a `TypeError` when `value` is not losslessly JSON-serializable
 * (matching DSH's projection-cache contract: rejects `undefined` properties,
 * `-0`, non-finite numbers, symbols, functions, non-plain objects, and cycles).
 */
export function assertLosslessJson(value: unknown, path = "$"): void {
	const ancestors = new Set<object>();
	const visit = (current: unknown, at: string): void => {
		if (
			current === null ||
			typeof current === "boolean" ||
			typeof current === "string"
		) {
			return;
		}
		if (typeof current === "number") {
			if (!Number.isFinite(current) || Object.is(current, -0)) {
				throw new TypeError(`${at} is not a lossless JSON number`);
			}
			return;
		}
		if (typeof current !== "object") {
			throw new TypeError(`${at} has non-JSON type ${typeof current}`);
		}
		if (ancestors.has(current)) {
			throw new TypeError(`${at} contains a circular reference`);
		}
		ancestors.add(current);
		try {
			if (Array.isArray(current)) {
				if (
					Object.getPrototypeOf(current) !== Array.prototype ||
					Reflect.ownKeys(current).length !== current.length + 1
				) {
					throw new TypeError(`${at} is not a plain dense JSON array`);
				}
				for (let i = 0; i < current.length; i++) {
					visit(current[i], `${at}[${i}]`);
				}
				return;
			}
			const proto = Object.getPrototypeOf(current);
			if (proto !== Object.prototype && proto !== null) {
				throw new TypeError(`${at} is not a plain JSON object`);
			}
			for (const key of Reflect.ownKeys(current)) {
				if (typeof key !== "string") {
					throw new TypeError(`${at} has a symbol key`);
				}
				const descriptor = Object.getOwnPropertyDescriptor(current, key);
				if (descriptor?.enumerable) {
					visit((current as Record<string, unknown>)[key], `${at}.${key}`);
				}
			}
		} finally {
			ancestors.delete(current);
		}
	};
	visit(value, path);
}
