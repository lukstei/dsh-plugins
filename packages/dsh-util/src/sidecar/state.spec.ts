import type { CommandId } from "@deepseek-ai/dsh-commands";
import type { ContentBlock, MessageId } from "@deepseek-ai/dsh-llm";
import type {
	SessionEvent,
	SessionEventMap,
	SessionEventType,
	SessionHeader,
} from "@deepseek-ai/dsh-session/types";
import {
	SESSION_FORMAT_VERSION,
	type SessionId,
	type SessionSeq,
} from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import { gitReviewArgs } from "../hack/git-review-record.ts";
import { assertLosslessJson } from "../json.ts";
import type { PresentedReviewScope } from "../types.ts";
import { foldSidecarEvent, initialSidecarState } from "./state.ts";
import type { SidecarState } from "./types.ts";

const header: SessionHeader = {
	version: SESSION_FORMAT_VERSION,
	id: "s1" as SessionId,
	createdAt: 1,
	isSeeded: false,
	cwd: "/work",
};

/** Test double: the fold reads only `type`, `time`, and `data`. */
function event<T extends SessionEventType>(
	type: T,
	data: SessionEventMap[T],
	time = 10,
	seq = 0,
): SessionEvent {
	return { type, seq: seq as SessionSeq, time, data } as SessionEvent;
}

function userMessage(
	text: string,
	source: "user" | "system-prompt" = "user",
): SessionEventMap["user/message"] {
	return {
		id: "m1" as MessageId,
		role: "user",
		content: [{ type: "text", text }],
		source: source === "user" ? { kind: "user" } : { kind: "system-prompt" },
	};
}

function handoffMessage(text: string): SessionEventMap["user/message"] {
	return {
		id: "m1" as MessageId,
		role: "user",
		content: [{ type: "text", text }],
		// Test data: a producer-owned source from a package outside this type program.
		source: {
			kind: "handoff",
			form: "notice",
			summary: "Handoff brief from session s0",
			parentSessionId: "s0",
		} as unknown as SessionEventMap["user/message"]["source"],
	};
}

function assistantMessage(
	turn: number,
	content: ContentBlock[],
): SessionEventMap["assistant/message"] {
	return {
		turn,
		step: 1,
		message: {
			id: "a1" as MessageId,
			role: "assistant",
			content,
			source: { kind: "model", provider: "p", model: "m" },
		},
		stream: [],
	};
}

function requestHeader(
	provider: string,
	model: string,
): SessionEventMap["request/header"] {
	return { header: { config: { provider, model } }, reason: "change" };
}

function sidecarCommand(
	patch: unknown,
	time = 50,
	commandId = "c1",
): SessionEvent {
	return event(
		"command/run",
		{
			commandId: commandId as CommandId,
			name: "sidecar",
			args: JSON.stringify(patch),
			source: { kind: "user" },
		},
		time,
	);
}

function handoffCommand(card: unknown, time = 60): SessionEvent {
	return event(
		"command/run",
		{
			commandId: "handoff-1" as CommandId,
			name: "sidecar-handoff",
			args: JSON.stringify(card),
			source: { kind: "user" },
		},
		time,
	);
}

const carriedCard = {
	timeline: [
		{ kind: "goal", turn: 3, text: "Ship the sidecar", session: "s0" },
		{ kind: "ask", turn: 4, text: "Add the tests", session: "s0" },
	],
	language: "en",
	problems: [
		{
			id: "c1:problem:0",
			text: "Docs lag",
			turn: 3,
			session: "s0",
			goalTurn: 3,
			resolvedTurn: 4,
		},
	],
	current: {
		turn: 4,
		instruction: { text: "Ship it" },
		outcome: { text: "Shipped" },
	},
	error: "the model was unavailable",
	updatedAt: 40,
};

const emptyCard = {
	timeline: [],
	language: null,
	problems: [],
	current: null,
	error: null,
	updatedAt: 50,
};

/** A presented review scope the writer would have resolved for one commit. */
const reviewScope: PresentedReviewScope = {
	kind: "commit",
	repository: "/work",
	commit: {
		sha: "a".repeat(40),
		subject: "Ship the card",
		author: "Ann",
		date: "2026-01-01T00:00:00Z",
	},
};

function reviewCommand(
	turn: number,
	callId = "r1",
	scope: PresentedReviewScope = reviewScope,
	time = 70,
	origin?: { session: string; turn: number },
): SessionEvent {
	return event(
		"command/run",
		{
			commandId: `git-review-${callId}` as CommandId,
			name: "git-review",
			args: gitReviewArgs(turn, callId, scope, origin),
			source: { kind: "user" },
		},
		time,
	);
}

