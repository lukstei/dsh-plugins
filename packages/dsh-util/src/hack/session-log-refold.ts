/**
 * @dsh-hack H-B3-4-session-log-refold
 * @kind capability-gap
 * @env host
 * @layer core
 * @detect typecheck
 * @gap the session runtime exposes no incremental state feed, so a projection must re-read and re-fold the whole raw log
 * @breaks if `snapshotEvents()` is removed or stops returning the append-ordered log
 * @removal-trigger upstream exposes an incremental session event feed or a projection subscription to plugins
 *
 * Reads the whole raw session log through the deprecated synchronous snapshot. The
 * session may hand back a fresh array on every call, so callers must not treat the
 * result's identity as stable. It deliberately does not fold: each consumer keeps its
 * own event semantics.
 */

/** The fields a fold reads from one raw session event. */
export interface SessionEventRecord {
	readonly type: string;
	readonly data?: unknown;
}

/** The one method the reader needs from a live session. */
export interface SessionLogSource {
	snapshotEvents(): readonly SessionEventRecord[];
}

/**
 * The full raw log of a session, append-ordered.
 *
 * Reads through `snapshotEvents()` on every call, so the result's identity is whatever
 * the session returns. `@throws` when it returns something other than an array, which
 * means the synchronous log contract changed.
 */
export function readSessionLog(
	source: SessionLogSource,
): readonly SessionEventRecord[] {
	const events = source.snapshotEvents();
	if (!Array.isArray(events)) {
		throw new Error("session log: snapshotEvents() returned no event array");
	}
	return events;
}
