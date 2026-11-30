import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import type { TurnEndReason } from "@deepseek-ai/dsh-session";
import type { SessionLogSnapshot } from "@deepseek-ai/dsh-session-query";

/**
 * Bounds on quoted text. The Goal and older turns quote a head and a tail of the user's
 * ask; the last RECENT_TURNS use a larger budget so the receiving agent still reads the
 * actual words.
 */
const ASK_HEAD = 500;
const ASK_TAIL = 300;
const OUTCOME_LIMIT = 240;
const FAILURE_HEAD = 120;
const FAILURE_TAIL = 80;
const RECENT_TURNS = 5;
const RECENT_HEAD = 1200;
const RECENT_TAIL = 400;
/** The last turn is quoted in full up to this cap, split head/tail like the others. */
const LAST_HEAD = 15000;
const LAST_TAIL = 5000;
/**
 * Bounds that keep a brief small however long the handoff chain is: each section
 * keeps only its newest entries and names how many it dropped.
 */
const OLDER_TURNS = 30;
const FAILURE_MAX = 20;
const SCRATCH_FILE_MAX = 100;

/** The first line of every handoff follow-up; names the parent session and its brief. */
const INSTRUCTION_LINE = /^The handoff brief for session (\S+) is at (.+)\.$/;

export interface RenderedHandoff {
	readonly markdown: string;
	readonly turns: number;
}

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

interface Failure {
	readonly arc: TurnArc;
	readonly seq: number;
	readonly text: string;
}

/**
 * Id of the session whose brief this session was started from, read from the
 * handoff follow-up it received.
 */
export function parentSessionId(
	snapshot: SessionLogSnapshot,
): string | undefined {
	for (const event of snapshot.events) {
		if (event.type !== "user/message" || event.data.source.kind !== "user")
			continue;
		const text = blockText(event.data.content);
		if (text === "") continue;
		// Only the session's first user message can be the handoff follow-up.
		const match = INSTRUCTION_LINE.exec(text.split("\n", 1)[0]);
		return match === null ? undefined : match[1];
	}
	return undefined;
}

/**
 * Renders one brief for a handoff chain.
 * @param snapshots - Session logs, oldest ancestor first, the handed-off session last.
 */
export function renderHandoff(
	snapshots: readonly SessionLogSnapshot[],
	scratchFiles: ReadonlyMap<string, ScratchListing> = new Map(),
): RenderedHandoff {
	const turns: TurnArc[] = [];
	const failures: Failure[] = [];
	let goal = "";
	let eventCount = 0;

	for (const snapshot of snapshots) {
		const sessionId = String(snapshot.session.id);
		const byId = new Map<number, TurnArc>();
		const callNames = new Map<string, string>();
		let open: TurnArc | undefined;
		let sawUserMessage = false;
		eventCount += snapshot.events.length;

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
					if (event.data.source.kind !== "user") break;
					const text = blockText(event.data.content);
					if (text === "") break;
					const instruction = sawUserMessage
						? null
						: INSTRUCTION_LINE.exec(text.split("\n", 1)[0]);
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
				case "tool/call": {
					callNames.set(event.data.callId, event.data.name);
					break;
				}
				case "tool/result": {
					const arc = byId.get(event.data.turn);
					if (arc === undefined) break;
					arc.lastSeq = event.seq;
					if (event.data.message.isError !== true) break;
					if (arc.isHandoff) break;
					const callId = event.data.message.toolCallId;
					const name = callNames.get(callId);
					failures.push({
						arc,
						seq: event.seq,
						text: `tool \`${name === undefined ? callId : name}\`: ${elide(flatten(errorReason(event.data.error)), FAILURE_HEAD, FAILURE_TAIL)}`,
					});
					break;
				}
				default:
					break;
			}
		}
	}

	const work = turns.filter((turn) => !turn.isHandoff);
	work.forEach((turn, index) => {
		turn.index = index + 1;
	});

	const current = snapshots[snapshots.length - 1];
	const id = String(current.session.id);
	const cwd = current.session.cwd;
	const lines = [
		`# Handoff — ${id}`,
		"",
		`- session: \`${id}\``,
		...(snapshots.length > 1
			? [
					`- chain: ${snapshots.map((snapshot) => `\`${String(snapshot.session.id)}\``).join(" → ")}`,
				]
			: []),
		`- cwd: \`${cwd === undefined ? "unknown" : cwd}\``,
		`- created: ${new Date(current.session.createdAt).toISOString()}`,
		`- events: ${eventCount}`,
		`- turns: ${work.length}`,
		"",
		"Cut text (`[N chars omitted]`) and omitted turns, messages or failures are still in the session logs. When the brief lacks context you need, look it up with the session tools if they are available: `session_event_read` (`session_id`, `seq`) reads one event in full, `session_event_search` (`session_id`, `query`, `seq_from`, `seq_to`) searches a seq range. Seqs count per session: always pass the `session_id` from the `### Session` heading above a seq; without it the tools read your own session.",
		"",
		"## Goal",
		"",
		goal === "" ? "none" : goal,
		"",
		"## Turns",
		"",
		work.length === 0 ? "none" : turnList(work),
		"",
		"## Failures",
		"",
		failures.length === 0 ? "none" : failureList(failures),
		"",
		"## Scratch files",
		"",
		scratchSection(snapshots, scratchFiles),
	];

	return { markdown: `${lines.join("\n")}\n`, turns: work.length };
}