function fold(
	events: readonly SessionEvent[],
	start: SidecarState = initialSidecarState(header),
): SidecarState {
	assertLosslessJson(start);
	return events.reduce((state, next) => {
		const updated = foldSidecarEvent(state, next);
		assertLosslessJson(updated);
		return updated;
	}, start);
}

/** One goal plus a question and a problem, the shape most patch tests start from. */
function goalCard(events: readonly SessionEvent[] = []): SidecarState {
	return fold([
		event("turn/start", { turn: 1 }),
		sidecarCommand({
			turn: 1,
			goalChange: { action: "set", text: "Ship the sidecar" },
		}),
		...events,
	]);
}

describe("initial state", () => {
	it("copies the header cwd and starts empty", () => {
		expect(initialSidecarState(header)).toEqual({
			card: null,
			exchanges: [],
			routes: [],
			commits: [],
			cwd: "/work",
			handoff: false,
		});
	});

	it("stores no cwd when the header has none", () => {
		const { cwd: _, ...withoutCwd } = header;
		expect(initialSidecarState(withoutCwd).cwd).toBeNull();
	});
});

describe("exchanges", () => {
	it("opens an exchange per turn and keeps the last five", () => {
		const state = fold(
			[1, 2, 3, 4, 5, 6].map((turn) => event("turn/start", { turn })),
		);
		expect(state.exchanges.map((exchange) => exchange.turn)).toEqual([
			2, 3, 4, 5, 6,
		]);
	});

	it("appends human messages to the open exchange", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage("first")),
			event("user/message", userMessage("second")),
		]);
		expect(state.exchanges).toEqual([
			{ turn: 1, revision: 0, user: ["first", "second"], agent: null },
		]);
	});

	it("keeps only the last five human messages of a turn", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			...[1, 2, 3, 4, 5, 6, 7].map((n) =>
				event("user/message", userMessage(`steer ${n}`)),
			),
		]);
		expect(state.exchanges[0].user).toEqual(
			[3, 4, 5, 6, 7].map((n) => `steer ${n}`),
		);
	});

	it("ignores messages from other producers", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage("injected", "system-prompt")),
		]);
		expect(state.exchanges[0].user).toEqual([]);
	});

	it("drops a message with no open exchange", () => {
		const state = fold([event("user/message", userMessage("orphan"))]);
		expect(state.exchanges).toEqual([]);
	});

	it("drops a human message with no visible text", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage("   ")),
		]);
		expect(state.exchanges[0].user).toEqual([]);
	});

	it("caps stored user text at the first 500 and last 1500 characters", () => {
		const text = `${"a".repeat(600)}${"b".repeat(1_600)}`;
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage(text)),
		]);
		const stored = state.exchanges[0].user[0];
		expect(stored).toHaveLength(2_000);
		expect(stored).toBe(`${"a".repeat(500)}${"b".repeat(1_500)}`);
	});
});

describe("assistant messages", () => {
	it("stores visible assistant text only", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("assistant/message", {
				...assistantMessage(1, [
					{ type: "reasoning", text: "thinking" },
					{ type: "text", text: "working on it" },
					{
						type: "tool-call",
						id: "call-1" as never,
						name: "read",
						arguments: "{}",
					},
				]),
			}),
		]);
		expect(state.exchanges[0].agent).toBe("working on it");
	});

	it("keeps the previous agent text when the new message has no text", () => {
		const first = fold([
			event("turn/start", { turn: 1 }),
			event(
				"assistant/message",
				assistantMessage(1, [{ type: "text", text: "one" }]),
			),
		]);
		const second = foldSidecarEvent(
			first,
			event(
				"assistant/message",
				assistantMessage(1, [{ type: "reasoning", text: "two" }]),
			),
		);
		expect(second).toBe(first);
	});

	it("keeps the state when the same assistant text arrives again", () => {
		const first = fold([
			event("turn/start", { turn: 1 }),
			event(
				"assistant/message",
				assistantMessage(1, [{ type: "text", text: "same" }]),
			),
		]);
		expect(
			foldSidecarEvent(
				first,
				event(
					"assistant/message",
					assistantMessage(1, [{ type: "text", text: "same" }]),
				),
			),
		).toBe(first);
	});

	it("ignores an assistant message of another turn", () => {
		const state = fold([event("turn/start", { turn: 1 })]);
		expect(
			foldSidecarEvent(
				state,
				event(
					"assistant/message",
					assistantMessage(2, [{ type: "text", text: "other" }]),
				),
			),
		).toBe(state);
	});

	it("ignores an assistant message with no open exchange", () => {
		const state = initialSidecarState(header);
		expect(
			foldSidecarEvent(
				state,
				event(
					"assistant/message",
					assistantMessage(1, [{ type: "text", text: "orphan" }]),
				),
			),
		).toBe(state);
	});
});

