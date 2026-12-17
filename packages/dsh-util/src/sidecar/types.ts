/**
 * Purpose: The sidecar's shared contract between the host engine and the web client.
 * Contract: `SidecarPatch` is persisted in the session log; later changes must keep old records readable.
 */
import type {} from "@deepseek-ai/dsh-session-projection";
import type { SessionProjectionSummaryExcluded } from "@deepseek-ai/dsh-session-projection/types";
import { z } from "zod";
import { presentedReviewScopeSchema } from "../review.ts";

const turnSchema = z.number().int().nonnegative();
/**
 * A timeline entry's turn. Carried entries keep their source turn; only cards
 * seeded before the source session was recorded still hold negative turns.
 */
const carriedTurnSchema = z.number().int();
/** A host session id as the card persists it; branded at the client fold boundary. */
const sessionRefSchema = z.string().min(1);
const textSchema = z.string().min(1);
/**
 * Stable item id: up to 200 characters of word characters, `:` or `-`, so a problem
 * keeps one id across patches and the client can resolve it by id.
 */
export const itemIdSchema = textSchema.max(200).regex(/^[\w:-]+$/);
const timelineEntrySchema = z.object({
	kind: z.enum(["goal", "ask"]),
	turn: carriedTurnSchema,
	text: textSchema,
	session: sessionRefSchema.optional(),
	/** Session-log time (ms) of the record that created this row; absent on older cards. */
	at: z.number().optional(),
});
const itemSchema = z.object({ id: itemIdSchema, text: textSchema });
const problemSchema = itemSchema.extend({
	turn: turnSchema.optional(),
	session: sessionRefSchema.optional(),
	/** Turn of the newest goal when the problem was added; buckets it under that goal. */
	goalTurn: turnSchema.optional(),
	/** Session of that goal; unset when the goal belongs to this session. */
	goalSession: sessionRefSchema.optional(),
	/** Present once resolved; the row then stays on the card as done. */
	resolvedTurn: turnSchema.optional(),
	unlocated: z.literal(true).optional(),
	/** Session-log time (ms) of the call that added the problem; kept on resolution and reopening. */
	at: z.number().optional(),
});
const liveBlockSchema = z.object({
	text: textSchema,
});
const nextStepKindSchema = z.enum(["required", "optional"]);
const nextStepSchema = z
	.object({
		kind: nextStepKindSchema,
		text: textSchema,
		quote: textSchema,
	})
	.readonly();
/** One next step extracted from the target turn's agent answer. */
export type SidecarNextStep = Readonly<z.infer<typeof nextStepSchema>>;
/** The session title Sidecar last applied, pinned by its `session/title` event seq. */
const sessionTitleRefSchema = z.object({
	title: textSchema,
	eventSeq: turnSchema,
});
/**
 * The current turn's two blocks. `instruction` is what was asked, `outcome` what
 * the turn changed or found; a new instruction replaces the whole block.
 */
const currentSchema = z.object({
	turn: turnSchema,
	/** Set on a block carried by a handoff: its turn number belongs to that session. */
	session: sessionRefSchema.optional(),
	instructionRevision: turnSchema.optional(),
	outcomeRevision: turnSchema.optional(),
	instruction: liveBlockSchema.nullable(),
	outcome: liveBlockSchema.nullable(),
	/** Next steps from the turn's agent answer; replaced when the next instruction takes over. */
	nextSteps: z.array(nextStepSchema).readonly().optional(),
});

/**
 * The card the sidecar renders: the goal timeline, a language tag, problems (resolved
 * ones kept), the current turn's live block, the last update failure, and the update time.
 */
export const sidecarCardSchema = z.object({
	timeline: z.array(timelineEntrySchema).readonly(),
	/** Source sessions in handoff order, including sessions that contributed only problems. */
	sessionOrder: z.array(sessionRefSchema).readonly().optional(),
	language: z.string().nullable(),
	problems: z.array(problemSchema).readonly(),
	// Defaults keep a carried card written before the live block existed readable.
	current: currentSchema.nullable().default(null),
	error: z.string().nullable().default(null),
	failures: z
		.object({
			turn: turnSchema,
			revision: turnSchema,
			instruction: textSchema.optional(),
			"turn-end": textSchema.optional(),
		})
		.optional(),
	updatedAt: z.number(),
});
/** A parsed card; frozen at the type level because every patch produces a new value. */
export type SidecarCard = Readonly<z.infer<typeof sidecarCardSchema>>;

/** One goal move; `resume` names an earlier goal by its exact text. */
const goalChangeSchema = z.union([
	z.object({ action: z.enum(["set", "rename", "replace"]), text: textSchema }),
	z.object({ action: z.literal("resume"), goal: textSchema }),
]);

