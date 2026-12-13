/**
 * @dsh-hack H-B2-10-turn-idle-debounce
 * @kind capability-gap
 * @env client
 * @layer core
 * @detect integration-test
 * @gap the client status stream settles to idle between turn steps, so `running: false` arrives before the turn has ended
 * @breaks if `api-session/status` stops toggling `running`, or running subagent rows stop being listed with a parent
 * @removal-trigger upstream emits a turn-settled signal that already includes subagent fan-in
 * @proposed separate turn-settled and task-settled events, both including subagent fan-in
 *
 * Owns the debounce that turns a burst of running/idle transitions into one settle
 * signal, including the subagent rule that a child's start cancels its parent's pending
 * stop. The caller supplies the reads and the notification, so no copy, delay or alert
 * kind is decided here.
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";

/** Everything the tracker needs from the surface that watches sessions. */
export interface TurnIdleWatch {
	/** How long an idle transition must hold before it counts as a settle. */
	readonly debounceMs: number;
	/** Whether the session is delegated work. */
	readonly isSubagent: (sessionId: SessionId) => boolean;
	/** The parent of a delegated session, when the hierarchy names one. */
	readonly parentOf: (sessionId: SessionId) => SessionId | undefined;
	/** Whether any child of the session is still running. */
	readonly hasActiveSubagents: (sessionId: SessionId) => boolean;
	/** Reads whether the settle is worth reporting; `false` keeps it silent. */
	readonly shouldReport: (sessionId: SessionId) => Promise<boolean>;
	/** Emits the surface's notification for a settled session. */
	readonly report: (sessionId: SessionId) => void;
}

/** The debounce handle a surface feeds from its status stream. */
export interface TurnIdleTracker {
	/** A session started running: cancel its pending settle and its parent's. */
	running(sessionId: SessionId): void;
	/** A session stopped running: arm the settle for it, or for its parent. */
	stopped(sessionId: SessionId): void;
	/** Cancels every pending settle without reporting; safe to call twice. */
	dispose(): void;
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Creates the tracker for one status listener.
 *
 * A stop is ignored unless the same tracker saw the matching start, a child's stop arms
 * its parent only when the parent is idle and has no active child, and a settle that is
 * overtaken by a new start or a new child reports nothing.
 */
export function createTurnIdleTracker(watch: TurnIdleWatch): TurnIdleTracker {
	const running = new Set<SessionId>();
	const timers = new Map<SessionId, Timer>();

	const clear = (sessionId: SessionId): void => {
		const timer = timers.get(sessionId);
		if (timer === undefined) return;
		clearTimeout(timer);
		timers.delete(sessionId);
	};

	const idle = (sessionId: SessionId): boolean =>
		!running.has(sessionId) && !watch.hasActiveSubagents(sessionId);

	const arm = (sessionId: SessionId): void => {
		if (!idle(sessionId) || timers.has(sessionId)) return;
		const timer = setTimeout(async () => {
			timers.delete(sessionId);
			if (!idle(sessionId)) return;
			const shouldReport = await watch.shouldReport(sessionId);
			if (shouldReport && idle(sessionId)) watch.report(sessionId);
		}, watch.debounceMs);
		timers.set(sessionId, timer);
	};

	return {
		running(sessionId) {
			clear(sessionId);
			running.add(sessionId);
			if (watch.isSubagent(sessionId)) {
				const parentId = watch.parentOf(sessionId);
				if (parentId !== undefined) clear(parentId);
			}
		},
		stopped(sessionId) {
			if (!running.delete(sessionId)) return;
			if (watch.isSubagent(sessionId)) {
				const parentId = watch.parentOf(sessionId);
				if (parentId !== undefined) arm(parentId);
				return;
			}
			arm(sessionId);
		},
		dispose() {
			for (const timer of timers.values()) clearTimeout(timer);
			timers.clear();
		},
	};
}
