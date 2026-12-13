import { describe, expect, it } from "vitest";
import {
	branchLabel,
	branchReviewScopeSchema,
	commentLines,
	commitReviewScopeSchema,
	presentedReviewScopeSchema,
	reviewCommit,
	reviewTargetSchema,
	shortSha,
	snapshotSchema,
} from "./review.ts";
import type {
	GitCommit,
	GitReviewComment,
	SelectedLineRange,
} from "./types.ts";

const sha = "a".repeat(40);
const sha256 = "b".repeat(64);
const commit: GitCommit = {
	sha,
	subject: "Fold the review card",
	author: "Reviewer",
	date: "2026-01-01T00:00:00Z",
};

function reviewComment(range: SelectedLineRange): GitReviewComment {
	return {
		id: "c1",
		snapshot: {
			kind: "revision",
			repository: "/repo",
			before: sha,
			after: sha256,
		},
		path: "src/a.ts",
		side: "after",
		line: range.start,
		range,
		text: "looks right",
	};
}

describe("reviewTargetSchema", () => {
	it("accepts exactly one commit in one repository", () => {
		expect(
			reviewTargetSchema.parse({ repository: "/repo", commit: sha }),
		).toEqual({ repository: "/repo", commit: sha });
	});

	it("rejects an extra branch key instead of stripping it", () => {
		expect(
			reviewTargetSchema.safeParse({
				repository: "/repo",
				commit: sha,
				branch: "x",
			}).success,
		).toBe(false);
	});

	it("rejects an empty repository or commit", () => {
		expect(
			reviewTargetSchema.safeParse({ repository: "", commit: sha }).success,
		).toBe(false);
		expect(
			reviewTargetSchema.safeParse({ repository: "/repo", commit: "" }).success,
		).toBe(false);
	});
});

describe("branchReviewScopeSchema", () => {
	const branch = {
		kind: "branch",
		repository: "/repo",
		ref: "refs/heads/feature",
		base: { kind: "automatic" },
		revision: { kind: "all-commits" },
	};

	it("accepts an automatic base over all commits", () => {
		expect(branchReviewScopeSchema.parse(branch)).toEqual(branch);
	});

	it("accepts a manual base pinned to one commit", () => {
		const pinned = {
			...branch,
			base: { kind: "manual", ref: "main" },
			revision: { kind: "commit", commit },
		};
		expect(branchReviewScopeSchema.parse(pinned)).toEqual(pinned);
	});

	it("rejects an unknown base, revision or short commit sha", () => {
		expect(
			branchReviewScopeSchema.safeParse({ ...branch, base: { kind: "other" } })
				.success,
		).toBe(false);
		expect(
			branchReviewScopeSchema.safeParse({
				...branch,
				revision: { kind: "none" },
			}).success,
		).toBe(false);
		expect(
			branchReviewScopeSchema.safeParse({
				...branch,
				revision: { kind: "commit", commit: { ...commit, sha: "abc1234" } },
			}).success,
		).toBe(false);
		expect(
			branchReviewScopeSchema.safeParse({
				...branch,
				revision: {
					kind: "commit",
					commit: { ...commit, sha: sha.toUpperCase() },
				},
			}).success,
		).toBe(false);
	});
});

describe("commitReviewScopeSchema", () => {
	it("accepts a presented commit without a branch anchor", () => {
		const scope = { kind: "commit", repository: "/repo", commit };
		expect(commitReviewScopeSchema.parse(scope)).toEqual(scope);
	});

	it("accepts a sha-256 commit and rejects a truncated one", () => {
		expect(
			commitReviewScopeSchema.safeParse({
				kind: "commit",
				repository: "/repo",
				commit: { ...commit, sha: sha256 },
			}).success,
		).toBe(true);
		expect(
			commitReviewScopeSchema.safeParse({
				kind: "commit",
				repository: "/repo",
				commit: { ...commit, sha: "abc1234" },
			}).success,
		).toBe(false);
	});
});

