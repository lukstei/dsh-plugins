import { boundContextSummary, type ContentBlock } from "@deepseek-ai/dsh-llm";
import type { SessionEvent, TurnEndReason } from "@deepseek-ai/dsh-session";
import type { SessionLogSnapshot } from "@deepseek-ai/dsh-session-query";
import { scratchDirectory } from "@lukstei/dsh-scratch-dir";
import { commandRuns } from "@lukstei/dsh-util/folds";
import {
	GIT_REVIEW_RECORD,
	gitReviewArgsSchema,
	type ReviewOrigin,
} from "@lukstei/dsh-util/hack/git-review-record";
import { reviewCommit, shortSha } from "@lukstei/dsh-util/review";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";

/**
 * Bounds on quoted text. Quotes keep a head and a tail; the last RECENT_TURNS use a
 * larger budget so the receiving agent still reads the actual words.
 */
const ASK_HEAD = 500;
const ASK_TAIL = 300;
const OUTCOME_LIMIT = 240;
/** Per user message before the recent turns; no message is ever dropped. */
const OLD_ASK_HEAD = 600;
const OLD_ASK_TAIL = 200;
const RECENT_TURNS = 5;
const RECENT_HEAD = 1200;
const RECENT_TAIL = 400;
/** The last turn is quoted in full up to this cap, split head/tail like the others. */
const LAST_HEAD = 15000;
const LAST_TAIL = 5000;
/**
 * Bounds on how much a long handoff chain adds: replies and commits keep only their
 * newest entries. User messages carry the constraints, so all of them stay.
 */
const OLDER_TURNS = 30;
const COMMIT_MAX = 50;
/** Replies kept for the last work turns of each frozen ancestor session. */
const COMPACT_REPLIES = 5;

/** The first line of legacy handoff follow-ups, before sessions carried the parent in their source. */
const LEGACY_INSTRUCTION_LINE =
	/^The handoff brief for session (\S+) is at (.+)\.$/;

/** Producer-owned source of the follow-up that starts a handed-off session. */
export interface HandoffMessageSource {
	readonly kind: "handoff";
	readonly form: "notice";
	readonly summary: string;
	readonly parentSessionId: string;
}

declare module "@deepseek-ai/dsh-llm" {
	interface MessageSourceMap {
		handoff: HandoffMessageSource;
	}
}

export function handoffSource(parentSessionId: string): HandoffMessageSource {
	return {
		kind: "handoff",
		form: "notice",
		summary: boundContextSummary(
			`Handoff brief from session ${parentSessionId}`,
		),
		parentSessionId,
	};
}

export interface RenderedHandoff {
	readonly markdown: string;
	readonly turns: number;
}

/** Frozen portions of the brief a handed-off session received when it was created. */
export interface PreviousBrief {
	readonly goal: string;
	readonly earlier: string;
}

export interface HandoffInput {
	readonly current: SessionLogSnapshot;
	readonly currentCwd: string;
	readonly earlier: string;
	readonly goal: string;
	readonly sessionCount: number;
}

type Tier = "last" | "recent" | "older" | "asks";

interface TurnArc {
	readonly turn: number;
	readonly sessionId: string;
	/** Running number across the whole chain; assigned after collection. */
	index: number;
	/** Seq of the turn's first and last event in its session log. */
	readonly firstSeq: number;
	lastSeq: number;
	/** Every user message of the turn, in order. */
	asks: Quote[];
	/** The last assistant message of the turn; `undefined` until one arrives. */
	outcome: Quote | undefined;
	reason: TurnEndReason | undefined;
	/** The turn only read a parent brief; it carries no work of its own. */
	isHandoff: boolean;
}

/** Message text and the seq of its event in the session log. */
interface Quote {
	readonly text: string;
	readonly seq: number;
}

/** One Git review card the session presented. */
interface PresentedCommit {
	readonly sessionId: string;
	readonly seq: number;
	readonly scope: PresentedReviewScope;
}

/**
 * The successful `git-review` command runs of one session log, in order, one per call.
 * A run replayed by an earlier handoff carries the origin its card was first presented on.
 */
