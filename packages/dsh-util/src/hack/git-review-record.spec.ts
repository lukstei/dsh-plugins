import { describe, expect, it } from "vitest";
import type { PresentedReviewScope } from "../types.ts";
import {
	GIT_REVIEW_RECORD,
	gitReviewArgs,
	gitReviewArgsSchema,
	gitReviewCommandId,
	gitReviewDoneText,
} from "./git-review-record.ts";

const scope: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo",
	commit: {
		sha: "a".repeat(40),
		subject: "fix: one thing",
		author: "Ann",
		date: "2026-01-01T00:00:00Z",
	},
};

describe("gitReviewCommandId", () => {
	it("names the call on the record", () => {
		expect(gitReviewCommandId("c1")).toBe("git-review-c1");
	});
});

describe("gitReviewArgs", () => {
	it("writes the turn, the call id and the scope", () => {
		expect(JSON.parse(gitReviewArgs(3, "c1", scope))).toEqual({
			turn: 3,
			callId: "c1",
			scope,
		});
	});

	it("writes the origin of a copied card without changing its turn", () => {
		expect(
			JSON.parse(gitReviewArgs(1, "c1", scope, { session: "s0", turn: 3 })),
		).toEqual({
			turn: 1,
			callId: "c1",
			scope,
			origin: { session: "s0", turn: 3 },
		});
	});

	it("reads back what the schema accepts", () => {
		const parsed = gitReviewArgsSchema.safeParse(
			JSON.parse(gitReviewArgs(3, "c1", scope)),
		);
		expect(parsed.success).toBe(true);
		expect(parsed.data?.turn).toBe(3);
		expect(parsed.data?.callId).toBe("c1");
		expect(parsed.data?.scope).toEqual(scope);
		expect(parsed.data?.origin).toBeUndefined();
	});
});

describe("gitReviewDoneText", () => {
	it("summarizes the reviewed commit for the done record", () => {
		expect(gitReviewDoneText(scope)).toBe(
			"Git review presented: aaaaaaa — fix: one thing",
		);
	});
});

describe("gitReviewArgsSchema", () => {
	it("rejects args without a presented scope", () => {
		expect(gitReviewArgsSchema.safeParse({ callId: "c1" }).success).toBe(false);
		expect(GIT_REVIEW_RECORD).toBe("git-review");
	});

	it("rejects a record the writer did not stamp with a turn", () => {
		expect(gitReviewArgsSchema.safeParse({ callId: "c1", scope }).success).toBe(
			false,
		);
	});

	it("accepts an origin and rejects one without a session", () => {
		const copied = JSON.parse(
			gitReviewArgs(1, "c1", scope, { session: "s0", turn: 3 }),
		);
		expect(gitReviewArgsSchema.safeParse(copied).data?.origin).toEqual({
			session: "s0",
			turn: 3,
		});
		expect(
			gitReviewArgsSchema.safeParse({ ...copied, origin: { turn: 3 } }).success,
		).toBe(false);
	});

	it("accepts a branch-anchored scope and still names one commit", () => {
		const anchored = {
			kind: "branch" as const,
			repository: "/repo",
			ref: "refs/heads/main",
			base: { kind: "manual" as const, ref: "refs/heads/base" },
			revision: { kind: "commit" as const, commit: scope.commit },
		};
		const parsed = gitReviewArgsSchema.safeParse(
			JSON.parse(gitReviewArgs(4, "c2", anchored)),
		);
		expect(parsed.success).toBe(true);
		expect(parsed.data?.scope.kind).toBe("branch");
	});
});