export function handoffInstruction(sessionId: string, file: string): string {
	return [
		`The handoff brief for session ${sessionId} is at ${file}.`,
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

/**
 * The last turn in full, RECENT_TURNS before it at length, OLDER_TURNS before those
 * flattened, the rest counted per session with their seq range.
 */
function turnList(work: readonly TurnArc[]): string {
	const firstKept = Math.max(work.length - (RECENT_TURNS + OLDER_TURNS), 0);
	const tier = (position: number): "last" | "recent" | "older" =>
		position === work.length - 1
			? "last"
			: position >= work.length - RECENT_TURNS
				? "recent"
				: "older";
	return sessionRuns(work, (turn) => turn.sessionId)
		.map(({ sessionId, items }) => {
			// `index` is the 1-based position in `work`.
			const dropped = items.filter((turn) => turn.index - 1 < firstKept);
			const blocks = items
				.filter((turn) => turn.index - 1 >= firstKept)
				.map((turn) => turnBlock(turn, tier(turn.index - 1)));
			if (dropped.length > 0) {
				blocks.unshift(
					`… ${dropped.length} earlier turns omitted (seq ${dropped[0].firstSeq}–${dropped[dropped.length - 1].lastSeq})`,
				);
			}
			return sessionHeading(sessionId, blocks);
		})
		.join("\n\n");
}

/** The newest FAILURE_MAX failures grouped by session, the rest counted. */
function failureList(failures: readonly Failure[]): string {
	const kept = failures.slice(-FAILURE_MAX);
	const dropped = failures.length - kept.length;
	const groups = sessionRuns(kept, (failure) => failure.arc.sessionId).map(
		({ sessionId, items }) =>
			sessionHeading(sessionId, [
				items
					.map(
						({ arc, seq, text }) => `- **T${arc.index}** (seq ${seq}) ${text}`,
					)
					.join("\n"),
			]),
	);
	if (dropped > 0) groups.unshift(`- … ${dropped} older failures omitted`);
	return groups.join("\n\n");
}

/**
 * The last turn quotes every user message and the reply in full, recent turns quote every
 * ask and the reply at length, older turns flatten the first ask and the reply. Roles are
 * labelled so an unanswered ask is never mistaken for a reply; each label names its seq.
 */
function turnBlock(turn: TurnArc, tier: "last" | "recent" | "older"): string {
	const kind = turn.reason === undefined ? "unfinished" : turn.reason.kind;
	const quote = (text: string): string =>
		tier === "last"
			? elide(text, LAST_HEAD, LAST_TAIL)
			: elide(text, RECENT_HEAD, RECENT_TAIL);
	// edge case: older turns quote only the first ask, so the rest are counted.
	const asks = tier === "older" ? turn.asks.slice(0, 1) : turn.asks;
	const user = asks.map(({ text, seq }) =>
		tier === "older"
			? `**User (seq ${seq}):** ${elide(flatten(text), ASK_HEAD, ASK_TAIL)}`
			: `**User (seq ${seq}):**\n\n${quote(text)}`,
	);
	const skipped = turn.asks.slice(asks.length);
	if (skipped.length > 0) {
		user.push(
			`… ${skipped.length} more user messages omitted (seq ${skipped.map(({ seq }) => seq).join(", ")})`,
		);
	}
	const outcome = turn.outcome;
	const reply =
		outcome === undefined || outcome.text.trim() === ""
			? "**Assistant:** (no reply)"
			: tier === "older"
				? `**Assistant (seq ${outcome.seq}):** ${clip(outcome.text, OUTCOME_LIMIT)}`
				: `**Assistant (seq ${outcome.seq}):**\n\n${quote(outcome.text)}`;
	return `#### T${turn.index} [${kind}] (seq ${turn.firstSeq}–${turn.lastSeq})\n\n${[...user, reply].join("\n\n")}`;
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

function errorReason(
	error: { name: string; code: string; reason?: string } | undefined,
): string {
	if (error === undefined) return "failed";
	if (error.reason === undefined) return error.code;
	return error.reason;
}

/** One session's scratch directory and the names of its top-level files. */
export interface ScratchListing {
	readonly dir: string;
	readonly names: readonly string[];
}

/** One group per session with files: its id, its directory once, then the file names. */
function scratchSection(
	snapshots: readonly SessionLogSnapshot[],
	scratchFiles: ReadonlyMap<string, ScratchListing>,
): string {
	const groups: { sessionId: string; dir: string; names: string[] }[] = [];
	for (const snapshot of snapshots) {
		const sessionId = String(snapshot.session.id);
		const listing = scratchFiles.get(sessionId);
		if (listing === undefined || listing.names.length === 0) continue;
		groups.push({ sessionId, dir: listing.dir, names: [...listing.names] });
	}
	if (groups.length === 0) return "none";
	// Keep the newest SCRATCH_FILE_MAX names, dropping from the oldest group first.
	let dropped =
		groups.reduce((sum, group) => sum + group.names.length, 0) -
		SCRATCH_FILE_MAX;
	const omitted = Math.max(dropped, 0);
	while (dropped > 0) {
		const first = groups[0];
		const cut = Math.min(dropped, first.names.length);
		first.names.splice(0, cut);
		dropped -= cut;
		if (first.names.length === 0) groups.shift();
	}
	const blocks = groups.map(
		({ sessionId, dir, names }) =>
			`### Session \`${sessionId}\`\n\nDirectory: \`${dir}/\`\n\n${names
				.map((name) => `- \`${name}\``)
				.join("\n")}`,
	);
	if (omitted > 0) blocks.unshift(`- … ${omitted} files omitted`);
	return blocks.join("\n\n");
}
