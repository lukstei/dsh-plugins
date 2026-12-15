import assert from "node:assert/strict";
import { MessageId, ToolCallId } from "@deepseek-ai/dsh-llm";
import { GIT_REVIEW_TOOL } from "@lukstei/dsh-util/review";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { test } from "vitest";
import { gitReviewDefinition, reviewWindowTitle } from "./review-turn.ts";

type TestEvent = Parameters<typeof gitReviewDefinition.match>[0];

const commit = {
	sha: "1234567890abcdef1234567890abcdef12345678",
	subject: "Reject outer shell evaluation",
	author: "Diff Test",
	date: "2026-11-17T09:00:00+01:00",
};

const scope: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo",
	ref: "refs/heads/feature/auth",
	base: { kind: "manual", ref: "refs/remotes/origin/main" },
	revision: { kind: "commit", commit },
};

const bare: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo",
	commit,
};

function event(value: { type: string; data: unknown }): TestEvent {
	return { seq: 1, time: 0, ...value } as never;
}

function turnStart(turn: number): TestEvent {
	return event({ type: "turn/start", data: { turn } });
}

function commandPresented(
	turn: number,
	callId: string,
	presented: unknown,
): TestEvent {
	return event({
		type: "command/run",
		data: {
			commandId: `git-review-${callId}`,
			name: "git-review",
			args: JSON.stringify({ turn, callId, scope: presented }),
			source: { kind: "user" },
		},
	});
}

function call(callId: string, name: string, args = "{}"): TestEvent {
	return event({
		type: "tool/call",
		data: {
			turn: 1,
			step: 1,
			callId: ToolCallId(callId),
			name,
			arguments: args,
		},
	});
}

function result(callId: string, isError: boolean, meta?: unknown): TestEvent {
	return event({
		type: "tool/result",
		data: {
			turn: 1,
			step: 1,
			message: {
				role: "tool",
				id: MessageId(`m-${callId}`),
				toolCallId: ToolCallId(callId),
				isError,
				source: { kind: "tool", callId: ToolCallId(callId) },
				content: [],
			},
			meta,
		},
	});
}

function start(turn: number) {
	return gitReviewDefinition.start(
		{} as never,
		{ event: turnStart(turn), role: "start", id: String(turn) } as never,
		{} as never,
	);
}

function update(
	state: ReturnType<typeof start>,
	next: TestEvent,
): ReturnType<typeof start> {
	const matched = gitReviewDefinition.match(next);
	if (matched === null) return state;
	return gitReviewDefinition.update(
		{ state } as never,
		{
			event: next,
			...matched,
		} as never,
	);
}

function location(state: ReturnType<typeof start>) {
	return gitReviewDefinition.buildLocationData?.(
		{ state } as never,
		"turn",
		null,
	);
}

test("builds the window title from the repository, branch, short sha and subject", () => {
	assert.equal(
		reviewWindowTitle(scope),
		"repo / feature/auth · 1234567 · Reject outer shell evaluation",
	);
	assert.equal(
		reviewWindowTitle(bare),
		"repo · 1234567 · Reject outer shell evaluation",
	);
	assert.equal(
		reviewWindowTitle({ ...bare, repository: "/" }),
		"/ · 1234567 · Reject outer shell evaluation",
	);
});

test("starts tracking on turn/start", () => {
	const state = start(3);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 3,
		key: "git-review",
		value: { reviews: [] },
	});
});

test("collects a review card from the persisted command", () => {
	const state = update(start(1), commandPresented(1, "c1", scope));
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [{ id: "c1", scope }] },
	});
});

test("collects a review card from a successful tool result", () => {
	const state = update(
		update(start(1), call("c1", GIT_REVIEW_TOOL)),
		result("c1", false, bare),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [{ id: "c1", scope: bare }] },
	});
});

test("keeps a failed call out of the cards", () => {
	const state = update(
		update(start(1), call("c1", GIT_REVIEW_TOOL)),
		result("c1", true, scope),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [] },
	});
});

test("ignores a result without a valid scope", () => {
	const state = update(
		update(start(1), call("c1", GIT_REVIEW_TOOL)),
		result("c1", false, { kind: "branch" }),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [] },
	});
});

test("deduplicates a review recorded as both command and tool result", () => {
	const state = update(
		update(
			update(start(1), call("c1", GIT_REVIEW_TOOL)),
			result("c1", false, scope),
		),
		commandPresented(1, "c1", scope),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [{ id: "c1", scope }] },
	});
});

test("preserves multiple presentations in call order", () => {
	const state = update(
		update(
			update(
				update(start(1), call("c1", GIT_REVIEW_TOOL)),
				result("c1", false, scope),
			),
			call("c2", GIT_REVIEW_TOOL),
		),
		result("c2", false, bare),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: {
			reviews: [
				{ id: "c1", scope },
				{ id: "c2", scope: bare },
			],
		},
	});
});

test("ignores calls to other tools", () => {
	const state = update(
		update(
			update(start(1), call("c1", GIT_REVIEW_TOOL)),
			result("c1", false, scope),
		),
		call("c2", "write"),
	);
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [{ id: "c1", scope }] },
	});
});

test("ignores results for calls it did not track", () => {
	const state = update(start(1), result("other", false, scope));
	assert.deepEqual(location(state), {
		kind: "turn",
		turn: 1,
		key: "git-review",
		value: { reviews: [] },
	});
});
