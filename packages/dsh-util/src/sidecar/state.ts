/**
 * Purpose: Pure fold of committed session events into the sidecar state.
 * Contract: Never throws; events the sidecar does not care about return the same state reference.
 */
import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import type { SessionEvent, SessionHeader } from "@deepseek-ai/dsh-session";
import {
	GIT_REVIEW_RECORD,
	gitReviewArgsSchema,
} from "../hack/git-review-record.ts";
import { parseJson } from "../json.ts";
import { reviewCommit } from "../review.ts";
import {
	type Exchange,
	SIDECAR_COMMAND,
	SIDECAR_HANDOFF_COMMAND,
	type SidecarCard,
	type SidecarPatch,
	type SidecarState,
	sidecarCardSchema,
	sidecarPatchSchema,
} from "./types.ts";

/** Exchanges the model sees; older turns are dropped. */
const EXCHANGE_LIMIT = 5;
/** Human messages kept per exchange; a steered turn drops its oldest ones. */
const MESSAGE_LIMIT = 5;
/** Longest stored message text; the middle is dropped. */
const TEXT_LIMIT = 2_000;
const TEXT_HEAD = 500;
const TEXT_TAIL = 1_500;

type TimelineEntry = SidecarCard["timeline"][number];
type Problem = SidecarCard["problems"][number];

/**
 * Create the empty state for a session.
 * @param header - immutable session metadata.
 * @returns state with no card, no exchanges and no routes, and the header's cwd.
 */
export function initialSidecarState(header: SessionHeader): SidecarState {
	return {
		card: null,
		exchanges: [],
		routes: [],
		commits: [],
		cwd: header.cwd ?? null,
		handoff: false,
	};
}

/**
 * Fold one committed session event into the sidecar state.
 * @param state - state covering all previous events.
 * @param event - next committed event.
 * @returns the next state, or the same reference when the event is not the sidecar's.
 */
