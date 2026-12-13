/**
 * Schemas and display helpers for a presented review: the tool's arguments, the
 * persisted scope, the snapshot a comment is anchored to, and the labels the card
 * shows. Every reader parses the same records through these schemas.
 */
import { z } from "zod";
import type {
	BranchReviewScope,
	CommitReviewScope,
	GitCommit,
	GitReviewComment,
	PresentedReviewScope,
} from "./types.ts";

const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const commitRecord = z.object({
	sha: commit,
	subject: z.string(),
	author: z.string(),
	date: z.string(),
});
/**
 * Arguments of the presentation tool: exactly one commit in one repository.
 *
 * Strict, because the contract is exactly one commit and one repository: a leftover
 * `branch` from an older instruction must fail loudly instead of being silently
 * dropped by Zod's default stripping.
 */
export const reviewTargetSchema = z
	.object({
		repository: z.string().min(1),
		commit: z.string().min(1),
	})
	.strict();

/** Wire name of the presentation tool whose calls publish a review card. */
export const GIT_REVIEW_TOOL = "git_review_present";

/** Durable shape the presentation tool publishes on its successful result. */
export const branchReviewScopeSchema = z.object({
	kind: z.literal("branch"),
	repository: z.string().min(1),
	ref: z.string().min(1),
	base: z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("automatic") }),
		z.object({ kind: z.literal("manual"), ref: z.string().min(1) }),
	]),
	revision: z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("all-commits") }),
		z.object({ kind: z.literal("commit"), commit: commitRecord }),
	]),
}) satisfies z.ZodType<BranchReviewScope>;

/** Wire shape of a presented commit that has no branch anchor. */
export const commitReviewScopeSchema = z.object({
	kind: z.literal("commit"),
	repository: z.string().min(1),
	commit: commitRecord,
}) satisfies z.ZodType<CommitReviewScope>;

/** Wire shape of anything the presentation tool publishes on a successful call. */
export const presentedReviewScopeSchema = z.union([
	branchReviewScopeSchema.extend({
		base: z.object({ kind: z.literal("manual"), ref: z.string().min(1) }),
		revision: z.object({ kind: z.literal("commit"), commit: commitRecord }),
	}),
	commitReviewScopeSchema,
]) satisfies z.ZodType<PresentedReviewScope>;

/** The branch label a card shows: `refs/heads/` stripped, every other ref left as given. */
export function branchLabel(ref: string): string {
	return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
}

/**
 * The reviewed commit of a presented scope.
 * @param scope - branch-anchored or bare commit review.
 * @returns the commit the card, the tool result, and the session command describe.
 */
export function reviewCommit(scope: PresentedReviewScope): GitCommit {
	return scope.kind === "branch" ? scope.revision.commit : scope.commit;
}

/** First seven characters of a commit sha, the form every card and tool result shows. */
export function shortSha(sha: string): string {
	return sha.slice(0, 7);
}

/** The persisted snapshot a comment is anchored to; both revisions must be full commit shas. */
export const snapshotSchema = z.object({
	kind: z.literal("revision"),
	repository: z.string().min(1),
	before: commit.nullable(),
	after: commit,
});
/**
 * Display label of a comment's line range: one number, `first–last`, or
 * `before:a → after:b` when the pick crosses sides.
 *
 * The range keeps the reviewer's drag direction, so a same-side label sorts its
 * endpoints instead of trusting `start` to be the smaller number.
 */
export function commentLines(comment: GitReviewComment): string {
	const { range } = comment;
	const side = range.side === "deletions" ? "before" : "after";
	const endSide = range.endSide === "deletions" ? "before" : "after";
	if (side !== endSide)
		return `${side}:${range.start} → ${endSide}:${range.end}`;
	return range.start === range.end
		? String(range.start)
		: `${Math.min(range.start, range.end)}–${Math.max(range.start, range.end)}`;
}