export function gitReviewRuns(snapshot: SessionLogSnapshot): {
	callId: string;
	turn: number;
	seq: number;
	scope: PresentedReviewScope;
	origin: ReviewOrigin | undefined;
}[] {
	const runs = new Map<
		string,
		{
			callId: string;
			turn: number;
			seq: number;
			scope: PresentedReviewScope;
			origin: ReviewOrigin | undefined;
		}
	>();
	for (const run of commandRuns(snapshot.events, GIT_REVIEW_RECORD)) {
		const parsed = gitReviewArgsSchema.safeParse(run.payload);
		if (!parsed.success || runs.has(parsed.data.callId)) continue;
		runs.set(parsed.data.callId, {
			callId: parsed.data.callId,
			turn: parsed.data.turn,
			scope: parsed.data.scope,
			origin: parsed.data.origin,
			seq: run.seq,
		});
	}
	return [...runs.values()];
}

export interface ParentState {
	/** The first user message has been seen, so the parent is final. */
	readonly settled: boolean;
	readonly parent: string | null;
}

export const NO_PARENT: ParentState = { settled: false, parent: null };

/**
 * Reads the parent from the handoff follow-up, which can only be the first message.
 * Older logs carry the parent id in the instruction text instead of the source.
 */
export function foldParent(
	state: ParentState,
	event: SessionEvent,
): ParentState {
	if (state.settled || event.type !== "user/message") return state;
	const source = event.data.source;
	if (source.kind === "handoff") {
		const parent = source.parentSessionId;
		return {
			settled: true,
			parent: typeof parent === "string" && parent !== "" ? parent : null,
		};
	}
	if (source.kind !== "user") return state;
	const text = blockText(event.data.content);
	if (text === "") return state;
	const match = LEGACY_INSTRUCTION_LINE.exec(text.split("\n", 1)[0]);
	return { settled: true, parent: match === null ? null : match[1] };
}

/** Id of the session whose brief this session was started from. */
export function parentSessionId(
	snapshot: SessionLogSnapshot,
): string | undefined {
	const { parent } = snapshot.events.reduce(foldParent, NO_PARENT);
	return parent === null ? undefined : parent;
}

/**
 * The exact text of the last assistant message in a session log that has
 * non-whitespace text, the reply the user last saw.
 * @param snapshot - session log to scan.
 * @returns the message's joined text blocks, or `undefined` when none has text.
 */
export function lastAssistantMessageText(
	snapshot: SessionLogSnapshot,
): string | undefined {
	for (let index = snapshot.events.length - 1; index >= 0; index--) {
		const event = snapshot.events[index];
		if (event.type !== "assistant/message") continue;
		const text = blockText(event.data.message.content);
		if (text.trim() !== "") return text;
	}
	return undefined;
}

interface SessionSummary {
	readonly id: string;
	readonly turns: readonly TurnArc[];
	readonly goal: string;
	readonly commits: readonly PresentedCommit[];
}

/**
 * Reads the frozen sections out of the brief a session received when it was
 * created. Returns `undefined` for older formats or a malformed file.
 * @param markdown - previous brief contents.
 */