describe("presentedReviewScopeSchema", () => {
	it("accepts the branch form only with a manual base and a pinned commit", () => {
		const pinned = {
			kind: "branch",
			repository: "/repo",
			ref: "feature",
			base: { kind: "manual", ref: "main" },
			revision: { kind: "commit", commit },
		};
		expect(presentedReviewScopeSchema.parse(pinned)).toEqual(pinned);
		expect(
			presentedReviewScopeSchema.safeParse({
				...pinned,
				base: { kind: "automatic" },
			}).success,
		).toBe(false);
		expect(
			presentedReviewScopeSchema.safeParse({
				...pinned,
				revision: { kind: "all-commits" },
			}).success,
		).toBe(false);
	});

	it("accepts the bare commit form", () => {
		const scope = { kind: "commit", repository: "/repo", commit };
		expect(presentedReviewScopeSchema.parse(scope)).toEqual(scope);
	});
});

describe("branchLabel", () => {
	it("strips the local branch namespace", () => {
		expect(branchLabel("refs/heads/feature/x")).toBe("feature/x");
	});

	it("leaves any other ref as given", () => {
		expect(branchLabel("refs/remotes/origin/main")).toBe(
			"refs/remotes/origin/main",
		);
		expect(branchLabel("main")).toBe("main");
	});
});

describe("reviewCommit", () => {
	it("returns the pinned revision of a branch scope", () => {
		expect(
			reviewCommit({
				kind: "branch",
				repository: "/repo",
				ref: "feature",
				base: { kind: "manual", ref: "main" },
				revision: { kind: "commit", commit },
			}),
		).toEqual(commit);
	});

	it("returns the commit of a bare commit scope", () => {
		expect(
			reviewCommit({ kind: "commit", repository: "/repo", commit }),
		).toEqual(commit);
	});
});

describe("shortSha", () => {
	it("keeps the first seven characters", () => {
		expect(shortSha("0123456789abcdef")).toBe("0123456");
	});
});

describe("snapshotSchema", () => {
	it("accepts a new file whose before side is null", () => {
		const snapshot = {
			kind: "revision",
			repository: "/repo",
			before: null,
			after: sha,
		};
		expect(snapshotSchema.parse(snapshot)).toEqual(snapshot);
	});

	it("rejects a short sha or an unknown stage", () => {
		expect(
			snapshotSchema.safeParse({
				kind: "staged",
				repository: "/repo",
				before: null,
				after: "abc1234",
			}).success,
		).toBe(false);
		expect(
			snapshotSchema.safeParse({
				kind: "other",
				repository: "/repo",
				before: null,
				after: sha,
			}).success,
		).toBe(false);
	});
});

describe("commentLines", () => {
	it("labels a single line with one number", () => {
		expect(
			commentLines(
				reviewComment({
					start: 5,
					end: 5,
					side: "additions",
					endSide: "additions",
				}),
			),
		).toBe("5");
	});

	it("labels a same-side range from low to high", () => {
		expect(
			commentLines(
				reviewComment({
					start: 3,
					end: 7,
					side: "additions",
					endSide: "additions",
				}),
			),
		).toBe("3–7");
	});

	it("sorts a range the reviewer dragged upward", () => {
		// edge case: the annotation keeps the drag direction even when start > end.
		expect(
			commentLines(
				reviewComment({
					start: 7,
					end: 3,
					side: "deletions",
					endSide: "deletions",
				}),
			),
		).toBe("3–7");
	});

	it("names both sides when the pick crosses the divider", () => {
		expect(
			commentLines(
				reviewComment({
					start: 3,
					end: 7,
					side: "additions",
					endSide: "deletions",
				}),
			),
		).toBe("after:3 → before:7");
		expect(
			commentLines(
				reviewComment({
					start: 3,
					end: 3,
					side: "deletions",
					endSide: "additions",
				}),
			),
		).toBe("before:3 → after:3");
	});
});
