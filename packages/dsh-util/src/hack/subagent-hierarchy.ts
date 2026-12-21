/**
 * @dsh-hack H-B2-11-subagent-hierarchy
 * @kind capability-gap
 * @env client
 * @layer core
 * @detect integration-test
 * @gap the session controller keeps flat session maps and exposes no child list, so each surface rescans and re-walks `parentId` itself
 * @breaks if the session list stops publishing `origin`/`parentId` on child rows, or a child is not listed while it runs
 * @removal-trigger upstream exposes a subagent index (`sessions.getSubagents(parentId)`)
 *
 * Defines what the flat session list means for delegated work: which rows are subagents,
 * which are children, how to walk from a row to its ancestors, and which parents have a
 * running child. It owns no presentation and no alert: "show a pill", "stamp an alert" and
 * "suppress a notification" stay at the call sites.
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";

/** The hierarchy fields one session list row exposes. */
export interface SessionHierarchy {
	/** Coarse durable origin: `subagent` for delegated work, `side` for a continuation, `rewind` for a rewind. */
	readonly origin?: "subagent" | "side" | "rewind" | undefined;
	/** The session that started this one, when the row is a child. */
	readonly parentId?: SessionId | undefined;
	/** Host running state, a display fallback for rows outside the requested ids. */
	readonly running?: boolean | undefined;
}

/** True when the row is delegated work: its origin is `subagent`. */
export function isSubagent(summary: SessionHierarchy | undefined): boolean {
	return summary?.origin === "subagent";
}

/**
 * True when the row is a child session: a subagent or a row that names a parent.
 * A `side` continuation is a child but not a subagent.
 */
export function isChildSession(summary: SessionHierarchy | undefined): boolean {
	return summary?.origin === "subagent" || summary?.parentId !== undefined;
}

/**
 * The ids from `id` up to the root, nearest first, following `parentId` only while each
 * visited row is a subagent. `id` comes first and is included even when it is not a
 * subagent or not listed; a cycle, a missing parent or a non-subagent parent ends the walk.
 */
export function subagentChain(
	byId: Readonly<Record<string, SessionHierarchy | undefined>>,
	id: SessionId,
): SessionId[] {
	const chain: SessionId[] = [];
	const seen = new Set<SessionId>();
	let cursor: SessionId | undefined = id;
	while (cursor !== undefined) {
		if (seen.has(cursor)) break;
		seen.add(cursor);
		const summary: SessionHierarchy | undefined = byId[cursor];
		if (summary === undefined) break;
		chain.push(cursor);
		if (!isSubagent(summary)) break;
		cursor = summary.parentId;
	}
	return chain;
}

/**
 * The ancestors that have a running subagent below them. When `statuses` is provided,
 * an entry's `running` flag takes precedence over the list row's `running` fallback
 * (upstream hardcodes unretained subagent catalog rows to `running: false`).
 * A child whose row is not listed yet cannot be counted, so its parent may look idle
 * for one update.
 */
export function activeSubagentParentIds(
	byId: Readonly<Record<string, SessionHierarchy | undefined>>,
	statuses?: ReadonlyMap<SessionId, { readonly running?: boolean | undefined }>,
): Set<SessionId> {
	const parents = new Set<SessionId>();
	for (const id in byId) {
		if (!Object.hasOwn(byId, id)) continue;
		const summary = byId[id];
		if (!isSubagent(summary) || summary?.parentId === undefined) continue;
		const statusRunning = statuses?.get(id as SessionId)?.running;
		const isRunning =
			statusRunning !== undefined ? statusRunning : summary.running === true;
		if (!isRunning) continue;
		// Add parentId directly even when the parent row is not listed in byId.
		parents.add(summary.parentId);
		for (const ancestorId of subagentChain(byId, id as SessionId).slice(1)) {
			parents.add(ancestorId);
		}
	}
	return parents;
}