export function parsePreviousBrief(
	markdown: string,
): PreviousBrief | undefined {
	const firstSection = markdown.search(/\n## /);
	const header =
		firstSection === -1 ? markdown : markdown.slice(0, firstSection);
	if (!/^- sessions: \d+$/m.test(header)) return undefined;
	const goal = markdownSection(markdown, "## Original goal");
	const earlierSection = markdownSection(markdown, "## Earlier sessions");
	if (goal === undefined || earlierSection === undefined) return undefined;
	const earlier = earlierSection === "none" ? "" : earlierSection;
	if (earlier !== "" && !/^### Session `/m.test(earlier)) return undefined;
	return { goal: goal === "none" ? "" : goal, earlier };
}

/**
 * Whether the frozen earlier-sessions text contains at least one rendered work
 * turn. Compact blocks flatten their quotes, so a turn heading at the start of
 * a line can only be a rendered turn.
 * @param earlier - frozen `## Earlier sessions` section text.
 */
export function earlierHasWork(earlier: string): boolean {
	return /^#### T\d+ \[/m.test(earlier);
}

function markdownSection(
	markdown: string,
	heading: string,
): string | undefined {
	const marker = `\n${heading}\n`;
	const start = markdown.indexOf(marker);
	if (start === -1) return undefined;
	const rest = markdown.slice(start + marker.length);
	const next = rest.search(/\n## /);
	const body = (next === -1 ? rest : rest.slice(0, next)).trim();
	return body === "" ? undefined : body;
}

/**
 * The first user prompt of one session, clipped to the goal bounds.
 * @param snapshot - session log to fold.
 */
export function sessionGoal(snapshot: SessionLogSnapshot): string {
	return foldSession(snapshot).goal;
}

/**
 * Renders one frozen ancestor block: every ask flattened and the replies of its
 * last COMPACT_REPLIES work turns.
 * @param snapshot - ancestor session log.
 * @param fallbackCwd - working directory to use when the header carries none.
 */
export function renderCompactSession(
	snapshot: SessionLogSnapshot,
	fallbackCwd: string,
): string {
	const summary = foldSession(snapshot);
	return renderSessionBlock(
		summary,
		ancestorScratchDirectory(snapshot, fallbackCwd),
		compactTurnList(summary.turns),
	);
}

/**
 * Renders one brief for the handed-off session, with frozen earlier sessions and
 * the current session in today's detail tiers.
 * @param input - current snapshot, frozen sections and session count.
 */
export function renderHandoff(input: HandoffInput): RenderedHandoff {
	const summary = foldSession(input.current);
	const uniqueCommits = summary.commits.filter(
		(commit, index) =>
			summary.commits.findIndex(
				(other) =>
					other.scope.repository === commit.scope.repository &&
					reviewCommit(other.scope).sha === reviewCommit(commit.scope).sha,
			) === index,
	);
	const current = input.current;
	const id = summary.id;
	const cwd = current.session.cwd;
	const detail = renderSessionBlock(
		summary,
		scratchDirectory(input.currentCwd, id),
		detailTurnList(summary.turns),
	);
	const lines = [
		`# Handoff — ${id}`,
		"",
		`- session: \`${id}\``,
		`- sessions: ${input.sessionCount}`,
		`- cwd: \`${cwd === undefined ? "unknown" : cwd}\``,
		`- created: ${new Date(current.session.createdAt).toISOString()}`,
		`- commits: ${uniqueCommits.length}`,
		"",
		"Cut text (`[N chars omitted]`) and omitted turns or messages are still in the session logs. When the brief lacks context you need, look it up with the session tools if they are available: `session_event_read` (`session_id`, `seq`) reads one event in full, `session_event_search` (`session_id`, `query`, `seq_from`, `seq_to`) searches a seq range. Seqs count per session: always pass the `session_id` from the `### Session` heading above a seq; without it the tools read your own session.",
		"",
		"## Original goal",
		"",
		input.goal === "" ? "none" : input.goal,
		"",
		"## Earlier sessions",
		"",
		input.earlier === "" ? "none" : input.earlier,
		"",
		"## Handed-off session",
		"",
		detail,
		"",
		"## Commits",
		"",
		commitList(uniqueCommits),
	];

	return {
		markdown: `${lines.join("\n")}\n`,
		turns: summary.turns.length,
	};
}

function foldSession(snapshot: SessionLogSnapshot): SessionSummary {
	const turns: TurnArc[] = [];
	const commits: PresentedCommit[] = [];
	let goal = "";
	const sessionId = String(snapshot.session.id);
	const byId = new Map<number, TurnArc>();
	let open: TurnArc | undefined;
	let sawUserMessage = false;
	for (const run of gitReviewRuns(snapshot)) {
		commits.push({ sessionId, seq: run.seq, scope: run.scope });
	}
	for (const event of snapshot.events) {
		switch (event.type) {
			case "turn/start": {
				const opened: TurnArc = {
					turn: event.data.turn,
					sessionId,
					index: 0,
					firstSeq: event.seq,
					lastSeq: event.seq,
					asks: [],
					outcome: undefined,
					reason: undefined,
					isHandoff: false,
				};
				turns.push(opened);
				byId.set(event.data.turn, opened);
				// edge case: `user/message` carries no turn number, so it is attributed
				// to the most recently opened turn.
				open = opened;
				break;
			}
			case "user/message": {
				const source = event.data.source;
				if (source.kind === "handoff") {
					sawUserMessage = true;
					if (open !== undefined) open.isHandoff = true;
					break;
				}
				if (source.kind !== "user") break;
				const text = blockText(event.data.content);
				if (text === "") break;
				const instruction = sawUserMessage
					? null
					: LEGACY_INSTRUCTION_LINE.exec(text.split("\n", 1)[0]);
				sawUserMessage = true;
				if (instruction !== null) {
					if (open !== undefined) open.isHandoff = true;
					break;
				}
				if (goal === "") goal = elide(flatten(text), ASK_HEAD, ASK_TAIL);
				if (open !== undefined) {
					open.asks.push({ text, seq: event.seq });
					open.lastSeq = event.seq;
				}
				break;
			}
			case "assistant/message": {
				const arc = byId.get(event.data.turn);
				if (arc === undefined) break;
				// The last text-bearing step of a turn is the answer the user saw.
				arc.outcome = {
					text: blockText(event.data.message.content),
					seq: event.seq,
				};
				arc.lastSeq = event.seq;
				break;
			}
			case "turn/end": {
				const arc = byId.get(event.data.turn);
				if (arc === undefined) break;
				arc.reason = event.data.reason;
				arc.lastSeq = event.seq;
				break;
			}
			case "tool/result": {
				const arc = byId.get(event.data.turn);
				if (arc !== undefined) arc.lastSeq = event.seq;
				break;
			}
			default:
				break;
		}
	}
	const work = turns.filter((turn) => !turn.isHandoff);
	work.forEach((turn, index) => {
		turn.index = index + 1;
	});
	return { id: sessionId, turns: work, goal, commits };
}

function markdownLinkDestination(file: string): string {
	const encoded = file.replace(/[<>#?]/gu, (char) => encodeURIComponent(char));
	return /[\s()]/u.test(file) ? `<${encoded}>` : encoded;
}

export function handoffInstruction(file: string): string {
	return [
		`Read the [handoff brief](${markdownLinkDestination(file)}).`,
		"",
		'This session continues the session chain listed in that brief. Treat that chain and this session as one whole session: earlier work in the chain belongs to this session, and "this session" includes the whole chain.',
		"",
		"Read that file now, then reply with a short Markdown summary in this exact structure and stop:",
		"- **Goal:** <1-2 sentences>",
		"- **State:** <1-2 sentences>",
		"- **Next:** <1-2 sentences; if multiple options exist, list them as indented sub-bullets>",
		"",
		"Do not start the work until the user confirms the next action.",
	].join("\n");
}

/** Consecutive runs of items that share a session, in order. */
function sessionRuns<T>(
	items: readonly T[],
	sessionOf: (item: T) => string,
): { sessionId: string; items: T[] }[] {
	const runs: { sessionId: string; items: T[] }[] = [];
	for (const item of items) {
		const sessionId = sessionOf(item);
		const last = runs.at(-1);
		if (last !== undefined && last.sessionId === sessionId)
			last.items.push(item);
		else runs.push({ sessionId, items: [item] });
	}
	return runs;
}

/** Seqs count per session, so every seq sits under the heading naming its session. */
function sessionHeading(sessionId: string, blocks: readonly string[]): string {
	return [`### Session \`${sessionId}\``, ...blocks].join("\n\n");
}

/** Today's detail tiers, computed within one session. */
function detailTurnList(work: readonly TurnArc[]): string {
	if (work.length === 0) return "none";
	const firstReplied = work.length - (RECENT_TURNS + OLDER_TURNS);
	const tier = (position: number): Tier =>
		position === work.length - 1
			? "last"
			: position >= work.length - RECENT_TURNS
				? "recent"
				: position >= firstReplied
					? "older"
					: "asks";
	const isDropped = (turn: TurnArc): boolean =>
		turn.index - 1 < firstReplied && turn.asks.length === 0;
	const dropped = work.filter(isDropped);
	const blocks = work
		.filter((turn) => !isDropped(turn))
		.map((turn) => turnBlock(turn, tier(turn.index - 1)));
	if (dropped.length > 0) {
		blocks.unshift(
			`… ${dropped.length} earlier turns omitted (seq ${dropped[0].firstSeq}–${dropped[dropped.length - 1].lastSeq})`,
		);
	}
	return blocks.join("\n\n");
}

/** One frozen ancestor: every ask flattened, replies only for its newest turns. */
function compactTurnList(work: readonly TurnArc[]): string {
	if (work.length === 0) return "none";
	const repliedFrom = work.length - COMPACT_REPLIES;
	const isDropped = (turn: TurnArc): boolean =>
		turn.index - 1 < repliedFrom && turn.asks.length === 0;
	const dropped = work.filter(isDropped);
	const blocks: string[] = [];
	if (dropped.length > 0) {
		blocks.push(
			`… ${dropped.length} earlier turns omitted (seq ${dropped[0].firstSeq}–${dropped[dropped.length - 1].lastSeq})`,
		);
	}
	for (const turn of work) {
		if (isDropped(turn)) continue;
		const position = turn.index - 1;
		blocks.push(turnBlock(turn, position >= repliedFrom ? "older" : "asks"));
	}
	return blocks.join("\n\n");
}

function renderSessionBlock(
	summary: SessionSummary,
	directory: string | undefined,
	body: string,
): string {
	const parts = [`### Session \`${summary.id}\``];
	if (directory !== undefined) parts.push(`Directory: \`${directory}/\``);
	parts.push(body);
	return parts.join("\n\n");
}

function ancestorScratchDirectory(
	snapshot: SessionLogSnapshot,
	fallbackCwd: string,
): string | undefined {
	const cwd =
		snapshot.session.cwd === undefined ? fallbackCwd : snapshot.session.cwd;
	return scratchDirectory(cwd, String(snapshot.session.id));
}

/** The newest COMMIT_MAX commits grouped by session, the rest counted. */
function commitList(commits: readonly PresentedCommit[]): string {
	if (commits.length === 0) return "none";
	const kept = commits.slice(-COMMIT_MAX);
	const dropped = commits.length - kept.length;
	const groups = sessionRuns(kept, (commit) => commit.sessionId).map(
		({ sessionId, items }) =>
			sessionHeading(sessionId, [
				items
					.map(({ seq, scope }) => {
						const commit = reviewCommit(scope);
						return `- \`${shortSha(commit.sha)}\` ${commit.subject} (seq ${seq}, \`${scope.repository}\`)`;
					})
					.join("\n"),
			]),
	);
	if (dropped > 0) groups.unshift(`- … ${dropped} older commits omitted`);
	return groups.join("\n\n");
}

/**
 * Every tier quotes every user message. The last turn quotes them and the reply in full,
 * recent turns at length, older turns flattened; the oldest have no reply. Roles are
 * labelled so an unanswered ask is never mistaken for a reply; each label names its seq.
 */
function turnBlock(turn: TurnArc, tier: Tier): string {
	const kind = turn.reason === undefined ? "unfinished" : turn.reason.kind;
	const quote = (text: string): string =>
		tier === "last"
			? elide(text, LAST_HEAD, LAST_TAIL)
			: elide(text, RECENT_HEAD, RECENT_TAIL);
	const flat = tier === "older" || tier === "asks";
	const parts = turn.asks.map(({ text, seq }) =>
		flat
			? `**User (seq ${seq}):** ${elide(flatten(text), OLD_ASK_HEAD, OLD_ASK_TAIL)}`
			: `**User (seq ${seq}):**\n\n${quote(text)}`,
	);
	if (tier !== "asks") {
		const outcome = turn.outcome;
		parts.push(
			outcome === undefined || outcome.text.trim() === ""
				? "**Assistant:** (no reply)"
				: flat
					? `**Assistant (seq ${outcome.seq}):** ${clip(outcome.text, OUTCOME_LIMIT)}`
					: `**Assistant (seq ${outcome.seq}):**\n\n${quote(outcome.text)}`,
		);
	}
	return `#### T${turn.index} [${kind}] (seq ${turn.firstSeq}–${turn.lastSeq})\n\n${parts.join("\n\n")}`;
}

function blockText(blocks: readonly ContentBlock[]): string {
	const parts: string[] = [];
	for (const block of blocks) {
		if (block.type === "text") parts.push(block.text);
	}
	return parts.join("\n");
}

/** Collapses whitespace so a quote fits on one line, then cuts it. */
function clip(value: string, limit: number): string {
	const flat = flatten(value);
	if (flat.length <= limit) return flat;
	return `${flat.slice(0, limit)} … [${flat.length - limit} chars omitted]`;
}

function flatten(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/**
 * Keeps `head` chars from the start and `tail` chars from the end, naming how much was
 * dropped. Raw text is preserved so the Tail keeps the shape of code blocks and tables.
 */
function elide(value: string, head: number, tail: number): string {
	const trimmed = value.trim();
	if (trimmed.length <= head + tail) return trimmed;
	const omitted = trimmed.length - head - tail;
	return `${trimmed.slice(0, head)} … [${omitted} chars omitted] … ${trimmed.slice(-tail)}`;
}
