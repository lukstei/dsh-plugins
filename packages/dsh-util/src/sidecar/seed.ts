/**
 * Purpose: The pure half of the handoff seed: the source session's card as the `sidecar-handoff` args.
 * Contract: Reads a session log, never writes one; the caller appends the `command/run` record.
 */

import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { SessionLogSnapshot } from "@deepseek-ai/dsh-session-query";
import { foldSidecarEvent, initialSidecarState } from "./state.ts";
import type { SidecarCard, SidecarCommit } from "./types.ts";

/**
 * Build the carried card of a handed-off session.
 * The record also tells the projection that the new session's first turn only reads the brief.
 * @param source - the log of the session that was handed off.
 * @returns the carried card as JSON, or `"null"` when the source session has no card.
 */
export function buildHandoffArgs(source: SessionLogSnapshot): string | null {
	const { card, commits } = source.events.reduce(
		foldSidecarEvent,
		initialSidecarState(source.session),
	);
	return JSON.stringify(
		card === null ? null : tagCarried(card, source.session.id, commits),
	);
}

/**
 * Tag every carried entry with the session it came from, so the client can open
 * that session and jump to the entry's turn. An entry that already names a
 * session keeps it: a chained handoff A→B→C must not relabel A's entries as B's.
 * The live block is carried with its session tag, so it shows unchanged and never merges
 * with a local turn; the source card's failure belongs to the source session only.
 * @param card - the source session's card.
 * @param source - the session the card was read from.
 * @param commits - the source's folded review commits, whose origin sessions sort first.
 * @returns the card with untagged entries and the live block tagged.
 */
function tagCarried(
	card: SidecarCard,
	source: SessionId,
	commits: readonly SidecarCommit[],
): SidecarCard {
	const tag = <T extends { readonly session?: string | undefined }>(
		entry: T,
	): T => (entry.session === undefined ? { ...entry, session: source } : entry);
	const { failures: _failures, ...history } = card;
	const carried = [
		...(history.sessionOrder ?? []),
		...history.timeline.flatMap(({ session }) =>
			session === undefined ? [] : [session],
		),
		...history.problems.flatMap(({ session }) =>
			session === undefined ? [] : [session],
		),
		source,
	];
	const known = new Set(carried);
	// A carried commit can name a session the card holds no entry for, e.g. a source
	// that presented commits before its first card existed; such an origin is older
	// than the sessions this card lists, so it sorts ahead of them.
	const origins = commits.flatMap(({ session }) =>
		session === undefined ? [] : [session],
	);
	return {
		...history,
		sessionOrder: [
			...new Set([
				...origins.filter((origin) => !known.has(origin)),
				...carried,
			]),
		],
		timeline: card.timeline.map(tag),
		problems: card.problems.map(tag),
		current:
			card.current === null
				? null
				: { ...card.current, session: card.current.session ?? source },
		error: null,
	};
}