describe("routes", () => {
	it("collects every provider/model once", () => {
		const state = fold([
			event("request/header", requestHeader("p", "m")),
			event("request/header", requestHeader("p", "m")),
			event("request/header", requestHeader("q", "m-2")),
		]);
		expect(state.routes).toEqual(["p/m", "q/m-2"]);
	});
});

describe("unfolded events", () => {
	it("returns the same state for an event type the sidecar does not fold", () => {
		const start = initialSidecarState(header);
		expect(
			foldSidecarEvent(
				start,
				event("turn/end", { turn: 1, reason: { kind: "completed" } }),
			),
		).toBe(start);
	});
});

describe("handoff seed", () => {
	it("carries the card with the turns and sessions the seed recorded", () => {
		const state = fold([handoffCommand(carriedCard)]);
		expect(state.handoff).toBe(true);
		expect(state.card).toEqual(carriedCard);
	});

	it("keeps the session's own entries after the carried timeline", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 2 }),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "replace", text: "Tune the carried card" },
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship the sidecar",
			"Add the tests",
			"Tune the carried card",
		]);
	});

	it("does not replace a carried ask with a local ask of the same turn", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 4 }),
			sidecarCommand({
				turn: 4,
				questions: [{ turn: 4, text: "Add the tests here" }],
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship the sidecar",
			"Add the tests",
			"Add the tests here",
		]);
	});

	it("renumbers a seed written before entries carried their session", () => {
		const legacySeed = {
			timeline: [
				{ kind: "goal", turn: 3, text: "Ship the sidecar" },
				{ kind: "ask", turn: 4, text: "Add the tests" },
			],
			language: null,
			steps: [],
			problems: [{ id: "legacy:problem", text: "Unknown source", turn: 3 }],
			updatedAt: 40,
		};
		const state = fold([
			handoffCommand(legacySeed),
			event("turn/start", { turn: 2 }),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "replace", text: "Tune the carried card" },
			}),
		]);

		expect(state.card?.timeline.map(({ turn }) => turn)).toEqual([-2, -1, 2]);
		expect(state.card?.problems).toMatchObject([
			{ id: "legacy:problem", unlocated: true },
		]);
		expect(state.card?.current).toBeNull();
		expect(state.card?.error).toBeNull();
	});

	it("records the goal's session on a problem added under a carried goal", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 2 }),
			sidecarCommand({ turn: 2, addProblems: ["Checks are flaky"] }),
		]);
		// The carried goal is still the newest one, so the problem belongs to session s0.
		expect(state.card?.problems.at(-1)).toEqual({
			id: "c1:problem:0",
			text: "Checks are flaky",
			turn: 2,
			at: 50,
			goalTurn: 3,
			goalSession: "s0",
		});
	});

	it("keeps a seed whose problems already name their source session", () => {
		const seed = {
			timeline: [{ kind: "goal", turn: 7, text: "Ship it" }],
			language: null,
			problems: [
				{ id: "x:problem:0", text: "Docs lag", turn: 7, session: "s0" },
			],
			updatedAt: 1,
		};
		const state = fold([handoffCommand(seed)]);
		expect(state.card?.timeline.map(({ turn }) => turn)).toEqual([7]);
	});

	it("marks a session whose source had no card", () => {
		const state = fold([handoffCommand(null)]);
		expect(state.handoff).toBe(true);
		expect(state.card).toBeNull();
	});

	it("ignores a seed with broken arguments", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "handoff-1" as CommandId,
				name: "sidecar-handoff",
				args: "not-json",
				source: { kind: "user" },
			}),
		);
		expect(state).toBe(start);
	});

	it("drops the brief turn and leaves no trace of it in the state", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 1 }),
			event(
				"user/message",
				userMessage("The handoff brief for session s2 is at /work/HANDOFF.md."),
			),
			event(
				"assistant/message",
				assistantMessage(1, [
					{ type: "text", text: "**Goal:** Ship the sidecar" },
				]),
			),
		]);
		expect(state.exchanges).toEqual([]);
		expect(state.card).toEqual(carriedCard);
	});

	it("drops a handoff-sourced brief turn and leaves no trace of it in the state", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 1 }),
			event(
				"user/message",
				handoffMessage("Read the [handoff brief](/work/HANDOFF.md)."),
			),
			event(
				"assistant/message",
				assistantMessage(1, [
					{ type: "text", text: "**Goal:** Ship the sidecar" },
				]),
			),
		]);
		expect(state.exchanges).toEqual([]);
		expect(state.card).toEqual(carriedCard);
	});

	it("ignores a handoff-sourced message outside the seeded brief turn", () => {
		const unseeded = fold([event("turn/start", { turn: 1 })]);
		expect(
			foldSidecarEvent(
				unseeded,
				event("user/message", handoffMessage("Read the brief.")),
			),
		).toBe(unseeded);
		const later = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 2 }),
		]);
		expect(
			foldSidecarEvent(
				later,
				event("user/message", handoffMessage("Read the brief.")),
			),
		).toBe(later);
	});

	it("summarizes the turns after the brief turn", () => {
		const state = fold([
			handoffCommand(carriedCard),
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage("The handoff brief for session s2.")),
			event("turn/start", { turn: 2 }),
			event("user/message", userMessage("Continue with the tests")),
			event(
				"assistant/message",
				assistantMessage(2, [{ type: "text", text: "Adding them now." }]),
			),
		]);
		expect(state.exchanges).toEqual([
			{
				turn: 2,
				revision: 0,
				user: ["Continue with the tests"],
				agent: "Adding them now.",
			},
		]);
	});

	it("leaves a session that was not handed off alone", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			event("user/message", userMessage("The handoff brief for session s2.")),
		]);
		expect(state.exchanges).toEqual([
			{
				turn: 1,
				revision: 0,
				user: ["The handoff brief for session s2."],
				agent: null,
			},
		]);
	});
});

