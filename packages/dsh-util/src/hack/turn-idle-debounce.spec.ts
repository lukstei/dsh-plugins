import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createTurnIdleTracker,
	type TurnIdleTracker,
	type TurnIdleWatch,
} from "./turn-idle-debounce.ts";

const id = (value: string): SessionId => value as SessionId;

interface Harness {
	readonly tracker: TurnIdleTracker;
	readonly reported: SessionId[];
	readonly state: {
		subagents: Set<SessionId>;
		parentOf: Map<SessionId, SessionId>;
		active: Set<SessionId>;
		reportable: boolean;
		resumeDuringRead: SessionId | undefined;
	};
}

function harness(overrides: Partial<TurnIdleWatch> = {}): Harness {
	const state: Harness["state"] = {
		subagents: new Set(),
		parentOf: new Map(),
		active: new Set(),
		reportable: true,
		resumeDuringRead: undefined,
	};
	const reported: SessionId[] = [];
	let tracker: TurnIdleTracker | undefined;
	tracker = createTurnIdleTracker({
		debounceMs: 3000,
		isSubagent: (sessionId) => state.subagents.has(sessionId),
		parentOf: (sessionId) => state.parentOf.get(sessionId),
		hasActiveSubagents: (sessionId) => state.active.has(sessionId),
		shouldReport: async () => {
			if (state.resumeDuringRead !== undefined) {
				tracker?.running(state.resumeDuringRead);
			}
			return state.reportable;
		},
		report: (sessionId) => reported.push(sessionId),
		...overrides,
	});
	return { tracker, reported, state };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("createTurnIdleTracker", () => {
	it("reports a root settle once the debounce elapses", async () => {
		const { tracker, reported } = harness();
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(2999);
		expect(reported).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(reported).toEqual([id("root")]);
	});

	it("ignores a stop it did not see start", async () => {
		const { tracker, reported } = harness();
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("keeps the surface silent when the read says no", async () => {
		const { tracker, reported, state } = harness();
		state.reportable = false;
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("cancels a pending settle when the session runs again", async () => {
		const { tracker, reported } = harness();
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(2999);
		tracker.running(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([id("root")]);
	});

	it("cancels the parent's settle when a child starts", async () => {
		const { tracker, reported, state } = harness();
		state.subagents.add(id("child"));
		state.parentOf.set(id("child"), id("root"));
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		tracker.running(id("child"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("reports the parent when its last child stops", async () => {
		const { tracker, reported, state } = harness();
		state.subagents.add(id("child"));
		state.parentOf.set(id("child"), id("root"));
		tracker.running(id("child"));
		tracker.stopped(id("child"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([id("root")]);
	});

	it("leaves the parent's settle to the parent while it is running", async () => {
		const { tracker, reported, state } = harness();
		state.subagents.add(id("child"));
		state.parentOf.set(id("child"), id("root"));
		tracker.running(id("root"));
		tracker.running(id("child"));
		tracker.stopped(id("child"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([id("root")]);
	});

	it("does not arm a root that still has a running child", async () => {
		const { tracker, reported, state } = harness();
		state.active.add(id("root"));
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("does not report when a child starts before the settle fires", async () => {
		const { tracker, reported, state } = harness();
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		state.active.add(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("does not overwrite an armed parent timer for a second child", async () => {
		const { tracker, reported, state } = harness();
		state.subagents.add(id("a"));
		state.subagents.add(id("b"));
		state.parentOf.set(id("a"), id("root"));
		state.parentOf.set(id("b"), id("root"));
		tracker.running(id("a"));
		tracker.running(id("b"));
		tracker.stopped(id("a"));
		tracker.stopped(id("b"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([id("root")]);
	});

	it("re-checks idleness after the read and reports nothing if work resumed", async () => {
		const { tracker, reported, state } = harness();
		state.resumeDuringRead = id("root");
		tracker.running(id("root"));
		tracker.stopped(id("root"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("leaves a subagent without a parent alone", async () => {
		const { tracker, reported, state } = harness();
		state.subagents.add(id("child"));
		tracker.running(id("child"));
		tracker.stopped(id("child"));
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});

	it("cancels every pending settle on dispose", async () => {
		const { tracker, reported } = harness();
		tracker.running(id("one"));
		tracker.stopped(id("one"));
		tracker.running(id("two"));
		tracker.stopped(id("two"));
		tracker.dispose();
		tracker.dispose();
		await vi.advanceTimersByTimeAsync(3000);
		expect(reported).toEqual([]);
	});
});
