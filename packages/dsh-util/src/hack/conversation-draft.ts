/**
 * @dsh-hack H-B2-1-conversation-draft
 * @kind private-surface
 * @env client
 * @layer core
 * @detect runtime-guard
 * @gap no persisted draft API addressable by session id
 * @breaks if the conversation store renames the `dsh.conversation.<id>` key or changes the draft value shape
 * @removal-trigger upstream exposes `ctx.conversation.drafts.set(sessionId, { prompt })`
 * @proposed `ctx.conversation.drafts.set(sessionId, { prompt })` that does not require the composer to be mounted
 *
 * Reads, writes and clears the prepared prompt kept in the conversation store's own
 * localStorage record. It owns the key convention, the seed record shape and the
 * "unreadable means no draft" rule so no caller parses or rewrites the private value.
 * It deliberately does not decide when to seed or clear: the choice stays at the call
 * site, and storage or quota failures stay silent there because the draft is an
 * enhancement, never a precondition.
 */

const DRAFT_KEY_PREFIX = "dsh.conversation.";

function draftKey(sessionId: string): string {
	return `${DRAFT_KEY_PREFIX}${sessionId}`;
}

/**
 * The parsed draft record, or `undefined` when the key is missing, the value is not JSON
 * or the JSON is not an object. A storage read failure is treated the same way.
 */
function readRecord(
	storage: Storage,
	sessionId: string,
): Record<string, unknown> | undefined {
	try {
		const stored = storage.getItem(draftKey(sessionId));
		if (stored === null) return undefined;
		const parsed: unknown = JSON.parse(stored);
		return typeof parsed === "object" && parsed !== null
			? (parsed as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * The stored draft text, in either shape the conversation store writes: a `draft` string
 * or a `draft.text` string. `undefined` covers a missing, unreadable or unexpected value;
 * the caller must treat that as "no draft" and never throw during render.
 */
export function readConversationDraft(
	storage: Storage,
	sessionId: string,
): string | undefined {
	const record = readRecord(storage, sessionId);
	if (record === undefined || !("draft" in record)) return undefined;
	const draft = record.draft;
	if (typeof draft === "string") return draft;
	if (typeof draft === "object" && draft !== null && "text" in draft) {
		const text = (draft as { readonly text?: unknown }).text;
		if (typeof text === "string") return text;
	}
	return undefined;
}

/**
 * Whether the record already holds a truthy draft, which is the exact condition that
 * blocks seeding a prepared prompt. An unreadable record reads as "no draft", so the
 * caller seeds instead of leaving the composer empty.
 */
export function hasConversationDraft(
	storage: Storage,
	sessionId: string,
): boolean {
	const record = readRecord(storage, sessionId);
	return record !== undefined && "draft" in record && Boolean(record.draft);
}

/**
 * Writes the seed record: the prepared prompt with the store's empty view fields.
 * Replaces the whole record, matching what the conversation store writes for a new
 * session. A storage failure is swallowed; the draft simply does not appear.
 */
export function writeConversationDraft(
	storage: Storage,
	sessionId: string,
	prompt: string,
): void {
	try {
		storage.setItem(
			draftKey(sessionId),
			JSON.stringify({ draft: prompt, view: null, viewRequest: null }),
		);
	} catch {
		// edge case: quota and private-mode failures must not surface in the render path
	}
}

/**
 * Empties the draft while keeping every other field of the record, which is what the
 * conversation store expects for a sent prompt. A missing or unreadable record is left
 * untouched, and a storage failure is swallowed.
 */
export function clearConversationDraft(
	storage: Storage,
	sessionId: string,
): void {
	const record = readRecord(storage, sessionId);
	if (record === undefined) return;
	try {
		storage.setItem(
			draftKey(sessionId),
			JSON.stringify({ ...record, draft: "" }),
		);
	} catch {
		// edge case: quota and private-mode failures must not surface in the render path
	}
}
