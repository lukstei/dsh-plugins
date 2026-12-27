import { Context } from "@deepseek-ai/cordis";
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionStatus } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, expect, test, vi } from "vitest";
import { countInProgressSessions } from "./badge.ts";
import * as plugin from "./index.ts";

afterEach(() => vi.unstubAllGlobals());

const sid = (id: string): SessionId => id as SessionId;

function session(
	id: SessionId,
	overrides: Partial<SessionSummary> = {},
): SessionSummary {
	return {
		id,
		displayTitle: id,
		running: false,
		retainedBy: {},
		blank: false,
		updatedAt: 0,
		...overrides,
	};
}

function status(overrides: Partial<SessionStatus> = {}): SessionStatus {
	return {
		running: false,
		pendingInteraction: undefined,
		completionUnread: false,
		completionFailed: false,
		...overrides,
	};
}

function listState(
	ids: readonly SessionId[],
	rows: readonly SessionSummary[],
): Pick<SessionListState, "ids" | "byId"> {
	return {
		ids: [...ids],
		byId: Object.fromEntries(rows.map((row) => [row.id, row])),
	};
}

test("counts running top-level sessions and skips waiting and child sessions", () => {
	const running = sid("running");
	const waiting = sid("waiting");
	const parent = sid("parent");
	const child = sid("child");
	const statusOnly = sid("status-only");
	const list = listState(
		[running, waiting, parent, child],
		[
			session(running),
			session(waiting),
			session(parent),
			session(child, { origin: "subagent", parentId: parent }),
		],
	);
	const statuses = new Map<SessionId, SessionStatus>([
		[running, status({ running: true })],
		[
			waiting,
			status({
				running: true,
				pendingInteraction: {
					key: "q-1",
					kind: "question",
					sessionId: waiting,
				},
			}),
		],
		[child, status({ running: true })],
		[statusOnly, status({ running: true })],
	]);

	expect(countInProgressSessions(list, statuses)).toBe(3);
});

test("does not count an idle parent while its unretained subagent is waiting on the user", () => {
	const parent = sid("parent");
	const child = sid("child");
	const list = listState(
		[parent],
		[
			session(parent),
			session(child, { origin: "subagent", parentId: parent, running: false }),
		],
	);
	const statuses = new Map<SessionId, SessionStatus>([
		[parent, status()],
		[
			child,
			status({
				running: true,
				pendingInteraction: {
					key: "perm-1",
					kind: "approval",
					sessionId: child,
				},
			}),
		],
	]);

	expect(countInProgressSessions(list, statuses)).toBe(0);
});

test("counts a parent once while its subagent is active and falls back to session state", () => {
	const parent = sid("parent");
	const child = sid("child");
	const fallback = sid("fallback");
	const stopped = sid("stopped");
	const list = listState(
		[parent, child, fallback, stopped],
		[
			session(parent),
			session(child, { origin: "subagent", parentId: parent, running: true }),
			session(fallback, { running: true }),
			session(stopped, { running: true }),
		],
	);
	const statuses = new Map<SessionId, SessionStatus>([
		[parent, status()],
		[child, status({ running: true })],
		[fallback, status({ running: undefined })],
		[stopped, status({ running: false })],
	]);

	expect(countInProgressSessions(list, statuses)).toBe(2);
});

test("checks isSubagent only for active non-waiting sessions", () => {
	const idle = sid("idle");
	const waiting = sid("waiting");
	const running = sid("running");
	const runningSubagent = sid("running-subagent");
	const list = listState(
		[idle, waiting, running, runningSubagent],
		[
			session(idle),
			session(waiting),
			session(running),
			session(runningSubagent),
		],
	);
	const statuses = new Map<SessionId, SessionStatus>([
		[
			waiting,
			status({
				running: true,
				pendingInteraction: {
					key: "q-1",
					kind: "question",
					sessionId: waiting,
				},
			}),
		],
		[running, status({ running: true })],
		[runningSubagent, status({ running: true })],
	]);
	const isSubagent = vi.fn((id: SessionId) => id === runningSubagent);

	expect(countInProgressSessions(list, statuses, isSubagent)).toBe(1);
	expect(isSubagent.mock.calls.map(([id]) => id)).toEqual([
		running,
		runningSubagent,
	]);
});

