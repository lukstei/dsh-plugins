/**
 * The `dsh://sessions/{id}` link contract. A link is user-authored text, so parsing is
 * the only boundary that restores the branded session id.
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";

/** Session id of a `dsh://sessions/{id}` link, or `undefined` for any other URL. */
export function sessionLinkId(value: string): SessionId | undefined {
	const url = URL.parse(value);
	if (url === null || url.protocol !== "dsh:" || url.hostname !== "sessions") {
		return undefined;
	}
	const id = url.pathname.slice(1);
	// edge case: the id is user-authored URL text, so the brand is restored only
	// for a single non-empty path segment.
	return id === "" || id.includes("/") ? undefined : (id as SessionId);
}