export function foldSidecarEvent(
	state: SidecarState,
	event: SessionEvent,
): SidecarState {
	if (event.type === "turn/start") {
		const exchange: Exchange = {
			turn: event.data.turn,
			user: [],
			agent: null,
		};
		return {
			...state,
			exchanges: [...state.exchanges, exchange].slice(-EXCHANGE_LIMIT),
		};
	}

	if (event.type === "user/message") {
		const kind: string = event.data.source.kind;
		if (kind !== "user" && kind !== "handoff") return state;
		const last = state.exchanges.at(-1);
		// edge case: a restored log can begin after its turn/start, so a message with no open exchange is dropped.
		if (last === undefined) return state;
		if (kind === "handoff") {
			return state.handoff && last.turn === 1
				? { ...state, exchanges: state.exchanges.slice(0, -1) }
				: state;
		}
		const text = capText(textOf(event.data.content));
		if (text.trim() === "") return state;
		// A handed-off session's first turn only reads the brief: neither its instruction
		// nor the agent's repetition of it is work this session's card should summarize.
		if (state.handoff && last.turn === 1) {
			return { ...state, exchanges: state.exchanges.slice(0, -1) };
		}
		const exchange: Exchange = {
			...last,
			revision: event.seq,
			user: [...last.user, text].slice(-MESSAGE_LIMIT),
		};
		return {
			...state,
			exchanges: [...state.exchanges.slice(0, -1), exchange],
		};
	}

	if (event.type === "assistant/message") {
		const last = state.exchanges.at(-1);
		if (last === undefined || last.turn !== event.data.turn) return state;
		const text = capText(textOf(event.data.message.content));
		if (text.trim() === "") return state;
		if (last.agent === text) return state;
		const exchange: Exchange = { ...last, agent: text };
		return {
			...state,
			exchanges: [...state.exchanges.slice(0, -1), exchange],
		};
	}

	if (event.type === "request/header") {
		const config = event.data.header.config;
		const route = `${config.provider}/${config.model}`;
		if (state.routes.includes(route)) return state;
		return { ...state, routes: [...state.routes, route] };
	}

	if (event.type === "command/run") {
		const data = event.data;
		if (data.args === undefined) return state;
		if (data.name === SIDECAR_HANDOFF_COMMAND) {
			const carried = sidecarCardSchema
				.nullable()
				.safeParse(parseJson(data.args));
			if (!carried.success) return state;
			return {
				...state,
				handoff: true,
				// The seed already tagged every carried entry with its source session; a seed
				// written before that tagging keeps real turns and must be renumbered again.
				card:
					carried.data === null || carriesSessions(carried.data)
						? carried.data
						: legacyCarriedCard(carried.data),
			};
		}
		if (data.name === GIT_REVIEW_RECORD) {
			const parsed = gitReviewArgsSchema.safeParse(parseJson(data.args));
			if (!parsed.success) return state;
			const commit = reviewCommit(parsed.data.scope);
			// A commit presented twice keeps its first row, so the card never repeats it.
			if (state.commits.some(({ sha }) => sha === commit.sha)) return state;
			// A handoff copies the review card onto its own first turn, so the copy names
			// the session and turn its commit was presented on; the row follows that.
			const { origin } = parsed.data;
			// A copied record has no presentation time of its own, so it shows no age.
			const at = origin === undefined ? event.time : undefined;
			return {
				...state,
				commits: [
					...state.commits,
					{
						id: parsed.data.callId,
						turn: origin === undefined ? parsed.data.turn : origin.turn,
						sha: commit.sha,
						subject: commit.subject,
						scope: parsed.data.scope,
						...(origin === undefined ? {} : { session: origin.session }),
						...(at === undefined ? {} : { at }),
					},
				],
			};
		}
		if (data.name !== SIDECAR_COMMAND) return state;
		const parsed = sidecarPatchSchema.safeParse(parseJson(data.args));
		if (!parsed.success) return state;
		const patch = parsed.data;
		if (
			patch.requestStarted &&
			patch.turn !== undefined &&
			patch.revision !== undefined
		) {
			return {
				...state,
				pendingRequest: { turn: patch.turn, revision: patch.revision },
			};
		}
		if (
			patch.outcomeStarted &&
			patch.turn !== undefined &&
			patch.revision !== undefined
		) {
			return {
				...state,
				pendingOutcome: { turn: patch.turn, revision: patch.revision },
			};
		}
		if (
			patch.noUpdate !== undefined &&
			patch.mode !== undefined &&
			patch.revision !== undefined
		) {
			// A finished call with nothing to apply settles its marker; it is not a failure.
			return patch.mode === "instruction"
				? { ...state, pendingRequest: undefined }
				: { ...state, pendingOutcome: undefined };
		}
		if (patch.updateError !== undefined) {
			if (
				patch.mode !== undefined &&
				patch.turn !== undefined &&
				patch.revision !== undefined
			) {
				const previous = matchingFailures(
					state.card,
					patch.turn,
					patch.revision,
				);
				return {
					...state,
					card: {
						...(state.card ?? {
							timeline: [],
							language: null,
							problems: [],
							current: null,
							error: null,
							updatedAt: 0,
						}),
						failures: {
							...previous,
							turn: patch.turn,
							revision: patch.revision,
							[patch.mode]: patch.updateError,
						},
					},
				};
			}
			// edge case: the very first update can fail before a card exists. An empty card
			// carries the failure so the client can show it; the next call still sees no
			// goal and no language, so nothing else changes.
			if (state.card === null) {
				return {
					...state,
					card: {
						timeline: [],
						language: null,
						problems: [],
						current: null,
						error: patch.updateError,
						updatedAt: event.time,
					},
				};
			}
			return { ...state, card: { ...state.card, error: patch.updateError } };
		}
		return {
			...state,
			...(patch.sessionTitle === undefined
				? {}
				: { sessionTitle: patch.sessionTitle }),
			card: applyPatch(state, patch, data.commandId, event.time),
		};
	}

	return state;
}

function matchingFailures(
	card: SidecarCard | null,
	turn: number,
	revision: number | undefined,
) {
	const failures = card?.failures;
	return failures?.turn === turn && failures.revision === revision
		? failures
		: undefined;
}