test("preserves parent counting and candidate-union semantics for byId-only and orphan rows", () => {
	const parent = sid("parent");
	const byIdOnlyChild = sid("byid-only-child");
	const orphanChild = sid("orphan-child");
	const missingParent = sid("missing-parent");
	const statusAndById = sid("status-and-byid");

	// Running subagent present only in byId still keeps its listed parent counted.
	expect(
		countInProgressSessions(
			listState(
				[parent],
				[
					session(parent),
					session(byIdOnlyChild, {
						origin: "subagent",
						parentId: parent,
						running: true,
					}),
				],
			),
			new Map(),
		),
	).toBe(1);

	// Orphan child whose parent is absent from ids, byId, and statuses does not invent a parent count.
	expect(
		countInProgressSessions(
			listState(
				[orphanChild],
				[
					session(orphanChild, {
						origin: "subagent",
						parentId: missingParent,
						running: true,
					}),
				],
			),
			new Map(),
		),
	).toBe(0);

	// Status entry present in byId but absent from ids is still evaluated for custom isSubagent predicates.
	const statuses = new Map<SessionId, SessionStatus>([
		[statusAndById, status({ running: true })],
	]);
	const isSubagent = vi.fn(() => false);
	expect(
		countInProgressSessions(
			listState([], [session(statusAndById)]),
			statuses,
			isSubagent,
		),
	).toBe(1);
	expect(isSubagent).toHaveBeenCalledWith(statusAndById);
});

test("sets the app badge to in-progress sessions, avoids duplicates, and clears on dispose", async () => {
	const setAppBadge = vi.fn(() => Promise.resolve());
	const clearAppBadge = vi.fn(() => Promise.resolve());
	vi.stubGlobal("navigator", { setAppBadge, clearAppBadge });
	vi.stubGlobal("window", {
		addEventListener: () => {},
		removeEventListener: () => {},
	});
	const first = sid("first");
	const second = sid("second");
	let list = listState([], []);
	let statuses = new Map<SessionId, SessionStatus>();
	const listListeners = new Set<() => void>();
	const statusListeners = new Set<() => void>();
	const ctx = new Context();
	ctx.provide("remote", { $on: () => () => {} });
	ctx.provide("remote:session", {});
	const sessions = {
		subagentAddress: () => undefined,
		list: {
			getSnapshot: () => list,
			subscribe: (fn: () => void) => {
				listListeners.add(fn);
				return () => listListeners.delete(fn);
			},
		},
	};
	ctx.provide("sessions", sessions);
	const sessionStatus = {
		getSnapshot: () => statuses,
		subscribe: (fn: () => void) => {
			statusListeners.add(fn);
			return () => statusListeners.delete(fn);
		},
	};
	ctx.provide("uiSession", { sessionStatus });
	ctx.provide("uiSession:sessionStatus", sessionStatus);
	ctx.provide("uiWorkspace", { openSession: vi.fn() });
	const fiber = ctx.plugin(plugin);
	await fiber.await();

	// edge case: the icon can still carry a number from the previous run
	expect(clearAppBadge).toHaveBeenCalledOnce();
	clearAppBadge.mockClear();

	list = listState([first], [session(first)]);
	statuses = new Map([[first, status({ running: true })]]);
	for (const fn of listListeners) fn();
	expect(setAppBadge).toHaveBeenLastCalledWith(1);

	clearAppBadge.mockClear();
	statuses = new Map([
		[
			first,
			status({
				running: true,
				pendingInteraction: {
					key: "plan-1",
					kind: "plan-review",
					sessionId: first,
				},
			}),
		],
	]);
	for (const fn of statusListeners) fn();
	expect(clearAppBadge).toHaveBeenCalled();

	list = listState([first, second], [session(first), session(second)]);
	statuses = new Map([
		[first, status()],
		[second, status({ running: true })],
	]);
	for (const fn of listListeners) fn();
	expect(setAppBadge).toHaveBeenLastCalledWith(1);

	setAppBadge.mockClear();
	for (const fn of statusListeners) fn();
	expect(setAppBadge).not.toHaveBeenCalled();

	await fiber.dispose();
	expect(clearAppBadge).toHaveBeenCalled();
});
