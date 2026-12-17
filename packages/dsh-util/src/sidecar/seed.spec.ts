import type { CommandId } from "@deepseek-ai/dsh-commands";
import type {
	SessionEvent,
	SessionEventMap,
	SessionEventType,
} from "@deepseek-ai/dsh-session/types";
import {
	SESSION_FORMAT_VERSION,
	type SessionId,
	type SessionSeq,
} from "@deepseek-ai/dsh-session/types";
import type { SessionLogSnapshot } from "@deepseek-ai/dsh-session-query";
import { describe, expect, it } from "vitest";
import { gitReviewArgs } from "../hack/git-review-record.ts";
import type { CommitReviewScope } from "../types.ts";
import { buildHandoffArgs } from "./seed.ts";
import { foldSidecarEvent, initialSidecarState } from "./state.ts";
import { SIDECAR_HANDOFF_COMMAND } from "./types.ts";

function event<T extends SessionEventType>(
	type: T,
	data: SessionEventMap[T],
	time = 10,
): SessionEvent {
	return { type, seq: 0 as SessionSeq, time, data } as SessionEvent;
}

function sidecarRun(
	args: unknown,
	time: number,
	commandId = "c1",
): SessionEvent {
	return event(
		"command/run",
		{
			commandId: commandId as CommandId,
			name: "sidecar",
			args: JSON.stringify(args),
			source: { kind: "user" },
		},
		time,
	);
}

const reviewScope: CommitReviewScope = {
	kind: "commit",
	repository: "/work",
	commit: {
		sha: "a".repeat(40),
		subject: "Ship it",
		author: "A",
		date: "2026-01-01",
	},
};

function reviewRun(
	turn: number,
	callId: string,
	origin?: { session: string; turn: number },
	sha = reviewScope.commit.sha,
): SessionEvent {
	return event("command/run", {
		commandId: `git-review-${callId}` as CommandId,
		name: "git-review",
		args: gitReviewArgs(
			turn,
			callId,
			{ ...reviewScope, commit: { ...reviewScope.commit, sha } },
			origin,
		),
		source: { kind: "user" },
	});
}