describe("command records", () => {
	it("retains scoped failures until a matching summary succeeds", () => {
		const identity = { turn: 1, revision: 2 };
		const pending = fold([
			sidecarCommand({ ...identity, requestStarted: true }),
		]);
		expect(pending.card).toBeNull();
		expect(pending.pendingRequest).toEqual(identity);
		const badRequest = fold(
			[
				sidecarCommand({
					...identity,
					mode: "instruction",
					updateError: "Request failed",
				}),
			],
			pending,
		);
		expect(badRequest.card?.updatedAt).toBe(0);
		const badOutcome = fold(
			[
				sidecarCommand({
					...identity,
					mode: "turn-end",
					updateError: "Outcome failed",
				}),
			],
			badRequest,
		);
		const outcome = fold(
			[
				sidecarCommand({
					...identity,
					mode: "turn-end",
					setOutcome: { text: "Done" },
				}),
			],
			badOutcome,
		);
		expect(outcome.card?.failures).toEqual({
			...identity,
			instruction: "Request failed",
		});
		expect(outcome.card?.current).toMatchObject({
			outcomeRevision: 2,
			instruction: null,
		});
		expect(outcome.card?.updatedAt).toBe(50);
		const request = fold(
			[
				sidecarCommand({
					...identity,
					mode: "instruction",
					setInstruction: { text: "Ask" },
				}),
			],
			outcome,
		);
		expect(request.card?.failures).toBeUndefined();
		expect(request.card?.current).toMatchObject({
			instructionRevision: 2,
			outcome: { text: "Done" },
		});
	});

	it("does not copy a previous revision's failure to a newer request", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				revision: 2,
				mode: "instruction",
				updateError: "Stale",
			}),
			sidecarCommand({
				turn: 1,
				revision: 3,
				mode: "turn-end",
				setOutcome: { text: "Done" },
			}),
		]);
		expect(state.card?.failures).toBeUndefined();
	});

	it("remembers the outcome call of a finished turn", () => {
		const identity = { turn: 4, revision: 9 };
		const pending = fold([
			sidecarCommand({ ...identity, outcomeStarted: true }),
		]);
		expect(pending.pendingOutcome).toEqual(identity);
		expect(pending.pendingRequest).toBeUndefined();
	});

	it("settles the marker of a call that yielded no patch without a failure", () => {
		const identity = { turn: 4, revision: 9 };
		const state = fold([
			sidecarCommand({ ...identity, requestStarted: true }),
			sidecarCommand({ ...identity, outcomeStarted: true }),
			sidecarCommand({ ...identity, mode: "instruction", noUpdate: "no-call" }),
		]);
		expect(state.pendingRequest).toBeUndefined();
		expect(Object.hasOwn(state, "pendingRequest")).toBe(false);
		expect(state.pendingOutcome).toEqual(identity);
		expect(state.card).toBeNull();
		const settled = fold([
			sidecarCommand({ ...identity, outcomeStarted: true }),
			sidecarCommand({ ...identity, mode: "turn-end", noUpdate: "rejected" }),
		]);
		expect(settled.pendingOutcome).toBeUndefined();
		expect(Object.hasOwn(settled, "pendingOutcome")).toBe(false);
	});

	it("applies a patch and stamps the event time", () => {
		const state = fold([
			sidecarCommand(
				{
					goalChange: { action: "set", text: "Ship the sidecar" },
					setInstruction: {
						text: "Add the panel",
					},
				},
				50,
			),
		]);
		expect(state.card).toEqual({
			...emptyCard,
			timeline: [{ kind: "goal", turn: 0, text: "Ship the sidecar", at: 50 }],
			current: {
				turn: 0,
				instruction: {
					text: "Add the panel",
				},
				outcome: null,
			},
		});
	});

	it("ignores a second set because the card already has a goal", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
			}),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "set", text: "Ship the other thing" },
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual(["Ship it"]);
	});

	it("renames the newest local goal in place and keeps its turn", () => {
		const state = goalCard([
			sidecarCommand(
				{
					turn: 3,
					goalChange: { action: "rename", text: "Ship the sidecar card" },
				},
				90,
			),
		]);
		expect(state.card?.timeline).toEqual([
			{ kind: "goal", turn: 1, text: "Ship the sidecar card", at: 50 },
		]);
	});

	it("renames a carried goal in place and keeps its session", () => {
		const state = fold([
			handoffCommand(carriedCard),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "rename", text: "Ship the sidecar card" },
			}),
		]);
		expect(state.card?.timeline[0]).toEqual({
			kind: "goal",
			turn: 3,
			text: "Ship the sidecar card",
			session: "s0",
		});
	});

	it("renames nothing when the card has no goal", () => {
		const state = fold([
			sidecarCommand({
				turn: 2,
				goalChange: { action: "rename", text: "Ship it" },
			}),
		]);
		expect(state.card).toEqual(emptyCard);
	});

	it("appends a second goal on replace", () => {
		const state = goalCard([
			sidecarCommand({
				turn: 3,
				goalChange: { action: "replace", text: "Verify the sidecar" },
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship the sidecar",
			"Verify the sidecar",
		]);
	});

	it("resumes an earlier goal by its exact text", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
			}),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "replace", text: "Verify it" },
			}),
			sidecarCommand({
				turn: 3,
				goalChange: { action: "resume", goal: "Ship it" },
			}),
		]);
		expect(state.card?.timeline.map(({ text, turn }) => [text, turn])).toEqual([
			["Ship it", 1],
			["Verify it", 2],
			["Ship it", 3],
		]);
	});

	it("ignores a resume of text no earlier goal carries", () => {
		const noGoal = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "resume", goal: "Ship it" },
			}),
		]);
		expect(noGoal.card?.timeline).toEqual([]);

		const oneGoal = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
			}),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "resume", goal: "Ship it" },
			}),
		]);
		expect(oneGoal.card?.timeline).toHaveLength(1);

		const unknown = goalCard([
			sidecarCommand({
				turn: 2,
				goalChange: { action: "replace", text: "Verify it" },
			}),
			sidecarCommand({
				turn: 3,
				goalChange: { action: "resume", goal: "Nope" },
			}),
		]);
		expect(unknown.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship the sidecar",
			"Verify it",
		]);
	});

	it("ignores a resume of the newest goal after a return made its text earlier", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
			}),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "replace", text: "Verify it" },
			}),
			sidecarCommand({
				turn: 3,
				goalChange: { action: "resume", goal: "Ship it" },
			}),
			sidecarCommand({
				turn: 4,
				goalChange: { action: "resume", goal: "Ship it" },
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship it",
			"Verify it",
			"Ship it",
		]);
	});

	it("keeps a goal and a question that share a turn", () => {
		const state = fold([
			event("turn/start", { turn: 2 }),
			sidecarCommand({
				goalChange: { action: "set", text: "Ship it" },
				questions: [{ turn: 2, text: "Which ship?" }],
			}),
		]);
		expect(state.card?.timeline).toEqual([
			{ kind: "goal", turn: 2, text: "Ship it", at: 50 },
			{ kind: "ask", turn: 2, text: "Which ship?", at: 50 },
		]);
	});

	it("replaces a question of the same turn and keeps the timeline order", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
			}),
			sidecarCommand({
				turn: 2,
				questions: [{ turn: 2, text: "First question" }],
			}),
			sidecarCommand({
				turn: 3,
				goalChange: { action: "replace", text: "Verify it" },
			}),
			sidecarCommand({
				turn: 4,
				questions: [
					{ turn: 2, text: "Revised question" },
					{ turn: 4, text: "Check outputs" },
				],
			}),
		]);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual([
			"Ship it",
			"Revised question",
			"Verify it",
			"Check outputs",
		]);
	});

	it("stamps a replacement or resumed goal and keeps a replaced question's time", () => {
		const state = fold([
			sidecarCommand(
				{
					turn: 1,
					goalChange: { action: "set", text: "Ship it" },
					questions: [{ turn: 1, text: "First question" }],
				},
				10,
			),
			sidecarCommand(
				{
					turn: 2,
					goalChange: { action: "replace", text: "Verify it" },
					questions: [{ turn: 1, text: "Revised question" }],
				},
				20,
			),
			sidecarCommand(
				{
					turn: 3,
					goalChange: { action: "resume", goal: "Ship it" },
				},
				30,
			),
		]);
		expect(state.card?.timeline.map(({ text, at }) => [text, at])).toEqual([
			["Ship it", 10],
			["Revised question", 10],
			["Verify it", 20],
			["Ship it", 30],
		]);
	});

	it("retains every goal without a cap", () => {
		let state = initialSidecarState(header);
		for (let index = 1; index <= 11; index++) {
			state = foldSidecarEvent(
				state,
				sidecarCommand({
					goalChange: {
						action: index === 1 ? "set" : "replace",
						text: `goal ${index}`,
					},
				}),
			);
		}
		expect(state.card?.timeline).toHaveLength(11);
		expect(state.card?.timeline[0].text).toBe("goal 1");
		expect(state.card?.timeline.at(-1)?.text).toBe("goal 11");
	});

	it("replaces the live block with the next instruction", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			sidecarCommand({
				turn: 1,
				setInstruction: { text: "First request" },
			}),
			sidecarCommand({
				turn: 1,
				setOutcome: { text: "First outcome" },
				setNextSteps: [
					{
						kind: "required",
						text: "Pick target environment",
						quote: "Which environment should I deploy to?",
					},
				],
			}),
		]);
		expect(state.card?.current).toEqual({
			turn: 1,
			instruction: { text: "First request" },
			outcome: { text: "First outcome" },
			nextSteps: [
				{
					kind: "required",
					text: "Pick target environment",
					quote: "Which environment should I deploy to?",
				},
			],
		});

		const next = foldSidecarEvent(
			state,
			sidecarCommand({
				turn: 2,
				setInstruction: { text: "Second request" },
			}),
		);
		expect(next.card?.current).toEqual({
			turn: 2,
			instruction: { text: "Second request" },
			outcome: null,
		});
	});

	it("keeps both blocks when one patch carries the request and the outcome", () => {
		const state = fold([
			sidecarCommand({
				turn: 1,
				setInstruction: {
					text: "Ship it",
				},
				setOutcome: {
					text: "Shipped",
				},
			}),
		]);
		expect(state.card?.current).toEqual({
			turn: 1,
			instruction: {
				text: "Ship it",
			},
			outcome: {
				text: "Shipped",
			},
		});
	});

	it("preserves nextSteps when an out-of-order instruction arrives for the same revision and clears stale nextSteps on re-outcome", () => {
		const outOfOrder = fold([
			sidecarCommand({
				turn: 4,
				revision: 12,
				setOutcome: { text: "Done" },
				setNextSteps: [
					{
						kind: "optional",
						text: "Review diff",
						quote: "Let me know if you want to review the diff.",
					},
				],
			}),
			sidecarCommand({
				turn: 4,
				revision: 12,
				setInstruction: { text: "Finish task" },
			}),
		]);
		expect(outOfOrder.card?.current?.nextSteps).toEqual([
			{
				kind: "optional",
				text: "Review diff",
				quote: "Let me know if you want to review the diff.",
			},
		]);

		const cleared = foldSidecarEvent(
			outOfOrder,
			sidecarCommand({
				turn: 4,
				revision: 12,
				setOutcome: { text: "Done again" },
			}),
		);
		expect(cleared.card?.current?.nextSteps).toBeUndefined();
	});

	it("attaches an outcome to its own turn and opens a block without a request", () => {
		const first = fold([
			sidecarCommand({ turn: 5, setOutcome: { text: "Done" } }),
		]);
		expect(first.card?.current).toEqual({
			turn: 5,
			instruction: null,
			outcome: { text: "Done" },
		});

		const other = foldSidecarEvent(
			first,
			sidecarCommand({ turn: 6, setOutcome: { text: "Next" } }),
		);
		expect(other.card?.current).toEqual({
			turn: 6,
			instruction: null,
			outcome: { text: "Next" },
		});

		const again = foldSidecarEvent(
			other,
			sidecarCommand({
				turn: 6,
				setOutcome: { text: "Next again" },
			}),
		);
		expect(again.card?.current).toEqual({
			turn: 6,
			instruction: null,
			outcome: { text: "Next again" },
		});
	});

	it("stamps a new problem with the newest goal's turn", () => {
		const state = fold([
			event("turn/start", { turn: 2 }),
			sidecarCommand({
				turn: 2,
				goalChange: { action: "set", text: "Ship the sidecar" },
				addProblems: ["Migration is unverified"],
			}),
		]);
		expect(state.card?.problems).toEqual([
			{
				id: "c1:problem:0",
				text: "Migration is unverified",
				turn: 2,
				at: 50,
				goalTurn: 2,
			},
		]);
	});

	it("adds a problem without a goal turn when the card has no goal", () => {
		const state = fold([
			sidecarCommand({ turn: 2, addProblems: ["Migration is unverified"] }),
		]);
		expect(state.card?.problems).toEqual([
			{
				id: "c1:problem:0",
				text: "Migration is unverified",
				turn: 2,
				at: 50,
			},
		]);
	});

	it("resolves a problem, keeps its row, and reopens it by text", () => {
		const resolved = fold([
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship it" },
				addProblems: ["Docs lag"],
			}),
			sidecarCommand(
				{
					turn: 2,
					resolveProblems: ["c1:problem:0", "unknown-id"],
				},
				90,
			),
		]);
		expect(resolved.card?.problems).toEqual([
			{
				id: "c1:problem:0",
				text: "Docs lag",
				turn: 1,
				at: 50,
				goalTurn: 1,
				resolvedTurn: 2,
			},
		]);

		const reopened = foldSidecarEvent(
			resolved,
			sidecarCommand({ turn: 3, addProblems: [" docs LAG "] }, 120),
		);
		expect(reopened.card?.problems).toEqual([
			{
				id: "c1:problem:0",
				text: "Docs lag",
				turn: 1,
				at: 50,
				goalTurn: 1,
			},
		]);
	});

	it("keeps one problem per text", () => {
		const state = fold([
			sidecarCommand({ turn: 1, addProblems: ["Docs lag"] }),
			sidecarCommand({ turn: 2, addProblems: [" docs LAG "] }, 51, "c2"),
		]);
		expect(state.card?.problems.map(({ text }) => text)).toEqual(["Docs lag"]);
	});

	it("keeps the update time on a failure and clears the failure on success", () => {
		const failed = fold([
			sidecarCommand({ goalChange: { action: "set", text: "Ship it" } }, 50),
			sidecarCommand({ updateError: "the model was unavailable" }, 90),
		]);
		expect(failed.card?.error).toBe("the model was unavailable");
		expect(failed.card?.updatedAt).toBe(50);

		const recovered = foldSidecarEvent(
			failed,
			sidecarCommand({ setOutcome: { text: "Back" } }, 120),
		);
		expect(recovered.card?.error).toBeNull();
		expect(recovered.card?.updatedAt).toBe(120);
	});

	it("shows a failure before any card exists on an empty card", () => {
		const start = initialSidecarState(header);
		const failed = foldSidecarEvent(
			start,
			sidecarCommand({ updateError: "the model was unavailable" }, 90),
		);
		expect(failed.card).toEqual({
			timeline: [],
			language: null,
			problems: [],
			current: null,
			error: "the model was unavailable",
			updatedAt: 90,
		});

		const recovered = foldSidecarEvent(
			failed,
			sidecarCommand(
				{
					goalChange: { action: "set", text: "Ship it" },
					language: "en",
					setInstruction: { text: "Start" },
				},
				120,
			),
		);
		expect(recovered.card?.error).toBeNull();
		expect(recovered.card?.timeline).toEqual([
			{ kind: "goal", turn: 0, text: "Ship it", at: 120 },
		]);
		expect(recovered.card?.current?.instruction?.text).toBe("Start");
	});

	it("ignores the per-turn summaries and steps old patches recorded", () => {
		const start = initialSidecarState(header);
		const stepOnly = foldSidecarEvent(
			start,
			sidecarCommand({ addAgentSteps: ["Run the suite"] }),
		);
		expect(stepOnly).toBe(start);

		const previous = fold([
			sidecarCommand({
				turn: 3,
				goalChange: { action: "set", text: "Ship it" },
				asks: [{ turn: 3, revision: 1, text: "First ask" }],
				addAgentSteps: ["Run the suite"],
			}),
		]);
		expect(previous.card?.timeline).toEqual([
			{ kind: "goal", turn: 3, text: "Ship it", at: 50 },
		]);
	});

	it("ignores a patch written in the old model format", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			sidecarCommand({
				needsYou: "Answer me",
				nextSteps: ["a", "b"],
				problems: ["p"],
			}),
		);
		expect(state).toBe(start);
	});

	it("ignores a dismissal record", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			sidecarCommand({ dismissUserStep: "c1:user:0" }),
		);
		expect(state).toBe(start);
	});

	it("locks the first recorded language", () => {
		const state = fold([
			sidecarCommand({ turn: 1, language: "de" }),
			sidecarCommand({ turn: 2, language: "en" }, 51, "c2"),
		]);
		expect(state.card?.language).toBe("de");
	});

	it("ignores broken JSON and schema mismatches", () => {
		const start = initialSidecarState(header);
		const broken = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "c1" as CommandId,
				name: "sidecar",
				args: "not-json",
				source: { kind: "user" },
			}),
		);
		expect(broken).toBe(start);

		const mismatch = foldSidecarEvent(start, sidecarCommand({ goalChange: 5 }));
		expect(mismatch).toBe(start);

		const empty = foldSidecarEvent(start, sidecarCommand({}));
		expect(empty).toBe(start);
	});

	it("records and preserves the Sidecar-applied sessionTitle across later patches", () => {
		const state = fold([
			event("turn/start", { turn: 1 }),
			sidecarCommand({
				turn: 1,
				goalChange: { action: "set", text: "Ship the sidecar" },
				sessionTitle: { title: "Ship the sidecar", eventSeq: 3 },
			}),
			sidecarCommand({
				turn: 1,
				setOutcome: { text: "Done" },
			}),
		]);
		expect(state.sessionTitle).toEqual({
			title: "Ship the sidecar",
			eventSeq: 3,
		});
	});

	it("ignores command records of other commands", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "c1" as CommandId,
				name: "kanban",
				args: JSON.stringify({ goalChange: { action: "set", text: "x" } }),
				source: { kind: "user" },
			}),
		);
		expect(state).toBe(start);
	});

	it("ignores a command record without arguments", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "c1" as CommandId,
				name: "sidecar",
				args: undefined,
				source: { kind: "user" },
			}),
		);
		expect(state).toBe(start);
	});
});