/** Build the next card from the current one and one saved patch. */
function applyPatch(
	state: SidecarState,
	patch: SidecarPatch,
	commandId: string,
	time: number,
): SidecarCard {
	const { card } = state;
	const turn = patch.turn ?? state.exchanges.at(-1)?.turn ?? 0;
	// Carried entries keep the order the seed gave them and never re-sort into the
	// local turns; their real source turns can collide with this session's numbers.
	const carried = (card?.timeline ?? []).filter(
		(entry) => entry.session !== undefined,
	);
	const local = (card?.timeline ?? []).filter(
		(entry) => entry.session === undefined,
	);
	applyGoalChange(carried, local, patch.goalChange, turn, time);
	for (const ask of patch.questions ?? []) {
		const index = local.findIndex(
			(entry) => entry.kind === "ask" && entry.turn === ask.turn,
		);
		const entry: TimelineEntry = {
			kind: "ask",
			turn: ask.turn,
			text: ask.text,
			at: (index === -1 ? undefined : local[index]?.at) ?? time,
		};
		if (index === -1) local.push(entry);
		else local[index] = entry;
	}
	local.sort(
		(a, b) =>
			a.turn - b.turn || Number(a.kind === "ask") - Number(b.kind === "ask"),
	);

	const goals = goalsOf(carried, local);
	const problems = applyProblems(
		card?.problems ?? [],
		patch,
		commandId,
		turn,
		goals.at(-1),
		time,
	);

	const failures = matchingFailures(card, turn, patch.revision);
	const remaining = failures === undefined ? undefined : { ...failures };
	if (remaining !== undefined && patch.mode !== undefined)
		delete remaining[patch.mode];
	return {
		timeline: [...carried, ...local],
		...(card?.sessionOrder === undefined
			? {}
			: { sessionOrder: card.sessionOrder }),
		language: lockedLanguage(card?.language ?? null, patch.language),
		problems,
		current: applyCurrent(card?.current ?? null, patch, turn),
		error: null,
		...(remaining?.instruction || remaining?.["turn-end"]
			? { failures: remaining }
			: {}),
		updatedAt: time,
	};
}

/**
 * Apply one goal move, in place. The host rejects a move the card cannot express; the
 * fold stays total so a replayed or hand-written record can never throw.
 */
function applyGoalChange(
	carried: TimelineEntry[],
	local: TimelineEntry[],
	change: SidecarPatch["goalChange"],
	turn: number,
	time: number,
): void {
	if (change === undefined) return;
	if (change.action === "set") {
		// edge case: the host rejects a second goal before it reaches the log.
		if (goalsOf(carried, local).length > 0) return;
		local.push({ kind: "goal", turn, text: change.text, at: time });
		return;
	}
	if (change.action === "resume") {
		// Only an earlier goal is a resume target: the newest goal is where the session
		// already is, and re-appending it would be a duplicate. A returned-to goal can make
		// its own text appear earlier, which must not make it resumable again.
		const goals = goalsOf(carried, local);
		const newest = goals.at(-1)?.text;
		if (newest === undefined || newest === change.goal) return;
		if (!goals.slice(0, -1).some(({ text }) => text === change.goal)) return;
		local.push({ kind: "goal", turn, text: change.goal, at: time });
		return;
	}
	if (change.action === "replace") {
		local.push({ kind: "goal", turn, text: change.text, at: time });
		return;
	}
	// A rename sharpens the newest goal in place, including one carried from a handoff.
	const newestLocal = local.findLastIndex(({ kind }) => kind === "goal");
	if (newestLocal !== -1) {
		local[newestLocal] = { ...local[newestLocal], text: change.text };
		return;
	}
	const newestCarried = carried.findLastIndex(({ kind }) => kind === "goal");
	// edge case: only a hand-written record renames a card without a goal.
	if (newestCarried !== -1) {
		carried[newestCarried] = { ...carried[newestCarried], text: change.text };
	}
}

/** Every goal of the combined timeline, in the order the card shows them. */
function goalsOf(
	carried: readonly TimelineEntry[],
	local: readonly TimelineEntry[],
): TimelineEntry[] {
	return [...carried, ...local].filter(({ kind }) => kind === "goal");
}

/**
 * Apply resolutions first, then additions: an added problem with the same text reopens
 * the resolved row instead of duplicating it.
 */
function applyProblems(
	existing: readonly Problem[],
	patch: SidecarPatch,
	commandId: string,
	turn: number,
	goal: TimelineEntry | undefined,
	time: number,
): Problem[] {
	const resolved = new Set(patch.resolveProblems ?? []);
	const problems = existing.map((problem) =>
		resolved.has(problem.id) ? { ...problem, resolvedTurn: turn } : problem,
	);
	for (const [index, text] of (patch.addProblems ?? []).entries()) {
		const at = problems.findIndex((problem) => sameText(problem.text, text));
		if (at !== -1) {
			const { resolvedTurn: _resolved, ...reopened } = problems[at];
			problems[at] = reopened;
			continue;
		}
		problems.push(
			goal === undefined
				? { id: `${commandId}:problem:${index}`, text, turn, at: time }
				: {
						id: `${commandId}:problem:${index}`,
						text,
						turn,
						at: time,
						goalTurn: goal.turn,
						// A problem of a carried goal must name that session, so the client can
						// tell the goal apart from a local one with the same turn number.
						...(goal.session === undefined
							? {}
							: { goalSession: goal.session }),
					},
		);
	}
	return problems;
}