describe("buildHandoffArgs", () => {
	const source = {
		session: {
			version: SESSION_FORMAT_VERSION,
			id: "s0" as SessionId,
			createdAt: 1,
			isSeeded: false,
			cwd: "/work",
		},
		inheritedEventCount: 0,
		events: [
			sidecarRun(
				{ turn: 1, goalChange: { action: "set", text: "Ship it" } },
				10,
			),
		],
	} as unknown as SessionLogSnapshot;

	it("writes the source card as the seed of the new session", () => {
		expect(JSON.parse(buildHandoffArgs(source) ?? "")).toEqual({
			timeline: [
				{ kind: "goal", turn: 1, text: "Ship it", session: "s0", at: 10 },
			],
			sessionOrder: ["s0"],
			language: null,
			problems: [],
			current: null,
			error: null,
			updatedAt: 10,
		});
	});

	it("carries problems with their goal and resolution, and tags the live block with its session", () => {
		const args = buildHandoffArgs({
			...source,
			events: [
				sidecarRun(
					{
						turn: 1,
						goalChange: { action: "set", text: "Ship it" },
						addProblems: ["Check the migration"],
						setInstruction: { text: "Ship it" },
					},
					10,
				),
				sidecarRun(
					{
						turn: 2,
						setOutcome: { text: "Shipped" },
						resolveProblems: ["c1:problem:0"],
					},
					20,
				),
				sidecarRun({ updateError: "the model was unavailable" }, 30),
			],
		});

		expect(JSON.parse(args ?? "")).toEqual({
			timeline: [
				{ kind: "goal", turn: 1, text: "Ship it", session: "s0", at: 10 },
			],
			sessionOrder: ["s0"],
			language: null,
			problems: [
				{
					id: "c1:problem:0",
					text: "Check the migration",
					turn: 1,
					goalTurn: 1,
					resolvedTurn: 2,
					session: "s0",
					at: 10,
				},
			],
			current: {
				turn: 2,
				session: "s0",
				instruction: null,
				outcome: { text: "Shipped" },
			},
			error: null,
			updatedAt: 20,
		});
	});

	it("never merges a local turn into a carried live block of the same number", () => {
		const seeded = foldSidecarEvent(
			initialSidecarState(source.session),
			event("command/run", {
				commandId: "h1" as CommandId,
				name: SIDECAR_HANDOFF_COMMAND,
				args: JSON.stringify({
					timeline: [],
					language: null,
					problems: [],
					current: {
						turn: 2,
						session: "s0",
						instruction: { text: "Old ask" },
						outcome: { text: "Old result" },
					},
					error: null,
					updatedAt: 1,
				}),
				source: { kind: "user" },
			}),
		);
		const next = foldSidecarEvent(
			seeded,
			sidecarRun({ turn: 2, setOutcome: { text: "New result" } }, 20),
		);
		expect(next.card?.current).toEqual({
			turn: 2,
			instruction: null,
			outcome: { text: "New result" },
		});
	});

	it("seeds nothing but the handoff marker for a source without a card", () => {
		expect(buildHandoffArgs({ ...source, events: [] })).toBe("null");
	});

	it("marks the new session's first turn as the brief turn", () => {
		const state = foldSidecarEvent(
			initialSidecarState(source.session),
			event("command/run", {
				commandId: "h1" as CommandId,
				name: SIDECAR_HANDOFF_COMMAND,
				args: buildHandoffArgs(source) ?? "",
				source: { kind: "user" },
			}),
		);
		expect(state.handoff).toBe(true);
		expect(state.card?.timeline.map(({ text }) => text)).toEqual(["Ship it"]);
	});

	it("keeps an older source on entries a chained handoff already carried", () => {
		const earlier = {
			timeline: [
				{
					kind: "goal",
					turn: 5,
					text: "Older goal",
					session: "a0",
					at: 4,
				},
			],
			sessionOrder: ["a0", "older-problem-session"],
			language: null,
			problems: [
				{
					id: "older:problem",
					text: "Old issue",
					turn: 2,
					session: "older-problem-session",
				},
			],
			current: null,
			error: null,
			updatedAt: 5,
		};

		const args = buildHandoffArgs({
			...source,
			events: [
				event("command/run", {
					commandId: "h1" as CommandId,
					name: "sidecar-handoff",
					args: JSON.stringify(earlier),
					source: { kind: "user" },
				}),
				sidecarRun(
					{ turn: 1, goalChange: { action: "replace", text: "Ship it" } },
					10,
				),
			],
		});

		const carried = JSON.parse(args ?? "");
		expect(carried.sessionOrder).toEqual(["a0", "older-problem-session", "s0"]);
		expect(carried.timeline).toEqual([
			{ kind: "goal", turn: 5, text: "Older goal", session: "a0", at: 4 },
			{ kind: "goal", turn: 1, text: "Ship it", session: "s0", at: 10 },
		]);
	});

	it("orders a commit's unknown source before the sessions the card lists", () => {
		const args = buildHandoffArgs({
			...source,
			events: [
				sidecarRun(
					{ turn: 1, goalChange: { action: "set", text: "Ship it" } },
					10,
				),
				reviewRun(1, "r1", { session: "a0", turn: 2 }),
				reviewRun(1, "r2", undefined, "b".repeat(40)),
			],
		});

		expect(JSON.parse(args ?? "").sessionOrder).toEqual(["a0", "s0"]);
	});

	it("keeps a known source in place when a commit names it again", () => {
		const args = buildHandoffArgs({
			...source,
			events: [
				event("command/run", {
					commandId: "h1" as CommandId,
					name: "sidecar-handoff",
					args: JSON.stringify({
						timeline: [
							{ kind: "goal", turn: 1, text: "Older goal", session: "a0" },
						],
						sessionOrder: ["a0"],
						language: null,
						problems: [],
						current: null,
						error: null,
						updatedAt: 1,
					}),
					source: { kind: "user" },
				}),
				reviewRun(1, "r1", { session: "a0", turn: 2 }),
			],
		});

		expect(JSON.parse(args ?? "").sessionOrder).toEqual(["a0", "s0"]);
	});
});