describe("presented commits", () => {
	it("adds the turn, call id and commit of a git-review record", () => {
		const state = fold([reviewCommand(3)]);
		expect(state.commits).toEqual([
			{
				id: "r1",
				turn: 3,
				sha: reviewScope.commit.sha,
				subject: "Ship the card",
				scope: reviewScope,
				at: 70,
			},
		]);
	});

	it("keeps one row when the same commit is presented again", () => {
		const state = fold([
			reviewCommand(3, "r1"),
			reviewCommand(4, "r2", reviewScope, 71),
		]);
		expect(state.commits).toHaveLength(1);
		expect(state.commits[0]?.id).toBe("r1");
	});

	it("places a copied row at its origin session and turn", () => {
		const state = fold([
			reviewCommand(1, "r1", reviewScope, 70, { session: "s0", turn: 3 }),
		]);
		expect(state.commits).toEqual([
			{
				id: "r1",
				turn: 3,
				session: "s0",
				sha: reviewScope.commit.sha,
				subject: "Ship the card",
				scope: reviewScope,
			},
		]);
		expect(state.commits[0]).not.toHaveProperty("at");
	});

	it("keeps two rows for two commits of one turn", () => {
		const second: PresentedReviewScope = {
			...reviewScope,
			commit: { ...reviewScope.commit, sha: "b".repeat(40) },
		};
		const state = fold([
			reviewCommand(3, "r1"),
			reviewCommand(3, "r2", second, 71),
		]);
		expect(state.commits.map(({ id }) => id)).toEqual(["r1", "r2"]);
	});

	it("keeps log order even when a record names an earlier turn", () => {
		const second: PresentedReviewScope = {
			...reviewScope,
			commit: { ...reviewScope.commit, sha: "b".repeat(40) },
		};
		const events = [reviewCommand(3, "r1"), reviewCommand(2, "r2", second, 71)];
		expect(fold(events).commits.map(({ turn }) => turn)).toEqual([3, 2]);
	});

	it("ignores a broken record, a missing scope and a scope the schema rejects", () => {
		const start = initialSidecarState(header);
		const broken = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "git-review-r1" as CommandId,
				name: "git-review",
				args: "not-json",
				source: { kind: "user" },
			}),
		);
		expect(broken).toBe(start);

		const noScope = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "git-review-r2" as CommandId,
				name: "git-review",
				args: JSON.stringify({ turn: 1, callId: "r2" }),
				source: { kind: "user" },
			}),
		);
		expect(noScope).toBe(start);

		const badScope = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "git-review-r3" as CommandId,
				name: "git-review",
				args: JSON.stringify({
					turn: 1,
					callId: "r3",
					scope: { kind: "nope" },
				}),
				source: { kind: "user" },
			}),
		);
		expect(badScope).toBe(start);
	});

	it("ignores a record without the turn the writer stamps", () => {
		const start = initialSidecarState(header);
		const state = foldSidecarEvent(
			start,
			event("command/run", {
				commandId: "git-review-r1" as CommandId,
				name: "git-review",
				args: JSON.stringify({ callId: "r1", scope: reviewScope }),
				source: { kind: "user" },
			}),
		);
		expect(state).toBe(start);
	});
});
