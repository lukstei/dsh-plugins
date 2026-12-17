/**
 * Pins the Sidecar record contract that is persisted in the session log: the item id
 * shape, the patch refinement that rejects an empty write, the goal and live-block
 * payloads, the card defaults, the state default, and the record names. A change to any
 * of them must keep records written by older sessions readable.
 */
import { describe, expect, it } from "vitest";
import {
	itemIdSchema,
	SIDECAR_COMMAND,
	SIDECAR_DISMISS_COMMAND,
	SIDECAR_HANDOFF_COMMAND,
	sidecarCardSchema,
	sidecarCommitSchema,
	sidecarPatchSchema,
	sidecarStateSchema,
} from "./types.ts";

describe("itemIdSchema", () => {
	it("accepts the ids the fold builds from a command id", () => {
		expect(itemIdSchema.parse("c1:problem:0")).toBe("c1:problem:0");
		expect(itemIdSchema.parse("sidecar-handoff:problem:2")).toBe(
			"sidecar-handoff:problem:2",
		);
	});

	it("rejects a space, an empty id and an id over 200 characters", () => {
		expect(itemIdSchema.safeParse("has space").success).toBe(false);
		expect(itemIdSchema.safeParse("").success).toBe(false);
		expect(itemIdSchema.safeParse("a".repeat(200)).success).toBe(true);
		expect(itemIdSchema.safeParse("a".repeat(201)).success).toBe(false);
	});
});

describe("sidecarPatchSchema", () => {
	it("rejects an empty write and a turn-only write", () => {
		expect(sidecarPatchSchema.safeParse({}).success).toBe(false);
		expect(sidecarPatchSchema.safeParse({ turn: 2 }).success).toBe(false);
	});

	it("rejects a negative turn", () => {
		expect(
			sidecarPatchSchema.safeParse({
				turn: -1,
				goalChange: { action: "set", text: "Ship it" },
			}).success,
		).toBe(false);
	});

	it("ignores the sub-items an old record still carries", () => {
		expect(
			sidecarPatchSchema.parse({
				setInstruction: {
					text: "Ship it",
					items: [{ kind: "question", text: "Which branch?" }],
				},
			}),
		).toEqual({ setInstruction: { text: "Ship it" } });
	});

	it("keeps the turn, a goal change and a live block", () => {
		expect(
			sidecarPatchSchema.parse({
				turn: 2,
				goalChange: { action: "rename", text: "Ship the card" },
				setInstruction: {
					text: "Ship it",
				},
			}),
		).toEqual({
			turn: 2,
			goalChange: { action: "rename", text: "Ship the card" },
			setInstruction: {
				text: "Ship it",
			},
		});
	});

	it("carries a resume, questions, problem moves and a failure", () => {
		expect(
			sidecarPatchSchema.parse({
				goalChange: { action: "resume", goal: "Ship it" },
				questions: [{ turn: 2, text: "Which branch?" }],
				language: "de",
				addProblems: ["Docs lag"],
				resolveProblems: ["c1:problem:0"],
				setOutcome: { text: "Shipped" },
				updateError: "the model was unavailable",
			}),
		).toEqual({
			goalChange: { action: "resume", goal: "Ship it" },
			questions: [{ turn: 2, text: "Which branch?" }],
			language: "de",
			addProblems: ["Docs lag"],
			resolveProblems: ["c1:problem:0"],
			setOutcome: { text: "Shipped" },
			updateError: "the model was unavailable",
		});
	});

	it("carries next steps on setNextSteps and rejects empty text or quote", () => {
		const parsed = sidecarPatchSchema.parse({
			turn: 3,
			setOutcome: { text: "Finished draft" },
			setNextSteps: [
				{
					kind: "required",
					text: "Pick target branch",
					quote: "Which branch should I merge this into?",
				},
				{
					kind: "optional",
					text: "Run full benchmark",
					quote: "You can also run the full benchmark suite.",
				},
			],
		});
		expect(parsed.setNextSteps).toHaveLength(2);
		expect(
			sidecarPatchSchema.safeParse({
				setNextSteps: [{ kind: "required", text: "Pick branch", quote: "" }],
			}).success,
		).toBe(false);
	});
});

describe("sidecarCardSchema", () => {
	it("defaults the live block and the failure on a card written before them", () => {
		const card = sidecarCardSchema.parse({
			timeline: [],
			language: null,
			problems: [],
			updatedAt: 1,
		});
		expect(card.current).toBeNull();
		expect(card.error).toBeNull();
	});

	it("accepts optional row times and reads older rows without them", () => {
		const card = sidecarCardSchema.parse({
			timeline: [
				{ kind: "goal", turn: 1, text: "Timed goal", at: 10 },
				{ kind: "ask", turn: 2, text: "Untimed ask" },
			],
			language: null,
			problems: [
				{ id: "c1:problem:0", text: "Timed problem", turn: 1, at: 20 },
			],
			updatedAt: 30,
		});
		expect(card.timeline[0]?.at).toBe(10);
		expect(card.timeline[1]).not.toHaveProperty("at");
		expect(card.problems[0]?.at).toBe(20);
	});
});

describe("sidecarStateSchema", () => {
	it("defaults the handoff flag and drops fields the state no longer has", () => {
		const state = sidecarStateSchema.parse({
			card: null,
			exchanges: [],
			dismissedUserSteps: [],
			routes: [],
			commits: [],
			cwd: null,
		});
		expect(state.handoff).toBe(false);
		expect(state.sessionTitle).toBeUndefined();
		expect(state).not.toHaveProperty("dismissedUserSteps");

		const titled = sidecarPatchSchema.parse({
			goalChange: { action: "set", text: "Ship it" },
			sessionTitle: { title: "Ship it", eventSeq: 2 },
		});
		expect(titled.sessionTitle).toEqual({ title: "Ship it", eventSeq: 2 });
	});

	it("keeps a presented commit row and rejects one without a turn", () => {
		const commit = {
			id: "call-1",
			turn: 3,
			sha: "a".repeat(40),
			subject: "fix: one thing",
			scope: {
				kind: "commit" as const,
				repository: "/work",
				commit: {
					sha: "a".repeat(40),
					subject: "fix: one thing",
					author: "A",
					date: "2026-01-01",
				},
			},
		};
		const parsed = sidecarCommitSchema.safeParse(commit);
		expect(parsed.success).toBe(true);
		expect(
			sidecarCommitSchema.safeParse({ ...commit, turn: undefined }).success,
		).toBe(false);
		expect(
			sidecarCommitSchema.safeParse({ ...commit, session: "s0" }).data?.session,
		).toBe("s0");
	});
});

describe("record names", () => {
	it("keeps the persisted names stable", () => {
		expect([
			SIDECAR_COMMAND,
			SIDECAR_HANDOFF_COMMAND,
			SIDECAR_DISMISS_COMMAND,
		]).toEqual(["sidecar", "sidecar-handoff", "sidecar-dismiss-action"]);
	});
});