const changesSchema = z.object({
	goalChange: goalChangeSchema.optional(),
	/** Goal-shaping questions; the host stamps each with the turn it was recorded on. */
	questions: z
		.array(z.object({ turn: carriedTurnSchema, text: textSchema }).readonly())
		.readonly()
		.optional(),
	language: textSchema.optional(),
	addProblems: z.array(textSchema).readonly().optional(),
	/** Ids of resolved problems; the rows stay on the card. */
	resolveProblems: z.array(itemIdSchema).readonly().optional(),
	setInstruction: liveBlockSchema.optional(),
	setOutcome: liveBlockSchema.optional(),
	setNextSteps: z.array(nextStepSchema).readonly().optional(),
	sessionTitle: sessionTitleRefSchema.optional(),
	/** The card could not be updated; the client shows the notice. */
	updateError: textSchema.optional(),
	mode: z.enum(["instruction", "turn-end"]).optional(),
	revision: turnSchema.optional(),
	requestStarted: z.literal(true).optional(),
	outcomeStarted: z.literal(true).optional(),
	/**
	 * The call finished but yielded no patch, and why. It settles the turn's loading state
	 * without a failure; nothing renders the reason, it only explains the log.
	 */
	noUpdate: z.enum(["no-call", "not-json", "rejected"]).optional(),
});

/**
 * One model-written card update. `turn` is optional, and at least one other field must
 * be present, so an empty write is rejected instead of stamped as a no-op.
 */
export const sidecarPatchSchema = changesSchema
	.extend({ turn: turnSchema.optional() })
	.refine(({ turn: _turn, ...changes }) =>
		Object.entries(changes).some(
			([key, value]) =>
				key !== "mode" && key !== "revision" && value !== undefined,
		),
	);
/** A parsed patch: every field is a proposed change, never authoritative history. */
export type SidecarPatch = Readonly<z.infer<typeof sidecarPatchSchema>>;

/** The last few exchanges the model sees: human messages of one turn and the latest agent text. */
export const exchangeSchema = z.object({
	turn: z.number(),
	/** Session sequence of the latest human message with text. */
	revision: turnSchema.optional(),
	/** Human messages of the turn. */
	user: z.array(z.string()).readonly(),
	/** Latest visible assistant text of the turn. */
	agent: z.string().nullable(),
});
/** One turn's exchange as the fold stores it. */
export type Exchange = Readonly<z.infer<typeof exchangeSchema>>;

/**
 * One commit the session presented for review, derived from its `git-review` record.
 * The sha is already validated by the presented scope; `id` is the presentation call.
 */
export const sidecarCommitSchema = z.object({
	id: z.string().min(1),
	turn: turnSchema,
	sha: z.string().min(1),
	subject: z.string(),
	/** What the review window needs to open this commit. */
	scope: presentedReviewScopeSchema,
	/** Source session of a row copied by a handoff; unset on this session's own rows. */
	session: sessionRefSchema.optional(),
	/** Session-log time (ms) of the review record that first presented the commit. */
	at: z.number().optional(),
});
/** A commit row the client renders at its turn; never written by the model. */
export type SidecarCommit = Readonly<z.infer<typeof sidecarCommitSchema>>;

/** The projection state: the card, recent exchanges, seen routes, cwd and handoff flag. */
export const sidecarStateSchema = z.object({
	card: sidecarCardSchema.nullable(),
	/** Last 5. */
	exchanges: z.array(exchangeSchema).readonly(),
	/** Every "provider/model" the session used. */
	routes: z.array(z.string()).readonly(),
	/** Presented review commits, in log order, one per sha; a copied row keeps its origin. */
	commits: z.array(sidecarCommitSchema).readonly(),
	/** From the session header. */
	cwd: z.string().nullable(),
	currentCwd: z.string().optional(),
	sourceExcluded: z.literal(true).optional(),
	/** Request admitted by the host after checking the effective route and workspace. */
	pendingRequest: z
		.object({ turn: turnSchema, revision: turnSchema })
		.optional(),
	/** Outcome admitted by the host after the turn ended; its summary is still being written. */
	pendingOutcome: z
		.object({ turn: turnSchema, revision: turnSchema })
		.optional(),
	/** The session was started by a handoff: its first turn only reads the brief. */
	handoff: z.boolean().default(false),
	/** Latest DSH session title applied by Sidecar, for ownership checks on goal rename. */
	sessionTitle: sessionTitleRefSchema.optional(),
});
/** The state the fold returns and the projection stores. */
export type SidecarState = Readonly<z.infer<typeof sidecarStateSchema>>;

/** Name of the `command/run` record that carries a patch, and the projection key. */
export const SIDECAR_COMMAND = "sidecar";

/** Name of the `command/run` record that seeds a handed-off session's card; written by `dsh-session-handoff`. */
export const SIDECAR_HANDOFF_COMMAND = "sidecar-handoff";
/** Name of the removed dismiss record; the client still hides its rows. */
export const SIDECAR_DISMISS_COMMAND = "sidecar-dismiss-action";

// Augment the pure-type outlet only: a second declaration on the package root shadows this
// table for a package that compiles this file from source (dsh-session-handoff imports it).
declare module "@deepseek-ai/dsh-session-projection/types" {
	interface SessionProjectionMap {
		sidecar: SessionProjectionSummaryExcluded<
			SidecarCard & {
				/** The host admitted the live request but its summary has not landed yet. */
				readonly awaitingRequest?: true | undefined;
				/** The host admitted the turn's outcome after it ended but its summary has not landed yet. */
				readonly awaitingOutcome?: true | undefined;
				readonly commits: readonly SidecarCommit[];
				/**
				 * Turn of the newest local human message: the card's live group. Computed from
				 * the session, so it advances even while the live block cannot.
				 */
				readonly liveTurn: number | null;
			}
		> | null;
	}
	interface SessionProjectionStateMap {
		sidecar: SidecarState;
	}
}
