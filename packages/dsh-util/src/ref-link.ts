/**
 * The `dsh://ref` link contract: a phrase reference into the current session or
 * its handoff parents, with an optional role filter and exact session/seq hint.
 * A link is user-authored text, so parsing is the only boundary that restores
 * the branded ids; routing and resolution stay with the plugin.
 */
import type { SessionId, SessionSeq } from "@deepseek-ai/dsh-session/types";

/** A parsed `dsh://ref` target: a phrase to find, or an exact message to jump to. */
export interface RefLink {
	/** The phrase to locate; absent only when a direct session/seq target is given. */
	readonly query?: string;
	/** Restrict matches to messages of this role. */
	readonly role?: "user" | "assistant";
	/** Exact session of the direct jump target. */
	readonly sessionId?: SessionId;
	/** Exact message seq of the direct jump target. */
	readonly seq?: SessionSeq;
}

const SESSION_SEQ_PARAMETER = /^\d+$/;

/**
 * Parse a `dsh://ref` link and its rendered label text.
 * @param href - the anchor's resolved URL.
 * @param labelText - the anchor's visible label, used when `q` is absent or empty.
 * @returns the non-ref URL's `undefined`; empty queries without a valid direct
 * target also yield `undefined`, and malformed optional fields are dropped.
 */
export function parseRefLink(
	href: string,
	labelText: string,
): RefLink | undefined {
	const url = URL.parse(href);
	if (url === null || url.protocol !== "dsh:" || url.hostname !== "ref") {
		return undefined;
	}
	const explicit = url.searchParams.get("q");
	const query =
		explicit !== null && explicit.trim() !== ""
			? explicit.trim()
			: labelText.trim();
	const rawRole = url.searchParams.get("role");
	const role =
		rawRole === "user" || rawRole === "assistant" ? rawRole : undefined;
	const rawSession = url.searchParams.get("session");
	const rawSeq = url.searchParams.get("seq");
	const validSession =
		rawSession !== null && rawSession !== "" && !rawSession.includes("/");
	const parsedSeq =
		rawSeq !== null && SESSION_SEQ_PARAMETER.test(rawSeq)
			? Number(rawSeq)
			: Number.NaN;
	const validTarget =
		validSession && Number.isSafeInteger(parsedSeq) && parsedSeq >= 0;
	if (query === "" && !validTarget) return undefined;
	return {
		...(query === "" ? {} : { query }),
		...(role === undefined ? {} : { role }),
		...(validTarget
			? {
					sessionId: rawSession as SessionId,
					seq: parsedSeq as SessionSeq,
				}
			: {}),
	};
}