/** Attach one live block to the current turn, replacing the previous block on a new request. */
function applyCurrent(
	current: SidecarCard["current"],
	patch: SidecarPatch,
	turn: number,
): SidecarCard["current"] {
	const instruction = patch.setInstruction;
	const outcome = patch.setOutcome;
	const nextSteps = patch.setNextSteps;
	// edge case: a block carried from another session never merges with a local turn of the same number.
	const own = current?.session === undefined ? current : null;
	if (instruction !== undefined) {
		const keepOutcome =
			own?.turn === turn &&
			patch.revision !== undefined &&
			own.outcomeRevision === patch.revision;
		const resolvedNextSteps =
			nextSteps ?? (keepOutcome ? own.nextSteps : undefined);
		return {
			turn,
			...(patch.revision === undefined
				? {}
				: { instructionRevision: patch.revision }),
			instruction,
			...(keepOutcome
				? {
						outcome: outcome ?? own.outcome,
						outcomeRevision: patch.revision,
					}
				: { outcome: outcome ?? null }),
			...(resolvedNextSteps !== undefined && resolvedNextSteps.length > 0
				? { nextSteps: resolvedNextSteps }
				: {}),
		};
	}
	if (outcome === undefined) return current;
	// edge case: the turn-end call can arrive without a request of the same turn, e.g.
	// after a lost instruction call.
	const result = {
		outcome,
		...(patch.revision === undefined
			? {}
			: { outcomeRevision: patch.revision }),
		...(nextSteps !== undefined && nextSteps.length > 0 ? { nextSteps } : {}),
	};
	if (own === null || own.turn !== turn) {
		return { turn, instruction: null, ...result };
	}
	const { nextSteps: _previousNextSteps, ...withoutNextSteps } = own;
	return { ...withoutNextSteps, ...result };
}

/** Whether a seed's entries already name the session they came from. */
function carriesSessions(card: SidecarCard): boolean {
	return (
		card.timeline.some((entry) => entry.session !== undefined) ||
		card.problems.some((entry) => entry.session !== undefined)
	);
}

/**
 * Renumber a seed written before entries carried their source session: the old fold
 * put every carried turn into the negative range ahead of this session's turns, and
 * replaying such a log must not interleave it with the local timeline.
 * @param card - the untagged seed card.
 * @returns the card with its timeline renumbered.
 */
function legacyCarriedCard(card: SidecarCard): SidecarCard {
	const count = card.timeline.length;
	return {
		...card,
		problems: card.problems.map((problem) => ({ ...problem, unlocated: true })),
		timeline: card.timeline.map((entry, index) => ({
			...entry,
			turn: index - count,
		})),
	};
}

/**
 * The card's language: the first recorded tag wins, so a later proposal never renames it.
 * @param current - the card's language, or null while it has none.
 * @param proposed - a tag the model proposed, already trimmed and format-checked.
 * @returns the language the next card carries.
 */
export function lockedLanguage(
	current: string | null,
	proposed: string | undefined,
): string | null {
	return current ?? proposed ?? null;
}

/** Identity of one card item's text: case- and surrounding-whitespace-insensitive. */
export function itemKey(text: string): string {
	return text.trim().toLowerCase();
}

function sameText(left: string, right: string): boolean {
	return itemKey(left) === itemKey(right);
}

/** Join the visible text blocks of a message; reasoning and tool calls stay out. */
function textOf(content: readonly ContentBlock[]): string {
	return content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

/**
 * Cap stored message text at {@link TEXT_LIMIT}: the first 500 and last 1,500 characters.
 * @param text - raw message text.
 * @returns the text unchanged when short enough.
 */
export function capText(text: string): string {
	if (text.length <= TEXT_LIMIT) return text;
	return text.slice(0, TEXT_HEAD) + text.slice(-TEXT_TAIL);
}
