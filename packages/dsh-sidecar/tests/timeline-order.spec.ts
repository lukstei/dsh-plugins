import type {
	SidecarCard,
	SidecarCommit,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { describe, expect, it } from "vitest";
import { orderTimeline } from "../src/client/timeline-order.ts";

const scope = (sha: string, subject: string) => ({
	kind: "commit" as const,
	repository: "/work",
	commit: { sha, subject, author: "A", date: "2026-01-01" },
});

const commit = (
	id: string,
	turn: number,
	subject: string,
	session?: string,
): SidecarCommit => ({
	id,
	turn,
	sha: id.repeat(40).slice(0, 40),
	subject,
	scope: scope(id.repeat(40).slice(0, 40), subject),
	...(session === undefined ? {} : { session }),
});

const card = (overrides: Partial<SidecarCard> = {}): SidecarCard => ({
	timeline: [],
	language: "en",
	problems: [],
	current: null,
	error: null,
	updatedAt: 0,
	...overrides,
});

const texts = (result: ReturnType<typeof orderTimeline>): string[] =>
	result.rows.map(({ entry }) =>
		entry.kind === "commit" ? entry.subject : entry.text,
	);

describe("orderTimeline", () => {
	it("places an earlier goal above the current goal and later rows below it", () => {
		const result = orderTimeline(
			card({
				timeline: [
					{ kind: "goal", turn: 1, text: "Earlier objective" },
					{ kind: "goal", turn: 3, text: "Current objective" },
					{ kind: "ask", turn: 4, text: "Later refinement" },
				],
			}),
			[],
		);
		expect(texts(result)).toEqual([
			"Earlier objective",
			"Current objective",
			"Later refinement",
		]);
		const current = result.currentGoal?.entry;
		expect(current?.kind === "goal" ? current.text : null).toBe(
			"Current objective",
		);
	});

	it("keeps inherited session order and puts the local session last", () => {
		const result = orderTimeline(
			card({
				sessionOrder: ["old", "middle", "new"],
				timeline: [
					{ kind: "ask", turn: 9, text: "Older question", session: "old" },
					{ kind: "ask", turn: 1, text: "Newer question", session: "new" },
					{ kind: "ask", turn: 1, text: "Local question" },
				],
				problems: [
					{ id: "p1", turn: 4, session: "middle", text: "Inherited issue" },
				],
			}),
			[],
		);
		expect(texts(result)).toEqual([
			"Older question",
			"Inherited issue",
			"Newer question",
			"Local question",
		]);
	});

	it("orders a turn as instruction rows, commits, then outcome problems", () => {
		const result = orderTimeline(
			card({
				timeline: [{ kind: "ask", turn: 2, text: "Refinement" }],
				problems: [
					{ id: "p1", turn: 2, goalTurn: 1, text: "Problem one" },
					{ id: "p2", turn: 2, goalTurn: 1, text: "Problem two" },
				],
			}),
			[commit("a", 2, "First commit"), commit("b", 2, "Second commit")],
		);
		expect(texts(result)).toEqual([
			"Refinement",
			"First commit",
			"Second commit",
			"Problem one",
			"Problem two",
		]);
	});

	it("keeps a resolved problem at its addition turn", () => {
		const result = orderTimeline(
			card({
				timeline: [{ kind: "ask", turn: 3, text: "Later refinement" }],
				problems: [
					{
						id: "p1",
						turn: 1,
						goalTurn: 1,
						text: "Resolved issue",
						resolvedTurn: 5,
					},
				],
			}),
			[],
		);
		expect(texts(result)).toEqual(["Resolved issue", "Later refinement"]);
	});

	it("keeps legacy unlocated rows ahead of located rows", () => {
		const result = orderTimeline(
			card({
				timeline: [
					{ kind: "ask", turn: 0, text: "Loose question" },
					{ kind: "ask", turn: 2, text: "Located question" },
				],
				problems: [
					{ id: "p1", turn: 4, text: "Unknown source", unlocated: true },
				],
			}),
			[],
		);
		expect(texts(result)).toEqual([
			"Loose question",
			"Unknown source",
			"Located question",
		]);
	});
});
