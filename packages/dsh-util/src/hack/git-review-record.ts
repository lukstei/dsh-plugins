/**
 * @dsh-hack H-B1-10-git-review-record
 * @kind capability-gap
 * @env shared
 * @layer core
 * @detect typecheck
 * @gap plugin records cannot be registered by installed packages: `appendPluginRecord` is restricted to `packages/experimental/*`
 * @breaks if `command/run` validation tightens or the session record shape changes
 * @removal-trigger upstream exposes plugin-record registration to installed packages
 *
 * The session record that carries a presented review card. This module owns only the
 * record's content: its name, command id, args and done text. The *reader* half — folding
 * a public `command/run` / `command/done` pair back into a card — is public DSH API and
 * stays public; the *writer* half now routes through the generic plugin-record hack
 * (`H-B1-10-plugin-record`), which owns the disguise. The review plugin writes one pair
 * per presented commit and renders the card from the run alone, so a second plugin
 * (Session Handoff) reproduces a card by copying the pair — both writers share the
 * functions here so name, id, args and done text cannot drift.
 *
 * `shared`: the writer needs a host session, while `dsh-client-review-git`'s client bundle
 * reads the record name and schema. Payloads are plain data and the module imports no node
 * built-in, so it is loadable in both.
 */
import type { CommandId } from "@deepseek-ai/dsh-commands";
import { z } from "zod";
import {
	presentedReviewScopeSchema,
	reviewCommit,
	shortSha,
} from "../review.ts";
import type { PresentedReviewScope } from "../types.ts";

/** Session record name of the command run that carries one presented review. */
export const GIT_REVIEW_RECORD = "git-review";

/** Command id of the run that carries one presented review; the card keys on the call id. */
export function gitReviewCommandId(callId: string): CommandId {
	// type-safe: the id is this record's name plus the opaque call id, i.e. a non-empty command id.
	return `${GIT_REVIEW_RECORD}-${callId}` as CommandId;
}

/**
 * Written args of a `git-review` run: the card's turn, its call id and the presented scope.
 * @param turn - turn the recorded card belongs to.
 * @param callId - id of the tool call that produced the card.
 * @param scope - what the tool presented.
 * @param origin - where a copied card was first presented, when the copy is a handoff replay.
 * @returns the JSON text stored on the run.
 */
export function gitReviewArgs(
	turn: number,
	callId: string,
	scope: PresentedReviewScope,
	origin?: ReviewOrigin,
): string {
	return JSON.stringify(
		origin === undefined
			? { turn, callId, scope }
			: { turn, callId, scope, origin },
	);
}

/**
 * Done text of a presented review, so the live write and the handoff replay agree.
 * @param scope - what the tool presented.
 * @returns the one-line summary shown for the settled record.
 */
export function gitReviewDoneText(scope: PresentedReviewScope): string {
	const commit = reviewCommit(scope);
	return `Git review presented: ${shortSha(commit.sha)} — ${commit.subject}`;
}

/**
 * Where a copied review card was first presented. `turn` belongs to `session`, which need
 * not be the session holding the copy, so the Sidecar can place the row at its origin.
 */
export const reviewOriginSchema = z.object({
	session: z.string().min(1),
	turn: z.number().int().nonnegative(),
});
/** One copied card's origin session and turn. */
export type ReviewOrigin = Readonly<z.infer<typeof reviewOriginSchema>>;

/**
 * Stored args of a `git-review` run, as a reader folds them back into a card.
 * `turn` is the turn the review card belongs to in its own session; every writer stamps
 * it. `origin` is set only on a handoff replay and never moves the card.
 */
export const gitReviewArgsSchema = z.object({
	turn: z.number().int().nonnegative(),
	callId: z.string(),
	scope: presentedReviewScopeSchema,
	origin: reviewOriginSchema.optional(),
});
