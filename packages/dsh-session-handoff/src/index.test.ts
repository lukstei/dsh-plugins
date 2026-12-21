import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import type { ModelSelection } from "@deepseek-ai/dsh-agent";
import type { SessionCreateRequest } from "@deepseek-ai/dsh-api-session-controller";
import type {
	CommandDefinition,
	CommandInvocation,
} from "@deepseek-ai/dsh-commands";
import type { MessageSource } from "@deepseek-ai/dsh-llm";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	type SessionLogSnapshot,
	SessionQueryError,
	type SessionRecord,
} from "@deepseek-ai/dsh-session-query";
import { normalizeSessionTitle } from "@deepseek-ai/dsh-session-title";
import type { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import { assertLosslessJson } from "@lukstei/dsh-util/json";
import {
	handoffInstruction,
	handoffSource,
	lastAssistantMessageText,
	NO_PARENT,
	parentSessionId,
	parsePreviousBrief,
	foldParent as rawFoldParent,
	renderCompactSession,
	renderHandoff,
	sessionGoal,
} from "./handoff.ts";

const foldParent: typeof rawFoldParent = (state, event) => {
	assertLosslessJson(state);
	const next = rawFoldParent(state, event);
	assertLosslessJson(next);
	return next;
};

import * as plugin from "./index.ts";
import { formatLaunchResult, launchedSessionId } from "./launch.ts";
import {
	PARENT_MESSAGE_COMMAND_ID,
	PARENT_MESSAGE_RECORD,
} from "./parent-message.ts";

const CURRENT_ID = "session-11111111-2222-3333-4444-555555555555";
const TARGET_ID = "06542298-c989-417d-9ed4-fa5877768140";
const LAUNCHED_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const WORKSPACE_ID =
	"99999999-8888-7777-6666-555555555555" as unknown as WorkspaceId;
const CREATED = 1700000000000;
/** `maxTitleBytes` of the composition the plugin ships for. */
const TITLE_CAP = 80;
const MODEL = {
	provider: "deepseek",
	model: "V4-flash",
	reasoningEffort: "high",
} as unknown as ModelSelection;

// The events below follow the durable shapes in `SessionEventMap`; the cast skips
// the branded id types that only matter to producers.
const events = [
	{ type: "turn/start", seq: 1, time: CREATED, data: { turn: 1 } },
	{
		type: "user/message",
		seq: 2,
		time: CREATED,
		data: {
			id: "m1",
			role: "user",
			content: [{ type: "text", text: "Build the handoff command plugin" }],
			source: { kind: "user" },
		},
	},
	{
		type: "assistant/message",
		seq: 3,
		time: CREATED,
		data: {
			turn: 1,
			step: 1,
			message: {
				id: "m2",
				role: "assistant",
				content: [{ type: "text", text: "Writing the plugin now." }],
				source: { kind: "model" },
			},
			stream: [],
		},
	},
	{
		type: "tool/call",
		seq: 4,
		time: CREATED,
		data: {
			turn: 1,
			step: 1,
			callId: "c1",
			name: "write",
			arguments:
				'{"path":"/repo/app/packages/dsh-session-handoff/src/index.ts"}',
		},
	},
	{
		type: "tool/result",
		seq: 5,
		time: CREATED,
		data: {
			turn: 1,
			step: 1,
			message: {
				id: "m3",
				role: "tool",
				content: [],
				source: { kind: "tool" },
				toolCallId: "c1",
			},
		},
	},
	{
		type: "turn/end",
		seq: 6,
		time: CREATED,
		data: { turn: 1, reason: { kind: "completed" } },
	},
	{ type: "turn/start", seq: 7, time: CREATED, data: { turn: 2 } },
	{
		type: "user/message",
		seq: 8,
		time: CREATED,
		data: {
			id: "m4",
			role: "user",
			content: [{ type: "text", text: "Now add tests" }],
			source: { kind: "user" },
		},
	},
	{
		type: "assistant/message",
		seq: 9,
		time: CREATED,
		data: {
			turn: 2,
			step: 1,
			message: {
				id: "m5",
				role: "assistant",
				content: [{ type: "text", text: "Tests are in." }],
				source: { kind: "model" },
			},
			stream: [],
		},
	},
	{
		type: "tool/call",
		seq: 10,
		time: CREATED,
		data: {
			turn: 2,
			step: 1,
			callId: "c2",
			name: "bash",
			arguments: '{"command":"npm test"}',
		},
	},
	{
		type: "tool/result",
		seq: 11,
		time: CREATED,
		data: {
			turn: 2,
			step: 1,
			message: {
				id: "m6",
				role: "tool",
				content: [],
				source: { kind: "tool" },
				toolCallId: "c2",
				isError: true,
			},
			error: { name: "Error", code: "EXIT", reason: "command failed: exit 1" },
		},
	},
	{
		type: "turn/end",
		seq: 12,
		time: CREATED,
		data: { turn: 2, reason: { kind: "aborted", reason: "user" } },
	},
] as unknown as SessionEvent[];

const snapshot = {
	session: {
		version: 4,
		id: TARGET_ID,
		createdAt: CREATED,
		cwd: "/repo/app",
		isSeeded: false,
	},
	inheritedEventCount: 0,
	events,
} as unknown as SessionLogSnapshot;

interface ProjectionUnit {
	readonly key: string;
	readonly init: () => unknown;
	readonly apply: (state: unknown, event: SessionEvent) => unknown;
	readonly wire: { readonly view: (state: unknown) => unknown };
}

interface Harness {
	readonly projections: ProjectionUnit[];
	readonly definition: CommandDefinition;
	readonly followups: unknown[];
	readonly created: SessionCreateRequest[];
	readonly selections: ModelSelection[];
	/** Calls into the `llm` service, in order. */
	readonly llmCalls: string[];
	readonly read: string[];
	readonly listed: string[];
	readonly kanban: string[];
	readonly appended: { type: string; data: unknown }[];
	/** Appended record and follow-up order: `run:<name>`, `command/done`, or `followup`. */
	readonly order: string[];
	readonly ctx: Context;
	readonly launched: object;
	readonly titles: { sessionId: unknown; title: string }[];
	readonly archived: string[];
}

async function setup(
	cwd: string,
	sessions: readonly SessionRecord[],
	options: {
		readonly resolveError?: string;
		readonly unassigned?: boolean;
		readonly projectedAgentPreset?: string | null;
		readonly sourceTitle?: string;
		readonly logs?: Readonly<Record<string, SessionLogSnapshot | Error>>;
		readonly cwdBySession?: Readonly<Record<string, string>>;
		readonly listProvidersError?: string;
		readonly archiveError?: string;
	} = {},
): Promise<Harness> {
	const definition: CommandDefinition[] = [];
	const followups: unknown[] = [];
	const created: SessionCreateRequest[] = [];
	const selections: ModelSelection[] = [];
	const llmCalls: string[] = [];
	const read: string[] = [];
	const listed: string[] = [];
	const kanban: string[] = [];
	const appended: { type: string; data: unknown }[] = [];
	const order: string[] = [];
	const titles: { sessionId: unknown; title: string }[] = [];
	const archived: string[] = [];
	const projections: ProjectionUnit[] = [];
	const launched = {
		session: {
			id: LAUNCHED_ID,
			header: { agentPreset: "code" },
			append: (type: string, data: unknown) => {
				appended.push({ type, data });
				const name = (data as { name?: string } | undefined)?.name;
				order.push(
					type === "command/run" && name !== undefined ? `run:${name}` : type,
				);
			},
		},
		model: {
			current: () => undefined,
			select: (selection: ModelSelection) => {
				selections.push(selection);
			},
		},
		followup: (message: unknown) => {
			followups.push(message);
			order.push("followup");
		},
	};
	const ctx = new Context();
	ctx.provide("commands", {
		register: (registered: CommandDefinition) => {
			definition.push(registered);
			return () => {};
		},
		execute: (_agent: unknown, line: string) => {
			kanban.push(line);
			return Promise.resolve(undefined);
		},
	});
	ctx.provide("sessionTitle", {
		get: () =>
			options.sourceTitle === undefined
				? undefined
				: { title: options.sourceTitle },
		rename: (session: { id: string }, title: string) => {
			// The real service normalizes and cuts to the configured byte cap.
			const accepted = normalizeSessionTitle(title, TITLE_CAP);
			titles.push({ sessionId: session.id, title: accepted });
			return { title: accepted };
		},
	});
	ctx.provide("llm", {
		listProviders: () => {
			llmCalls.push("listProviders");
			if (options.listProvidersError !== undefined) {
				throw new Error(options.listProvidersError);
			}
			return [{ id: "google" }, { id: "openrouter" }];
		},
		resolveCallConfig: async (route: { model: string }) => {
			llmCalls.push("resolveCallConfig");
			if (route.model === "bogus") throw new Error("Model 'bogus' not found");
		},
	});
	ctx.provide("workingDirectory", {
		get: (session: { id: string }) => options.cwdBySession?.[session.id] ?? cwd,
	});
	ctx.provide("sessionProjections", {
		register: async (definition: ProjectionUnit) => {
			projections.push(definition);
			return { dispose: async () => {} };
		},
		getProjections: (_session: unknown, keys: readonly string[]) => ({
			asOfSeq: 0,
			values: keys.includes("agentPreset")
				? { agentPreset: options.projectedAgentPreset ?? null }
				: {},
		}),
	});
	ctx.provide("sessionQuery", {
		listSessions: async () => {
			listed.push("list");
			return sessions;
		},
		readSession: async (sessionId: string) => {
			read.push(sessionId);
			if (options.logs === undefined) return snapshot;
			const log = options.logs[sessionId];
			if (log instanceof Error) throw log;
			if (log === undefined) {
				throw new SessionQueryError(
					`session "${sessionId}" not found`,
					"SESSION_QUERY_SESSION_NOT_FOUND",
				);
			}
			return log;
		},
	});
	ctx.provide("workspaceRegistry", {
		list: () => [
			{
				id: WORKSPACE_ID,
				sessionIds: options.unassigned === true ? [] : [CURRENT_ID],
			},
		],
		archiveSession: async (sessionId: string) => {
			if (options.archiveError !== undefined) {
				throw new Error(options.archiveError);
			}
			archived.push(sessionId);
		},
	});
	ctx.provide("sessionController", {
		create: (request: SessionCreateRequest) => {
			created.push(request);
			return Promise.resolve({ sessionId: LAUNCHED_ID, agentPreset: "code" });
		},
		resolveAgent: () =>
			Promise.resolve(
				options.resolveError === undefined
					? { agent: launched }
					: { error: { message: options.resolveError } },
			),
	});
	await plugin.apply(ctx, { titleMaxBytes: TITLE_CAP });
	return {
		projections,
		definition: definition[0],
		followups,
		created,
		selections,
		llmCalls,
		read,
		listed,
		kanban,
		appended,
		order,
		ctx,
		launched,
		titles,
		archived,
	};
}

function invocation(
	harness: Harness,
	rawInput: string,
	agentId: string = CURRENT_ID,
): CommandInvocation {
	return {
		commandId: "test",
		agent: {
			session: { id: agentId, header: { agentPreset: "code" } },
			model: {
				current: () => MODEL,
				select: () => {},
			},
			followup: (message: unknown) => harness.followups.push(message),
		},
		rawInput,
		attachments: [],
		signal: new AbortController().signal,
	} as unknown as CommandInvocation;
}

const records = [{ header: { id: TARGET_ID } }] as unknown as SessionRecord[];

function renderOne(
	log: SessionLogSnapshot,
	currentCwd = "/repo/app",
): ReturnType<typeof renderHandoff> {
	return renderHandoff({
		current: log,
		currentCwd,
		earlier: "",
		goal: sessionGoal(log),
		sessionCount: 1,
	});
}

function sessionWithReplies(
	id: string,
	turns: readonly { ask: string; reply: string }[],
): SessionLogSnapshot {
	const events: SessionEvent[] = [];
	const push = (event: Record<string, unknown>) => {
		events.push({ ...event, seq: events.length } as unknown as SessionEvent);
	};
	turns.forEach(({ ask, reply }, index) => {
		const turn = index + 1;
		push({ type: "turn/start", time: CREATED, data: { turn } });
		push({
			type: "user/message",
			time: CREATED,
			data: {
				id: `u${turn}`,
				role: "user",
				content: [{ type: "text", text: ask }],
				source: { kind: "user" },
			},
		});
		push({
			type: "assistant/message",
			time: CREATED,
			data: {
				turn,
				step: 1,
				message: {
					id: `a${turn}`,
					role: "assistant",
					content: [{ type: "text", text: reply }],
					source: { kind: "model" },
				},
				stream: [],
			},
		});
		push({
			type: "turn/end",
			time: CREATED,
			data: { turn, reason: { kind: "completed" } },
		});
	});
	return {
		session: { version: 4, id, createdAt: CREATED, isSeeded: false },
		inheritedEventCount: 0,
		events,
	} as unknown as SessionLogSnapshot;
}

async function writePreviousBrief(
	cwd: string,
	sessionId: string,
	markdown: string,
): Promise<void> {
	const dir = path.join(cwd, ".agents", "scratch", sessionId);
	await mkdir(dir, { recursive: true });
	await writeFile(path.join(dir, "HANDOFF.md"), markdown, "utf8");
}

function approvalPair(
	toolName: string,
	startSeq: number,
	outcome = "allowed-once",
) {
	const id = `ask-${toolName}-${startSeq}`;
	return [
		{
			type: "approval/asked",
			seq: startSeq,
			time: CREATED,
			data: { id, toolName },
		},
		{
			type: "approval/decided",
			seq: startSeq + 1,
			time: CREATED,
			data: { id, outcome },
		},
	];
}

function carriedRun(tools: string[], from = "ancestor", seq = 0) {
	return {
		type: "command/run",
		seq,
		time: CREATED,
		data: {
			name: "session-tool-approvals",
			args: JSON.stringify({ from, tools }),
		},
	};
}

function sourceLog(
	extraEvents: readonly unknown[],
	inheritedEventCount = 0,
): SessionLogSnapshot {
	return {
		...snapshot,
		inheritedEventCount,
		events: [...snapshot.events, ...extraEvents],
	} as unknown as SessionLogSnapshot;
}

test("renderHandoff summarizes the frozen earlier sessions and detailed current session", () => {
	const rendered = renderOne(snapshot);

	assert.equal(rendered.turns, 2);
	assert.equal(
		rendered.markdown,
		`# Handoff — ${TARGET_ID}

- session: \`${TARGET_ID}\`
- sessions: 1
- cwd: \`/repo/app\`
- created: 2023-11-14T22:13:20.000Z
- commits: 0

Cut text (\`[N chars omitted]\`) and omitted turns or messages are still in the session logs. When the brief lacks context you need, look it up with the session tools if they are available: \`session_event_read\` (\`session_id\`, \`seq\`) reads one event in full, \`session_event_search\` (\`session_id\`, \`query\`, \`seq_from\`, \`seq_to\`) searches a seq range. Seqs count per session: always pass the \`session_id\` from the \`### Session\` heading above a seq; without it the tools read your own session.

## Original goal

Build the handoff command plugin

## Earlier sessions

none

## Handed-off session

### Session \`${TARGET_ID}\`

Directory: \`/repo/app/.agents/scratch/${TARGET_ID}/\`

#### T1 [completed] (seq 1–6)

**User (seq 2):**

Build the handoff command plugin

**Assistant (seq 3):**

Writing the plugin now.

#### T2 [aborted] (seq 7–12)

**User (seq 8):**

Now add tests

**Assistant (seq 9):**

Tests are in.

## Commits

none
`,
	);
});

test("renderHandoff degrades every empty section to none", () => {
	const rendered = renderOne({
		session: {
			version: 4,
			id: TARGET_ID,
			createdAt: CREATED,
			isSeeded: false,
		},
		inheritedEventCount: 0,
		events: [],
	} as unknown as SessionLogSnapshot);

	assert.equal(rendered.turns, 0);
	assert.match(rendered.markdown, /^- cwd: `unknown`$/m);
	assert.match(rendered.markdown, /## Original goal\n\nnone\n/);
	assert.match(rendered.markdown, /## Earlier sessions\n\nnone\n/);
	assert.match(
		rendered.markdown,
		/## Handed-off session\n\n### Session `[^`]+`\n\nDirectory: `\/repo\/app\/\.agents\/scratch\/[^/]+\/`\n\nnone\n/,
	);
	assert.match(rendered.markdown, /## Commits\n\nnone\n$/);
});

test("parsePreviousBrief reads the frozen sections and rejects old or malformed briefs", () => {
	const current = sessionLog("bbbbbbbb-0000", [{ ask: "goal text" }]);
	const valid = renderHandoff({
		current,
		currentCwd: "/repo",
		earlier: "",
		goal: "goal text",
		sessionCount: 1,
	}).markdown;
	assert.deepEqual(parsePreviousBrief(valid), {
		goal: "goal text",
		earlier: "",
	});

	const earlier = renderCompactSession(
		sessionWithReplies("aaaaaaaa-0000", [
			{ ask: "earlier ask", reply: "earlier reply" },
		]),
		"/repo",
	);
	const withEarlier = renderHandoff({
		current,
		currentCwd: "/repo",
		earlier,
		goal: "goal text",
		sessionCount: 2,
	}).markdown;
	assert.deepEqual(parsePreviousBrief(withEarlier), {
		goal: "goal text",
		earlier,
	});

	const oldFormat = `# Handoff — bbbbbbbb-0000

- session: \`bbbbbbbb-0000\`
- cwd: \`/repo\`
- created: 2023-11-14T22:13:20.000Z
- events: 1
- turns: 1
- commits: 0

## Original goal

goal text

## Turns

none
`;
	assert.equal(parsePreviousBrief(oldFormat), undefined);
	assert.equal(
		parsePreviousBrief(valid.replace("## Earlier sessions", "## Earlier")),
		undefined,
	);
	assert.equal(
		parsePreviousBrief(valid.replace("## Original goal\n\ngoal text\n\n", "")),
		undefined,
	);
	assert.equal(parsePreviousBrief(""), undefined);
});

test("compact ancestor blocks keep every ask and the last five replies clipped", () => {
	const log = sessionWithReplies("aaaaaaaa-0000", [
		{ ask: "ask 1", reply: "reply 1" },
		{ ask: "line one\nline two", reply: "reply 2" },
		{ ask: "ask 3", reply: "reply 3" },
		{ ask: "ask 4", reply: "reply 4" },
		{ ask: "ask 5", reply: "reply 5" },
		{ ask: "ask 6", reply: "reply 6" },
		{ ask: "ask 7", reply: "z".repeat(300) },
	]);
	const md = renderCompactSession(log, "/repo");

	assert.ok(
		md.startsWith(
			"### Session `aaaaaaaa-0000`\n\nDirectory: `/repo/.agents/scratch/aaaaaaaa-0000/`\n\n",
		),
	);
	assert.match(
		md,
		/#### T1 \[completed\] \(seq 0–3\)\n\n\*\*User \(seq 1\):\*\* ask 1\n\n#### T2 \[completed\] \(seq 4–7\)\n\n\*\*User \(seq 5\):\*\* line one line two\n\n#### T3/,
	);
	assert.doesNotMatch(md, /reply 1|reply 2/);
	assert.match(
		md,
		/#### T3 \[completed\] \(seq 8–11\)\n\n\*\*User \(seq 9\):\*\* ask 3\n\n\*\*Assistant \(seq 10\):\*\* reply 3/,
	);
	assert.match(
		md,
		new RegExp(
			`\\*\\*Assistant \\(seq 26\\):\\*\\* ${"z".repeat(240)} … \\[60 chars omitted\\]`,
		),
	);
	assert.doesNotMatch(md, /z{241}/);
	assert.match(md, /#### T7 \[completed\] \(seq 24–27\)/);
});

test("the last five turns are quoted longer than older ones", () => {
	const long = "y".repeat(400);
	const events: unknown[] = [];
	for (let turn = 1; turn <= 7; turn++) {
		const base = turn * 4;
		const outcome = turn === 1 || turn === 7 ? long : `reply ${turn}`;
		events.push(
			{ type: "turn/start", seq: base, time: CREATED, data: { turn } },
			{
				type: "user/message",
				seq: base + 1,
				time: CREATED,
				data: {
					id: `u${turn}`,
					role: "user",
					content: [{ type: "text", text: `ask ${turn}` }],
					source: { kind: "user" },
				},
			},
			{
				type: "assistant/message",
				seq: base + 2,
				time: CREATED,
				data: {
					turn,
					step: 1,
					message: {
						id: `a${turn}`,
						role: "assistant",
						content: [{ type: "text", text: outcome }],
						source: { kind: "model" },
					},
					stream: [],
				},
			},
			{
				type: "turn/end",
				seq: base + 3,
				time: CREATED,
				data: { turn, reason: { kind: "completed" } },
			},
		);
	}

	const rendered = renderOne({
		session: {
			version: 4,
			id: TARGET_ID,
			createdAt: CREATED,
			isSeeded: false,
		},
		inheritedEventCount: 0,
		events: events as SessionEvent[],
	} as unknown as SessionLogSnapshot);
	const md = rendered.markdown;

	assert.equal(rendered.turns, 7);
	assert.match(
		md,
		/#### T1 \[completed\] \(seq 4–7\)\n\n\*\*User \(seq 5\):\*\* ask 1\n\n\*\*Assistant \(seq 6\):\*\* y+ … \[160 chars omitted\]/,
	);
	assert.match(
		md,
		/#### T3 \[completed\] \(seq 12–15\)\n\n\*\*User \(seq 13\):\*\*\n\nask 3\n\n\*\*Assistant \(seq 14\):\*\*\n\nreply 3/,
	);
	assert.match(
		md,
		new RegExp(
			`#### T7 \\[completed\\] \\(seq 28–31\\)\\n\\n\\*\\*User \\(seq 29\\):\\*\\*\\n\\nask 7\\n\\n\\*\\*Assistant \\(seq 30\\):\\*\\*\\n\\n${long}`,
		),
	);
});

test("the last turn keeps every user message and a long reply in full", () => {
	const reply = "r".repeat(5000);
	const user = (seq: number, text: string) => ({
		type: "user/message",
		seq,
		time: CREATED,
		data: {
			id: `u${seq}`,
			role: "user",
			content: [{ type: "text", text }],
			source: { kind: "user" },
		},
	});
	const events = [
		{ type: "turn/start", seq: 1, time: CREATED, data: { turn: 1 } },
		user(2, "first ask"),
		user(3, "steering ask"),
		{
			type: "assistant/message",
			seq: 4,
			time: CREATED,
			data: {
				turn: 1,
				step: 1,
				message: {
					id: "a1",
					role: "assistant",
					content: [{ type: "text", text: reply }],
					source: { kind: "model" },
				},
				stream: [],
			},
		},
	] as SessionEvent[];

	const md = renderOne({
		session: {
			version: 4,
			id: TARGET_ID,
			createdAt: CREATED,
			isSeeded: false,
		},
		inheritedEventCount: 0,
		events,
	} as unknown as SessionLogSnapshot).markdown;

	assert.match(
		md,
		/#### T1 \[unfinished\] \(seq 1–4\)\n\n\*\*User \(seq 2\):\*\*\n\nfirst ask\n\n\*\*User \(seq 3\):\*\*\n\nsteering ask\n\n\*\*Assistant \(seq 4\):\*\*\n\nr{5000}\n/,
	);
});

test("a very long ask keeps its head and tail within the last-turn cap", () => {
	const ask = `${"H".repeat(15000)}${"M".repeat(1000)}${"E".repeat(5000)}`;
	const events = [
		{ type: "turn/start", seq: 1, time: CREATED, data: { turn: 1 } },
		{
			type: "user/message",
			seq: 2,
			time: CREATED,
			data: {
				id: "u1",
				role: "user",
				content: [{ type: "text", text: ask }],
				source: { kind: "user" },
			},
		},
		{
			type: "assistant/message",
			seq: 3,
			time: CREATED,
			data: {
				turn: 1,
				step: 1,
				message: {
					id: "a1",
					role: "assistant",
					content: [{ type: "text", text: "done" }],
					source: { kind: "model" },
				},
				stream: [],
			},
		},
		{
			type: "turn/end",
			seq: 4,
			time: CREATED,
			data: { turn: 1, reason: { kind: "completed" } },
		},
	] as SessionEvent[];

	const rendered = renderOne({
		session: {
			version: 4,
			id: TARGET_ID,
			createdAt: CREATED,
			isSeeded: false,
		},
		inheritedEventCount: 0,
		events,
	} as unknown as SessionLogSnapshot);

	assert.ok(
		rendered.markdown.includes(
			`${"H".repeat(15000)} … [1000 chars omitted] … ${"E".repeat(5000)}`,
		),
	);
});

test("handoff launch creates the resumed session beside this one", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records);
	const result = await harness.definition.handler(invocation(harness, ""));
	const file = path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md");

	assert.deepEqual(result, {
		kind: "success",
		text: `Handoff launched: ${LAUNCHED_ID}`,
	});
	assert.deepEqual(harness.read, [CURRENT_ID]);
	assert.deepEqual(harness.created, [
		{ workspaceId: WORKSPACE_ID, agentPreset: "code" },
	]);
	assert.deepEqual(harness.selections, [MODEL]);
	assert.deepEqual(harness.titles, [
		{ sessionId: LAUNCHED_ID, title: `Handoff ${CURRENT_ID}` },
	]);
	assert.match(await readFile(file, "utf8"), /^# Handoff — /);
	assert.equal(harness.followups.length, 1);
	const followup = harness.followups[0] as {
		role: string;
		content: { type: string; text?: string }[];
		source: unknown;
	};
	assert.equal(followup.role, "user");
	assert.deepEqual(followup.source, {
		kind: "handoff",
		form: "notice",
		summary: `Handoff brief from session ${CURRENT_ID}`,
		parentSessionId: CURRENT_ID,
	});
	assert.equal(
		followup.content[0]?.text?.split("\n", 1)[0],
		`Read the [handoff brief](${file}).`,
	);
	assert.match(
		JSON.stringify(harness.followups[0]),
		/Treat that chain and this session as one whole session/,
	);
	assert.match(JSON.stringify(harness.followups[0]), /\*\*Goal:\*\* /);
	assert.equal(harness.kanban.length, 1);
	const init = JSON.parse(harness.kanban[0].slice("/kanban ".length)) as {
		action: string;
		createdAt: unknown;
	};
	assert.equal(init.action, "init");
	assert.equal(typeof init.createdAt, "number");
	// The sidecar seed also marks the brief turn as not summarizable, so it is written
	// even when the source session has no card.
	const seed = harness.appended[0].data as { name: string; args: string };
	assert.equal(seed.name, "sidecar-handoff");
	assert.equal(seed.args, "null");
	assert.equal(
		harness.appended.some(
			({ data }) =>
				(data as { name?: string }).name === "session-tool-approvals",
		),
		false,
	);
});

test("lastAssistantMessageText takes the last text-bearing assistant message verbatim", () => {
	const long = `Opening\n${"z".repeat(25_000)}`;
	const assistant = (
		seq: number,
		content: readonly { type: string; text?: string }[],
	) => ({
		type: "assistant/message",
		seq,
		time: CREATED,
		data: {
			turn: 1,
			step: 1,
			message: {
				id: `m-${seq}`,
				role: "assistant",
				content,
				source: { kind: "model" },
			},
			stream: [],
		},
	});
	const log = {
		...snapshot,
		events: [
			assistant(1, [{ type: "text", text: "Earlier reply" }]),
			assistant(2, [
				{ type: "text", text: "First block" },
				{ type: "text", text: long },
			]),
			assistant(3, [{ type: "reasoning", text: "Only thinking" }]),
			assistant(4, []),
			assistant(5, [{ type: "text", text: " \n\t" }]),
		],
	} as unknown as SessionLogSnapshot;

	assert.equal(lastAssistantMessageText(log), `First block\n${long}`);
});

test("lastAssistantMessageText returns undefined when no assistant message has text", () => {
	const log = {
		...snapshot,
		events: [
			...snapshot.events.filter((event) => event.type !== "assistant/message"),
			{
				type: "assistant/message",
				seq: 100,
				time: CREATED,
				data: {
					turn: 2,
					step: 1,
					message: {
						id: "m-empty",
						role: "assistant",
						content: [{ type: "reasoning", text: "thinking" }],
						source: { kind: "model" },
					},
					stream: [],
				},
			},
		],
	} as unknown as SessionLogSnapshot;

	assert.equal(lastAssistantMessageText(log), undefined);
});

test("handoff launch carries the parent's exact last message before the follow-up", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const parentText = `Finish the refactor.\n\n${"x".repeat(25_000)}`;
	const log = {
		...snapshot,
		events: [
			...snapshot.events,
			{
				type: "assistant/message",
				seq: 100,
				time: CREATED,
				data: {
					turn: 2,
					step: 2,
					message: {
						id: "m-parent",
						role: "assistant",
						content: [
							{ type: "reasoning", text: "Checking the diff" },
							{ type: "text", text: parentText },
						],
						source: { kind: "model" },
					},
					stream: [],
				},
			},
			{
				type: "tool/call",
				seq: 101,
				time: CREATED,
				data: {
					turn: 2,
					step: 2,
					callId: "c-parent",
					name: "bash",
					arguments: "{}",
				},
			},
		],
	} as unknown as SessionLogSnapshot;
	const harness = await setup(cwd, records, {
		logs: { [CURRENT_ID]: log },
	});
	await harness.definition.handler(invocation(harness, ""));

	const run = harness.appended.find(
		({ type, data }) =>
			type === "command/run" &&
			(data as { name?: string }).name === PARENT_MESSAGE_RECORD,
	);
	assert.ok(run !== undefined);
	const { commandId, args } = run.data as {
		commandId: string;
		args: string;
	};
	assert.equal(commandId, String(PARENT_MESSAGE_COMMAND_ID));
	assert.deepEqual(JSON.parse(args), { text: parentText });
	const done = harness.appended.find(
		({ type, data }) =>
			type === "command/done" &&
			(data as { commandId?: string }).commandId === commandId,
	);
	assert.deepEqual(done?.data, {
		commandId,
		kind: "success",
		text: "Parent message carried over",
	});
	assert.ok(
		harness.order.indexOf(`run:${PARENT_MESSAGE_RECORD}`) <
			harness.order.indexOf("followup"),
	);
});

test("handoff launch omits the parent message record when the parent has no text reply", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const log = {
		...snapshot,
		events: [
			...snapshot.events.filter((event) => event.type !== "assistant/message"),
			{
				type: "assistant/message",
				seq: 100,
				time: CREATED,
				data: {
					turn: 2,
					step: 1,
					message: {
						id: "m-empty",
						role: "assistant",
						content: [{ type: "reasoning", text: "thinking" }],
						source: { kind: "model" },
					},
					stream: [],
				},
			},
		],
	} as unknown as SessionLogSnapshot;
	const harness = await setup(cwd, records, {
		logs: { [CURRENT_ID]: log },
	});
	await harness.definition.handler(invocation(harness, ""));

	assert.equal(
		harness.appended.some(
			({ data }) => (data as { name?: string }).name === PARENT_MESSAGE_RECORD,
		),
		false,
	);
	assert.equal(harness.followups.length, 1);
});

test("handoff launch carries the source's approved ask-once tools", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const log = sourceLog([
		...approvalPair("subagent", 98),
		...approvalPair("other_tool", 100, "rejected"),
	]);
	const harness = await setup(cwd, records, { logs: { [CURRENT_ID]: log } });
	await harness.definition.handler(invocation(harness, ""));

	const run = harness.appended.find(
		({ type, data }) =>
			type === "command/run" &&
			(data as { name?: string }).name === "session-tool-approvals",
	);
	assert.ok(run !== undefined);
	const { commandId, args } = run.data as {
		commandId: string;
		args: string;
	};
	assert.match(commandId, /^session-tool-approvals-/);
	assert.deepEqual(JSON.parse(args), { from: TARGET_ID, tools: ["subagent"] });
	const done = harness.appended.find(
		({ type, data }) =>
			type === "command/done" &&
			(data as { commandId?: string }).commandId === commandId,
	);
	assert.deepEqual(done?.data, {
		commandId,
		kind: "success",
		text: "Tool approvals carried over",
	});
});

test("handoff launch unions a source's own approvals with its carried record", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const log = sourceLog([
		carriedRun(["subagent"], "grandparent", 98),
		...approvalPair("debug_browser_eval", 100),
	]);
	const harness = await setup(cwd, records, { logs: { [CURRENT_ID]: log } });
	await harness.definition.handler(invocation(harness, ""));

	const run = harness.appended.find(
		({ type, data }) =>
			type === "command/run" &&
			(data as { name?: string }).name === "session-tool-approvals",
	);
	assert.ok(run !== undefined);
	const args = (run.data as { args: string }).args;
	assert.deepEqual(JSON.parse(args), {
		from: TARGET_ID,
		tools: ["debug_browser_eval", "subagent"],
	});
});

test("handoff launch skips approvals inherited by a forked source", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const log = sourceLog(
		[
			...approvalPair("old_tool", 0),
			carriedRun(["carried_tool"], "grandparent", 2),
			...approvalPair("subagent", 98),
		],
		3,
	);
	const harness = await setup(cwd, records, { logs: { [CURRENT_ID]: log } });
	await harness.definition.handler(invocation(harness, ""));

	const run = harness.appended.find(
		({ type, data }) =>
			type === "command/run" &&
			(data as { name?: string }).name === "session-tool-approvals",
	);
	assert.ok(run !== undefined);
	const args = (run.data as { args: string }).args;
	assert.deepEqual(JSON.parse(args), { from: TARGET_ID, tools: ["subagent"] });
});

test("handoff launch seeds the new session's sidecar card from the source", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		{
			type: "command/run",
			seq: 98,
			time: CREATED,
			data: {
				name: "sidecar",
				args: JSON.stringify({
					turn: 2,
					goalChange: { action: "set", text: "Ship the sidecar" },
				}),
			},
		},
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	await harness.definition.handler(invocation(harness, ""));

	const seed = harness.appended.find(
		({ data }) => (data as { name?: string }).name === "sidecar-handoff",
	);
	assert.ok(seed !== undefined);
	// The handoff owns the record pair now, so its id and the closing `command/done`
	// are asserted here instead of in the library's seed spec.
	const { commandId } = seed.data as { commandId: string };
	assert.match(commandId, /^sidecar-handoff-/);
	const done = harness.appended.find(
		({ type, data }) =>
			type === "command/done" &&
			(data as { commandId?: string }).commandId === commandId,
	);
	assert.deepEqual(done?.data, {
		commandId,
		kind: "success",
		text: "Sidecar card carried over",
	});
	const args = (seed.data as { args: string }).args;
	assert.deepEqual(JSON.parse(args), {
		timeline: [
			{
				kind: "goal",
				turn: 2,
				text: "Ship the sidecar",
				session: TARGET_ID,
				at: CREATED,
			},
		],
		sessionOrder: [TARGET_ID],
		language: null,
		problems: [],
		current: null,
		error: null,
		updatedAt: CREATED,
	});
});

test("handoff launch copies kanban links from the source session", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const link =
		'{"action":"add-link","label":"PR","url":"https://x.test/1","priority":-1}';
	const resumed =
		'{"action":"add-link","label":"Resumed from session 22222222 (Handoff at 2026-01-01 10:00)","url":"dsh://sessions/22222222","priority":-1000}';
	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		...[link, resumed].map((args, index) => ({
			type: "command/run",
			seq: 99 + index,
			time: CREATED,
			data: { name: "kanban", args },
		})),
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.kanban.slice(1), [`/kanban ${link}`]);
});

test("handoff launch replays the source's git review cards as the first turn's cards", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const scope = {
		kind: "commit",
		repository: "/repo",
		commit: {
			sha: "a".repeat(40),
			subject: "Add thing",
			author: "A",
			date: "2023-11-14T22:13:20.000Z",
		},
	};
	const run = (callId: string, seq: number) => ({
		type: "command/run",
		seq,
		time: CREATED,
		data: {
			name: "git-review",
			args: JSON.stringify({ turn: 3, callId, scope }),
		},
	});
	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		run("c1", 98),
		run("c1", 99),
		{ ...run("bad", 100), data: { name: "git-review", args: "{" } },
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	await harness.definition.handler(invocation(harness, ""));

	// Only the sidecar seed and the parent message are appended before the new
	// session's first turn has started.
	assert.deepEqual(
		harness.appended
			.filter(({ type }) => type === "command/run")
			.map(({ data }) => (data as { name: string }).name),
		["sidecar-handoff", PARENT_MESSAGE_RECORD],
	);
	const decision = { kind: "enter", messages: [] };
	const input = {
		agent: harness.launched,
		turn: 1,
		step: 1,
		messages: [],
		signal: new AbortController().signal,
	};
	for (let step = 0; step < 2; step++) {
		await (
			harness.ctx as unknown as {
				waterfall: (
					name: string,
					input: unknown,
					next: () => Promise<unknown>,
				) => Promise<unknown>;
			}
		).waterfall("agent/pre-step", input, async () => decision);
	}

	assert.deepEqual(
		harness.appended.map(({ type }) => type),
		[
			"command/run",
			"command/done",
			"command/run",
			"command/done",
			"command/run",
			"command/done",
		],
	);
	const data = harness.appended[4].data as { name: string; args: string };
	assert.equal(data.name, "git-review");
	assert.deepEqual(JSON.parse(data.args), {
		turn: 1,
		callId: "c1",
		scope,
		origin: { session: TARGET_ID, turn: 3 },
	});
});

test("a replayed review keeps the origin an earlier handoff recorded", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const scope = {
		kind: "commit",
		repository: "/repo",
		commit: {
			sha: "a".repeat(40),
			subject: "Add thing",
			author: "A",
			date: "2023-11-14T22:13:20.000Z",
		},
	};
	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		{
			type: "command/run",
			seq: 98,
			time: CREATED,
			data: {
				name: "git-review",
				args: JSON.stringify({
					turn: 1,
					callId: "c1",
					scope,
					origin: { session: "ancestor", turn: 4 },
				}),
			},
		},
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	await harness.definition.handler(invocation(harness, ""));
	const input = {
		agent: harness.launched,
		turn: 1,
		step: 1,
		messages: [],
		signal: new AbortController().signal,
	};
	await (
		harness.ctx as unknown as {
			waterfall: (
				name: string,
				input: unknown,
				next: () => Promise<unknown>,
			) => Promise<unknown>;
		}
	).waterfall("agent/pre-step", input, async () => ({
		kind: "enter",
		messages: [],
	}));

	const data = harness.appended[4].data as { name: string; args: string };
	assert.equal(data.name, "git-review");
	assert.deepEqual(JSON.parse(data.args), {
		turn: 1,
		callId: "c1",
		scope,
		origin: { session: "ancestor", turn: 4 },
	});
});

test("a handoff that cannot write its brief stops replaying review cards", async (t) => {
	const root = await mkdtemp(path.join(tmpdir(), "dsh-handoff-fail-"));
	t.after(() => rm(root, { recursive: true, force: true }));

	// The workspace directory is a regular file, so the brief's `mkdir` fails.
	const cwd = path.join(root, "not-a-directory");
	await writeFile(cwd, "", "utf8");

	const scope = {
		kind: "commit",
		repository: "/repo",
		commit: {
			sha: "a".repeat(40),
			subject: "Add thing",
			author: "A",
			date: "2023-11-14T22:13:20.000Z",
		},
	};
	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		{
			type: "command/run",
			seq: 98,
			time: CREATED,
			data: {
				name: "git-review",
				args: JSON.stringify({ turn: 3, callId: "c1", scope }),
			},
		},
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	const result = await harness.definition.handler(invocation(harness, ""));
	assert.equal(result.kind, "error");

	// The pre-step listener was disposed with the failed handoff: nothing is replayed.
	const appended = harness.appended.length;
	const input = {
		agent: harness.launched,
		turn: 1,
		step: 1,
		messages: [],
		signal: new AbortController().signal,
	};
	await (
		harness.ctx as unknown as {
			waterfall: (
				name: string,
				input: unknown,
				next: () => Promise<unknown>,
			) => Promise<unknown>;
		}
	).waterfall("agent/pre-step", input, async () => undefined);

	assert.deepEqual(harness.appended.slice(appended), []);
});

test("handoff launch numbers the new session after the source title", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, { sourceTitle: "Fix split panes" });
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.titles, [
		{ sessionId: LAUNCHED_ID, title: "Fix split panes (1)" },
	]);
});

test("handoff launch increments the number of a numbered source title", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, {
		sourceTitle: "Fix split panes (1)",
	});
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.titles, [
		{ sessionId: LAUNCHED_ID, title: "Fix split panes (2)" },
	]);
});

test("handoff launch keeps an at-cap title's number by shortening the title", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const atCap =
		"The quoting should also work in the Git review and the artifacts pane in the Spl";
	assert.equal(Buffer.byteLength(atCap), TITLE_CAP);
	const harness = await setup(cwd, records, { sourceTitle: atCap });
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.titles, [
		{
			sessionId: LAUNCHED_ID,
			title: `${atCap.slice(0, -4)} (1)`,
		},
	]);
});

test("numberedTitle follows the fork numbering of the title service", () => {
	assert.equal(
		plugin.numberedTitle("Fix split panes", TITLE_CAP),
		"Fix split panes (1)",
	);
	assert.equal(
		plugin.numberedTitle("Fix split panes (1)", TITLE_CAP),
		"Fix split panes (2)",
	);
	assert.equal(
		plugin.numberedTitle("Fix split panes (9)", TITLE_CAP),
		"Fix split panes (10)",
	);
	assert.equal(plugin.numberedTitle("修复（2）", TITLE_CAP), "修复（3）");
	// The service keeps the spacing and the parentheses it finds.
	assert.equal(
		plugin.numberedTitle("Fix split panes(1)", TITLE_CAP),
		"Fix split panes(2)",
	);
	assert.equal(plugin.numberedTitle("修复 （2）", TITLE_CAP), "修复 （3）");
	// The marker keeps its bytes; only the base grows shorter.
	assert.equal(
		plugin.numberedTitle("x".repeat(TITLE_CAP), TITLE_CAP),
		`${"x".repeat(TITLE_CAP - 4)} (1)`,
	);
	assert.equal(
		plugin.numberedTitle(`${"x".repeat(TITLE_CAP - 5)} (9)`, TITLE_CAP),
		`${"x".repeat(TITLE_CAP - 5)} (10)`,
	);
	// edge case: a cap too small for the marker leaves the title unnumbered.
	assert.equal(plugin.numberedTitle("T", 4), "T");
	assert.equal(plugin.numberedTitle("abcdef", 3), "abc");
	assert.equal(
		Buffer.byteLength(plugin.numberedTitle(`(${"9".repeat(76)})`, TITLE_CAP)),
		79,
	);
});

test("handoff launch falls back to cwd when the session has no workspace", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, { unassigned: true });
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(result, {
		kind: "success",
		text: `Handoff launched: ${LAUNCHED_ID}`,
	});
	assert.deepEqual(harness.created, [{ cwd, agentPreset: "code" }]);
});

test("handoff launch inherits the projected agentPreset over header.agentPreset for workspace and cwd sessions", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const base = sessionWithReplies(CURRENT_ID, [{ ask: "hi", reply: "hello" }]);
	const log: SessionLogSnapshot = {
		...base,
		session: {
			...base.session,
			cwd,
			agentPreset: "code",
		} as unknown as SessionLogSnapshot["session"],
		events: [
			{
				type: "agent-preset/selected",
				seq: 0,
				time: 1,
				data: { agentPreset: "preset-other" },
			} as unknown as SessionEvent,
			{
				type: "agent-preset/selected",
				seq: 1,
				time: 2,
				data: { agentPreset: "preset-local" },
			} as unknown as SessionEvent,
			...base.events.map((event, index) => ({
				...event,
				seq: index + 2,
			})),
		] as SessionEvent[],
	};

	for (const unassigned of [false, true]) {
		const harness = await setup(cwd, records, {
			unassigned,
			projectedAgentPreset: "preset-local",
			logs: { [CURRENT_ID]: log },
		});
		const result = await harness.definition.handler(invocation(harness, ""));

		assert.deepEqual(result, {
			kind: "success",
			text: `Handoff launched: ${LAUNCHED_ID}`,
		});
		assert.deepEqual(harness.created, [
			unassigned
				? { cwd, agentPreset: "preset-local" }
				: { workspaceId: WORKSPACE_ID, agentPreset: "preset-local" },
		]);
	}
});

test("handoff launch fails loud when the created agent cannot be resolved", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, {
		resolveError: "session/not-found",
	});
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(result, {
		kind: "error",
		text: "Handoff failed: session/not-found",
	});
	assert.equal(harness.followups.length, 0);
	assert.deepEqual(harness.archived, [LAUNCHED_ID]);
});

test("a failed archive keeps the original handoff error", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, {
		resolveError: "session/not-found",
		archiveError: "registry down",
	});
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(result, {
		kind: "error",
		text: "Handoff failed: session/not-found",
	});
});

test("a cancelled handoff creates no session", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records);
	const result = await harness.definition.handler({
		...invocation(harness, ""),
		signal: AbortSignal.abort(new Error("cancelled")),
	});

	assert.deepEqual(result, {
		kind: "error",
		text: "Handoff failed: cancelled",
	});
	assert.deepEqual(harness.created, []);
	assert.deepEqual(harness.archived, []);
});

test("handoffInstruction states the chain is one whole session and formats the summary list", () => {
	assert.equal(
		handoffInstruction("/scratch/HANDOFF.md"),
		[
			"Read the [handoff brief](/scratch/HANDOFF.md).",
			"",
			'This session continues the session chain listed in that brief. Treat that chain and this session as one whole session: earlier work in the chain belongs to this session, and "this session" includes the whole chain.',
			"",
			"Read that file now, then reply with a short Markdown summary in this exact structure and stop:",
			"- **Goal:** <1-2 sentences>",
			"- **State:** <1-2 sentences>",
			"- **Next:** <1-2 sentences; if multiple options exist, list them as indented sub-bullets>",
			"",
			"Do not start the work until the user confirms the next action.",
		].join("\n"),
	);
});

test("handoffInstruction escapes Markdown link destinations", () => {
	const cases = [
		["/scratch/HANDOFF.md", "/scratch/HANDOFF.md"],
		["/scratch dir/HANDOFF.md", "</scratch dir/HANDOFF.md>"],
		["/scratch/notes(1)/HANDOFF.md", "</scratch/notes(1)/HANDOFF.md>"],
		["/scratch/notes(HANDOFF.md", "</scratch/notes(HANDOFF.md>"],
		["/scratch/a?b/HANDOFF.md", "/scratch/a%3Fb/HANDOFF.md"],
		["/scratch/a#b/HANDOFF.md", "/scratch/a%23b/HANDOFF.md"],
		["/scratch/a<b>c/HANDOFF.md", "/scratch/a%3Cb%3Ec/HANDOFF.md"],
	] as const;
	for (const [file, destination] of cases) {
		assert.equal(
			handoffInstruction(file).split("\n", 1)[0],
			`Read the [handoff brief](${destination}).`,
			file,
		);
	}
});

test("malformed handoff sources settle without a parent", () => {
	const stateOf = (source: unknown) =>
		foldParent(NO_PARENT, {
			type: "user/message",
			data: {
				content: [],
				source,
			},
		} as unknown as SessionEvent);
	for (const source of [
		{ kind: "handoff" },
		{ kind: "handoff", parentSessionId: 123 },
		{ kind: "handoff", parentSessionId: "" },
	]) {
		assert.deepEqual(stateOf(source), { settled: true, parent: null });
	}
	assert.deepEqual(stateOf(handoffSource("parent")), {
		settled: true,
		parent: "parent",
	});
});

test("launchedSessionId only reads the launch marker", () => {
	const done = (data: unknown): SessionEvent =>
		({
			type: "command/done",
			seq: 1,
			time: CREATED,
			data,
		}) as unknown as SessionEvent;

	assert.equal(
		launchedSessionId(
			done({
				commandId: "handoff",
				kind: "success",
				text: formatLaunchResult(LAUNCHED_ID as SessionId),
			}),
		),
		LAUNCHED_ID,
	);
	assert.equal(
		launchedSessionId(
			done({
				commandId: "handoff",
				kind: "success",
				text: `Handoff for ${TARGET_ID.slice(0, 8)} (2 turns) → /repo/HANDOFF.md`,
			}),
		),
		undefined,
	);
	assert.equal(
		launchedSessionId(
			done({
				commandId: "handoff",
				kind: "error",
				text: formatLaunchResult(LAUNCHED_ID as SessionId),
			}),
		),
		undefined,
	);
	assert.equal(
		launchedSessionId({
			type: "user/message",
			seq: 1,
			time: CREATED,
			data: {},
		} as unknown as SessionEvent),
		undefined,
	);
});

interface TurnSpec {
	readonly ask: string;
	readonly path?: string;
	readonly commit?: { readonly sha: string; readonly subject: string };
	readonly source?: MessageSource;
}

function sessionLog(
	id: string,
	specs: readonly TurnSpec[],
): SessionLogSnapshot {
	const log: unknown[] = [];
	specs.forEach((spec, i) => {
		const turn = i + 1;
		log.push(
			{ type: "turn/start", seq: 0, time: CREATED, data: { turn } },
			{
				type: "user/message",
				seq: 0,
				time: CREATED,
				data: {
					id: `u${turn}`,
					role: "user",
					content: [{ type: "text", text: spec.ask }],
					source: spec.source ?? { kind: "user" },
				},
			},
		);
		if (spec.path !== undefined) {
			log.push({
				type: "tool/call",
				seq: 0,
				time: CREATED,
				data: {
					turn,
					step: 1,
					callId: `c${turn}`,
					name: "read",
					arguments: JSON.stringify({ path: spec.path }),
				},
			});
		}
		if (spec.commit !== undefined) {
			log.push({
				type: "command/run",
				seq: 0,
				time: CREATED,
				data: {
					commandId: `git-review-g${turn}`,
					name: "git-review",
					args: JSON.stringify({
						turn,
						callId: `g${turn}`,
						scope: {
							kind: "commit",
							repository: "/repo",
							commit: {
								...spec.commit,
								author: "A",
								date: "2023-11-14T22:13:20.000Z",
							},
						},
					}),
					source: { kind: "user" },
				},
			});
		}
		log.push({
			type: "turn/end",
			seq: 0,
			time: CREATED,
			data: { turn, reason: { kind: "completed" } },
		});
	});
	return {
		session: { version: 4, id, createdAt: CREATED, isSeeded: false },
		inheritedEventCount: 0,
		// Seqs follow log position, as in a real session log.
		events: log.map((event, seq) => ({
			...(event as object),
			seq,
		})) as SessionEvent[],
	} as unknown as SessionLogSnapshot;
}

const BRIEF = "/scratch/HANDOFF.md";

function handoffSpec(parent: string, path = BRIEF): TurnSpec {
	return { ask: handoffInstruction(path), path, source: handoffSource(parent) };
}

function legacyInstruction(sessionId: string, file: string): string {
	return `The handoff brief for session ${sessionId} is at ${file}.`;
}

test("a chained handoff freezes earlier sessions and restarts turn numbering per session", () => {
	const a = sessionLog("aaaaaaaa-0000", [
		{
			ask: "original goal",
			path: "/repo/a.ts",
			commit: { sha: `abcdef1${"0".repeat(33)}`, subject: "Add thing" },
		},
	]);
	const b = sessionLog("bbbbbbbb-0000", [
		handoffSpec("aaaaaaaa-0000"),
		{ ask: "second ask", path: "/repo/b.ts" },
	]);
	const c = sessionLog("cccccccc-0000", [handoffSpec("bbbbbbbb-0000")]);

	assert.equal(parentSessionId(c), "bbbbbbbb-0000");
	assert.equal(parentSessionId(a), undefined);

	const earlier = [
		renderCompactSession(a, "/repo"),
		renderCompactSession(b, "/repo"),
	].join("\n\n");
	const rendered = renderHandoff({
		current: c,
		currentCwd: "/repo",
		earlier,
		goal: sessionGoal(a),
		sessionCount: 3,
	});
	assert.equal(rendered.turns, 0);
	assert.match(rendered.markdown, /- sessions: 3$/m);
	assert.match(rendered.markdown, /## Original goal\n\noriginal goal\n/);
	assert.match(
		rendered.markdown,
		/### Session `aaaaaaaa-0000`\n\nDirectory: `\/repo\/\.agents\/scratch\/aaaaaaaa-0000\/`\n\n#### T1 \[completed\] \(seq 0–4\)\n\n\*\*User \(seq 1\):\*\* original goal\n\n\*\*Assistant:\*\* \(no reply\)/,
	);
	assert.match(
		rendered.markdown,
		/### Session `bbbbbbbb-0000`\n\nDirectory: `\/repo\/\.agents\/scratch\/bbbbbbbb-0000\/`\n\n#### T1 \[completed\] \(seq 4–7\)\n\n\*\*User \(seq 5\):\*\* second ask\n\n\*\*Assistant:\*\* \(no reply\)/,
	);
	assert.match(
		rendered.markdown,
		/## Handed-off session\n\n### Session `cccccccc-0000`\n\nDirectory: `\/repo\/\.agents\/scratch\/cccccccc-0000\/`\n\nnone\n\n## Commits\n\nnone\n$/,
	);
	assert.doesNotMatch(rendered.markdown, /HANDOFF\.md/);
});

test("legacy handoff logs still resolve the parent and skip the handoff turn", () => {
	const log = sessionLog("bbbbbbbb-0000", [
		{ ask: legacyInstruction("aaaaaaaa-0000", BRIEF) },
		{ ask: "second ask" },
	]);
	assert.equal(parentSessionId(log), "aaaaaaaa-0000");
	const rendered = renderOne(log);
	assert.equal(rendered.turns, 1);
	assert.match(
		rendered.markdown,
		/#### T1 \[completed\] \(seq 3–5\)\n\n\*\*User \(seq 4\):\*\*\n\nsecond ask/,
	);
	assert.doesNotMatch(rendered.markdown, /The handoff brief for session/);
});

test("a ten-link chain stays within the section bounds", () => {
	const chain: SessionLogSnapshot[] = [];
	let previous: string | undefined;
	for (let link = 0; link < 10; link++) {
		const id = `${String(link).padStart(8, "0")}-0000`;
		const specs: TurnSpec[] = [];
		if (previous !== undefined) specs.push(handoffSpec(previous));
		for (let n = 0; n < 20; n++) {
			specs.push({
				ask: `ask ${link}.${n}`,
				path: `/repo/f${link}-${n}.ts`,
				commit: {
					sha: `${link}${String(n).padStart(2, "0")}${"a".repeat(37)}`,
					subject: `commit ${link}.${n}`,
				},
			});
		}
		chain.push(sessionLog(id, specs));
		previous = id;
	}

	const current = chain[chain.length - 1];
	const earlier = chain
		.slice(0, -1)
		.map((link) => renderCompactSession(link, "/repo"))
		.join("\n\n");
	const md = renderHandoff({
		current,
		currentCwd: "/repo",
		earlier,
		goal: sessionGoal(chain[0]),
		sessionCount: chain.length,
	}).markdown;
	assert.match(
		md,
		/### Session `00000000-0000`\n\nDirectory: `\/repo\/\.agents\/scratch\/00000000-0000\/`\n\n#### T1 \[completed\] \(seq 0–4\)\n\n\*\*User \(seq 1\):\*\* ask 0\.0\n\n#### T2 /,
	);
	assert.match(md, /ask 9\.19/);
	assert.match(md, /Directory: `\/repo\/\.agents\/scratch\/00000009-0000\/`/);
	assert.ok(md.length < 50_000, `brief is ${md.length} chars`);
});

test("every user message of an old turn survives a long handoff chain", () => {
	const long = `${"H".repeat(600)}${"M".repeat(100)}${"E".repeat(200)}`;
	const first = sessionLog("aaaaaaaa-0000", [{ ask: "start" }]);
	// A second ask steering the first turn.
	const events: unknown[] = [...first.events];
	events.splice(
		2,
		0,
		{ ...(events[1] as object), data: userData("never touch the disk") },
		{ ...(events[1] as object), data: userData(long) },
	);
	const a = {
		...first,
		events: events.map((event, seq) => ({ ...(event as object), seq })),
	} as unknown as SessionLogSnapshot;
	const later = (id: string, parent: string) =>
		sessionLog(id, [
			handoffSpec(parent),
			...Array.from({ length: 30 }, (_, n) => ({ ask: `${id} ${n}` })),
		]);

	const md = renderHandoff({
		current: later("cccccccc-0000", "bbbbbbbb-0000"),
		currentCwd: "/repo",
		earlier: [
			renderCompactSession(a, "/repo"),
			renderCompactSession(later("bbbbbbbb-0000", "aaaaaaaa-0000"), "/repo"),
		].join("\n\n"),
		goal: sessionGoal(a),
		sessionCount: 3,
	}).markdown;

	assert.ok(
		md.includes(
			`#### T1 [completed] (seq 0–4)\n\n**User (seq 1):** start\n\n**User (seq 2):** never touch the disk\n\n**User (seq 3):** ${"H".repeat(600)} … [100 chars omitted] … ${"E".repeat(200)}\n\n**Assistant:** (no reply)\n\n### Session \`bbbbbbbb-0000\``,
		),
	);
});

test("old turns without a user message are only counted", () => {
	const specs = Array.from({ length: 40 }, (_, n) => ({ ask: `ask ${n}` }));
	specs[0] = { ask: "" };
	specs[1] = { ask: "" };

	const md = renderOne(sessionLog("aaaaaaaa-0000", specs)).markdown;

	assert.match(
		md,
		/### Session `aaaaaaaa-0000`\n\nDirectory: `\/repo\/app\/\.agents\/scratch\/aaaaaaaa-0000\/`\n\n… 2 earlier turns omitted \(seq 0–5\)\n\n#### T3 /,
	);
});

function userData(text: string) {
	return {
		id: text,
		role: "user",
		content: [{ type: "text", text }],
		source: { kind: "user" },
	};
}

function recordsOf(...ids: string[]): SessionRecord[] {
	return ids.map((id) => ({ header: { id } })) as unknown as SessionRecord[];
}

async function handoffOf(
	t: { after: (fn: () => Promise<void>) => void },
	target: string,
	known: string[],
	logs: Record<string, SessionLogSnapshot | Error>,
) {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const harness = await setup(cwd, recordsOf(...known), { logs });
	const result = await harness.definition.handler(
		invocation(harness, "", target),
	);
	return { harness, result };
}

test("a cycle in the parent chain ends it", async (t) => {
	const A = "aaaaaaaa-0000";
	const B = "bbbbbbbb-0000";
	const { harness, result } = await handoffOf(t, A, [A, B], {
		[A]: sessionLog(A, [handoffSpec(B), { ask: "a" }]),
		[B]: sessionLog(B, [handoffSpec(A), { ask: "b" }]),
	});
	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [A, B]);
});

test("a deleted parent ends the chain without an error", async (t) => {
	const A = "aaaaaaaa-0000";
	const { harness, result } = await handoffOf(t, A, [A], {
		[A]: sessionLog(A, [handoffSpec("deleted-0000"), { ask: "a" }]),
	});
	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [A, "deleted-0000"]);
	assert.deepEqual(harness.listed, []);
});

test("a freshly handed-off session with ancestor work can be handed off again", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const PARENT = "aaaaaaaa-0000";
	const CURRENT = "bbbbbbbb-0000";
	const parent = sessionLog(PARENT, [{ ask: "parent work" }]);
	const current = sessionLog(CURRENT, [handoffSpec(PARENT)]);
	const previous = renderHandoff({
		current: parent,
		currentCwd: cwd,
		earlier: "",
		goal: sessionGoal(parent),
		sessionCount: 1,
	}).markdown;
	await writePreviousBrief(cwd, CURRENT, previous);

	const harness = await setup(cwd, recordsOf(PARENT, CURRENT), {
		logs: { [PARENT]: parent, [CURRENT]: current },
	});
	const result = await harness.definition.handler(
		invocation(harness, "", CURRENT),
	);

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [CURRENT, PARENT]);
	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 2$/m);
	assert.ok(brief.includes(`### Session \`${PARENT}\``));
});

test("a chain with no work turns still refuses to hand off", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const PARENT = "aaaaaaaa-0000";
	const CURRENT = "bbbbbbbb-0000";
	const harness = await setup(cwd, recordsOf(PARENT, CURRENT), {
		logs: {
			[PARENT]: sessionLog(PARENT, []),
			[CURRENT]: sessionLog(CURRENT, [handoffSpec(PARENT)]),
		},
	});

	const result = await harness.definition.handler(
		invocation(harness, "", CURRENT),
	);

	assert.equal(result.kind, "error");
	assert.match(JSON.stringify(result), /no turns to hand off/);
});

test("a failing read of a parent surfaces as an error", async (t) => {
	const A = "aaaaaaaa-0000";
	const B = "bbbbbbbb-0000";
	const { harness, result } = await handoffOf(t, A, [A, B], {
		[A]: sessionLog(A, [handoffSpec(B), { ask: "a" }]),
		[B]: new Error("corrupt log"),
	});
	assert.equal(result.kind, "error");
	assert.match(JSON.stringify(result), /Handoff failed: corrupt log/);
	assert.deepEqual(harness.listed, []);
});

test("fast path reads only the parent and copies the previous brief", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const ROOT = "aaaaaaaa-0000";
	const PARENT = "bbbbbbbb-0000";
	const root = sessionLog(ROOT, [{ ask: "root goal" }]);
	const parent = sessionLog(PARENT, [handoffSpec(ROOT), { ask: "parent ask" }]);
	const current = sessionLog(CURRENT_ID, [
		handoffSpec(PARENT),
		{ ask: "current ask" },
	]);
	const previous = renderHandoff({
		current: parent,
		currentCwd: cwd,
		earlier: renderCompactSession(root, cwd),
		goal: sessionGoal(root),
		sessionCount: 2,
	}).markdown;
	await writePreviousBrief(cwd, CURRENT_ID, previous);

	const harness = await setup(cwd, recordsOf(ROOT, PARENT, CURRENT_ID), {
		logs: { [ROOT]: root, [PARENT]: parent, [CURRENT_ID]: current },
	});
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [CURRENT_ID, PARENT]);
	assert.deepEqual(harness.listed, []);
	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 3$/m);
	assert.match(brief, /## Original goal\n\nroot goal\n/);
	assert.ok(
		brief.includes(
			`### Session \`${ROOT}\`\n\nDirectory: \`${path.join(cwd, ".agents", "scratch", ROOT)}/\``,
		),
	);
	assert.ok(
		brief.includes(
			`### Session \`${PARENT}\`\n\nDirectory: \`${path.join(cwd, ".agents", "scratch", PARENT)}/\``,
		),
	);
	assert.ok(brief.includes("**User (seq 1):** root goal"));
	assert.ok(brief.includes("**User (seq 5):** parent ask"));
	assert.ok(
		brief.includes(`## Handed-off session\n\n### Session \`${CURRENT_ID}\``),
	);
	assert.ok(brief.includes("**User (seq 5):**\n\ncurrent ask"));
});

test("a missing previous brief falls back to reading the chain and produces the same brief", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const ROOT = "aaaaaaaa-0000";
	const PARENT = "bbbbbbbb-0000";
	const root = sessionLog(ROOT, [{ ask: "root goal" }]);
	const parent = sessionLog(PARENT, [handoffSpec(ROOT), { ask: "parent ask" }]);
	const current = sessionLog(CURRENT_ID, [
		handoffSpec(PARENT),
		{ ask: "current ask" },
	]);
	const logs = { [ROOT]: root, [PARENT]: parent, [CURRENT_ID]: current };
	const previous = renderHandoff({
		current: parent,
		currentCwd: cwd,
		earlier: renderCompactSession(root, cwd),
		goal: sessionGoal(root),
		sessionCount: 2,
	}).markdown;
	await writePreviousBrief(cwd, CURRENT_ID, previous);

	const fastHarness = await setup(cwd, recordsOf(ROOT, PARENT, CURRENT_ID), {
		logs,
	});
	await fastHarness.definition.handler(invocation(fastHarness, ""));
	assert.deepEqual(fastHarness.read, [CURRENT_ID, PARENT]);
	const fastBrief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);

	await rm(path.join(cwd, ".agents", "scratch", CURRENT_ID, "HANDOFF.md"));
	const fallbackHarness = await setup(
		cwd,
		recordsOf(ROOT, PARENT, CURRENT_ID),
		{ logs },
	);
	const fallbackResult = await fallbackHarness.definition.handler(
		invocation(fallbackHarness, ""),
	);
	assert.equal(fallbackResult.kind, "success");
	assert.deepEqual(fallbackHarness.read, [CURRENT_ID, PARENT, ROOT]);
	assert.deepEqual(fallbackHarness.listed, []);
	const fallbackBrief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.equal(fallbackBrief, fastBrief);
});

test("an unreadable previous brief falls back to reading the chain", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const ROOT = "aaaaaaaa-0000";
	const PARENT = "bbbbbbbb-0000";
	const root = sessionLog(ROOT, [{ ask: "root goal" }]);
	const parent = sessionLog(PARENT, [handoffSpec(ROOT), { ask: "parent ask" }]);
	const current = sessionLog(CURRENT_ID, [
		handoffSpec(PARENT),
		{ ask: "current ask" },
	]);
	const unreadable = path.join(
		cwd,
		".agents",
		"scratch",
		CURRENT_ID,
		"HANDOFF.md",
	);
	await mkdir(unreadable, { recursive: true });

	const harness = await setup(cwd, recordsOf(ROOT, PARENT, CURRENT_ID), {
		logs: { [ROOT]: root, [PARENT]: parent, [CURRENT_ID]: current },
	});
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [CURRENT_ID, PARENT, ROOT]);
	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 3$/m);
	assert.ok(brief.includes("root goal"));
});

test("the previous brief is found by creation cwd after the working directory changed", async (t) => {
	const creationCwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	const movedCwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-moved-"));
	t.after(async () => {
		await rm(creationCwd, { recursive: true, force: true });
		await rm(movedCwd, { recursive: true, force: true });
	});
	const ROOT = "aaaaaaaa-0000";
	const PARENT = "bbbbbbbb-0000";
	const root = sessionLog(ROOT, [{ ask: "root goal" }]);
	const parent = sessionLog(PARENT, [handoffSpec(ROOT), { ask: "parent ask" }]);
	const current = {
		...sessionLog(CURRENT_ID, [handoffSpec(PARENT), { ask: "current ask" }]),
		session: {
			version: 4,
			id: CURRENT_ID,
			createdAt: CREATED,
			cwd: creationCwd,
			isSeeded: false,
		},
	} as unknown as SessionLogSnapshot;
	const previous = renderHandoff({
		current: parent,
		currentCwd: creationCwd,
		earlier: renderCompactSession(root, creationCwd),
		goal: sessionGoal(root),
		sessionCount: 2,
	}).markdown;
	await writePreviousBrief(creationCwd, CURRENT_ID, previous);

	const harness = await setup(
		creationCwd,
		recordsOf(ROOT, PARENT, CURRENT_ID),
		{
			logs: { [ROOT]: root, [PARENT]: parent, [CURRENT_ID]: current },
			cwdBySession: { [CURRENT_ID]: movedCwd, [LAUNCHED_ID]: movedCwd },
		},
	);
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [CURRENT_ID, PARENT]);
	const brief = await readFile(
		path.join(movedCwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 3$/m);
	assert.match(brief, /## Original goal\n\nroot goal\n/);
	assert.ok(brief.includes(`### Session \`${ROOT}\``));
});

test("fast path skips a deleted parent and keeps its frozen ancestors", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const ROOT = "aaaaaaaa-0000";
	const MISSING = "dddddddd-0000";
	const root = sessionLog(ROOT, [{ ask: "root goal" }]);
	const current = sessionLog(CURRENT_ID, [
		handoffSpec(MISSING),
		{ ask: "current ask" },
	]);
	const previous = `# Handoff — ${MISSING}

- session: \`${MISSING}\`
- sessions: 2
- cwd: \`${cwd}\`
- created: 2023-11-14T22:13:20.000Z
- commits: 0

## Original goal

root goal

## Earlier sessions

${renderCompactSession(root, cwd)}

## Handed-off session

none
`;
	await writePreviousBrief(cwd, CURRENT_ID, previous);

	const harness = await setup(cwd, recordsOf(ROOT, MISSING, CURRENT_ID), {
		logs: { [ROOT]: root, [CURRENT_ID]: current },
	});
	const result = await harness.definition.handler(invocation(harness, ""));

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [CURRENT_ID, MISSING]);
	assert.deepEqual(harness.listed, []);
	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 2$/m);
	assert.ok(brief.includes(`### Session \`${ROOT}\``));
	assert.doesNotMatch(brief, /dddddddd-0000/);
});

test("a handoff demotes its parent from detailed to a compact ancestor", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const A = "aaaaaaaa-0000";
	const B = "bbbbbbbb-0000";
	const a = sessionWithReplies(A, [
		{ ask: "ask 1", reply: "reply 1" },
		{ ask: "ask 2", reply: "reply 2" },
		{ ask: "ask 3", reply: "reply 3" },
		{ ask: "ask 4", reply: "reply 4" },
		{ ask: "ask 5", reply: "reply 5" },
		{ ask: "ask 6", reply: "reply 6" },
		{ ask: "ask 7", reply: "z".repeat(300) },
	]);
	const b = sessionLog(B, [handoffSpec(A), { ask: "b ask" }]);
	const previous = renderHandoff({
		current: a,
		currentCwd: cwd,
		earlier: "",
		goal: sessionGoal(a),
		sessionCount: 1,
	}).markdown;
	assert.match(previous, /z{300}/);
	await writePreviousBrief(cwd, B, previous);

	const harness = await setup(cwd, recordsOf(A, B), {
		logs: { [A]: a, [B]: b },
	});
	const result = await harness.definition.handler(invocation(harness, "", B));

	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [B, A]);
	assert.deepEqual(harness.listed, []);
	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.match(brief, /^- sessions: 2$/m);
	assert.match(brief, /## Original goal\n\nask 1\n/);
	assert.match(
		brief,
		/#### T1 \[completed\] \(seq 0–3\)\n\n\*\*User \(seq 1\):\*\* ask 1\n\n#### T2/,
	);
	assert.doesNotMatch(brief, /reply 1|reply 2/);
	assert.match(
		brief,
		new RegExp(
			`\\*\\*Assistant \\(seq 26\\):\\*\\* ${"z".repeat(240)} … \\[60 chars omitted\\]`,
		),
	);
	assert.doesNotMatch(brief, /z{300}/);
	assert.ok(brief.includes("**User (seq 5):**\n\nb ask"));
});

test("commits list a handed-off session's inherited cards from its own log", () => {
	const A = "aaaaaaaa-0000";
	const B = "bbbbbbbb-0000";
	const scope = {
		kind: "commit",
		repository: "/repo",
		commit: {
			sha: `abcdef1${"0".repeat(33)}`,
			subject: "Add thing",
			author: "A",
			date: "2023-11-14T22:13:20.000Z",
		},
	};
	const base = sessionLog(B, [handoffSpec(A), { ask: "b work" }]);
	const replayed = {
		type: "command/run",
		seq: 50,
		time: CREATED,
		data: {
			commandId: "git-review-g1",
			name: "git-review",
			args: JSON.stringify({
				turn: 1,
				callId: "g1",
				scope,
				origin: { session: A, turn: 3 },
			}),
			source: { kind: "user" },
		},
	} as unknown as SessionEvent;
	const logB = {
		...base,
		events: [...base.events, replayed],
	} as unknown as SessionLogSnapshot;
	const md = renderOne(logB, "/repo").markdown;

	assert.match(md, /^- commits: 1$/m);
	assert.match(
		md,
		/## Commits\n\n### Session `bbbbbbbb-0000`\n\n- `abcdef1` Add thing \(seq 50, `\/repo`\)\n$/,
	);
});

test("commits keep the newest fifty and count the rest", () => {
	const events = Array.from({ length: 60 }, (_, index) => ({
		type: "command/run",
		seq: index,
		time: CREATED,
		data: {
			commandId: `git-review-g${index}`,
			name: "git-review",
			args: JSON.stringify({
				turn: index + 1,
				callId: `g${index}`,
				scope: {
					kind: "commit",
					repository: "/repo",
					commit: {
						sha: index.toString(16).padStart(40, "0"),
						subject: `commit ${index}`,
						author: "A",
						date: "2023-11-14T22:13:20.000Z",
					},
				},
			}),
			source: { kind: "user" },
		},
	})) as unknown as SessionEvent[];
	const log = {
		session: {
			version: 4,
			id: "aaaaaaaa-0000",
			createdAt: CREATED,
			isSeeded: false,
		},
		inheritedEventCount: 0,
		events,
	} as unknown as SessionLogSnapshot;
	const md = renderOne(log, "/repo").markdown;

	assert.match(md, /^- commits: 60$/m);
	assert.match(md, /- … 10 older commits omitted/);
	assert.match(md, / commit 59 \(seq 59, `\/repo`\)/);
	assert.doesNotMatch(md, / commit 9 \(seq 9, `\/repo`\)/);
});

test("the handoffParent projection names the parent from the first ask only", async () => {
	const harness = await setup("/repo", records);
	const [unit] = harness.projections;
	const viewOf = (log: SessionLogSnapshot) =>
		unit.wire.view(log.events.reduce(unit.apply, unit.init()));

	assert.equal(unit.key, "handoffParent");
	assert.equal(
		viewOf(
			sessionLog("bbbbbbbb-0000", [
				handoffSpec("aaaaaaaa-0000"),
				handoffSpec("cccccccc-0000"),
			]),
		),
		"aaaaaaaa-0000",
	);
	assert.equal(
		viewOf(
			sessionLog("aaaaaaaa-0000", [
				{ ask: "real goal" },
				{ ask: legacyInstruction("bbbbbbbb-0000", BRIEF) },
			]),
		),
		null,
	);
});

test("an instruction pasted later in a session is an ordinary ask", () => {
	const log = sessionLog("aaaaaaaa-0000", [
		{ ask: "real goal" },
		{ ask: legacyInstruction("bbbbbbbb-0000", BRIEF) },
	]);
	assert.equal(parentSessionId(log), undefined);
	const rendered = renderOne(log);
	assert.equal(rendered.turns, 2);
	assert.match(
		rendered.markdown,
		/#### T2 \[completed\] \(seq 3–5\)\n\n\*\*User \(seq 4\):\*\*\n\nThe handoff brief for session bbbbbbbb-0000/,
	);
});

test("scratch directory paths are kept whole", () => {
	const longDir = `/repo/${"d".repeat(1000)}`;
	const log = sessionLog("aaaaaaaa-0000", [{ ask: "go", path: "/repo/x.ts" }]);
	const withCwd = {
		...log,
		session: { ...log.session, cwd: longDir },
	} as unknown as SessionLogSnapshot;
	const md = renderOne(withCwd, longDir).markdown;
	assert.ok(
		md.includes(`Directory: \`${longDir}/.agents/scratch/aaaaaaaa-0000/\``),
	);
});

test("older turns quote follow-up user messages", () => {
	const log = sessionLog(
		"aaaaaaaa-0000",
		Array.from({ length: 7 }, (_, n) => ({ ask: `ask ${n + 1}` })),
	);
	log.events.splice(2, 0, log.events[1]);
	// Test data: seqs follow log position after the extra message is inserted.
	log.events = log.events.map(
		(event, seq) => ({ ...event, seq }) as unknown as SessionEvent,
	);
	const md = renderOne(log).markdown;
	assert.match(
		md,
		/#### T1 \[completed\] \(seq 0–3\)\n\n\*\*User \(seq 1\):\*\* ask 1\n\n\*\*User \(seq 2\):\*\* ask 1\n\n\*\*Assistant:\*\* \(no reply\)/,
	);
});

test("parseModelArg splits at the first slash and keeps slashes in the model id", () => {
	assert.deepEqual(plugin.parseModelArg(" openrouter/baidu/ernie-5.5 "), {
		provider: "openrouter",
		model: "baidu/ernie-5.5",
	});
	for (const bad of ["", "nope", "/model", "provider/", "  "]) {
		assert.equal(plugin.parseModelArg(bad), undefined, bad);
	}
});

test("handoff launches the resumed session on the chosen model", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records);
	const result = await harness.definition.handler(
		invocation(harness, "google/gemini-4"),
	);

	assert.deepEqual(result, {
		kind: "success",
		text: `Handoff launched: ${LAUNCHED_ID}`,
	});
	assert.deepEqual(harness.selections, [
		{ provider: "google", model: "gemini-4" },
	]);
});

test("handoff rejects an argument that is not a registered, resolvable provider/model", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records);
	const errors: unknown[] = [];
	for (const rawInput of [
		"gemini",
		TARGET_ID,
		"nope/gemini-4",
		"google/bogus",
	]) {
		errors.push(
			await harness.definition.handler(invocation(harness, rawInput)),
		);
	}

	assert.deepEqual(errors, [
		{
			kind: "error",
			text: 'Expected "<provider>/<model>", got "gemini"; run bare /handoff to pick one.',
		},
		{
			kind: "error",
			text: `Expected "<provider>/<model>", got "${TARGET_ID}"; run bare /handoff to pick one.`,
		},
		{
			kind: "error",
			text: "LLM provider 'nope' is not registered; available providers: google, openrouter",
		},
		{ kind: "error", text: "Model 'bogus' not found" },
	]);
	assert.deepEqual(harness.created, []);
	assert.deepEqual(harness.selections, []);
});

test("a failing provider listing is a command error, not a thrown one", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, { listProvidersError: "no llm" });
	const result = await harness.definition.handler(
		invocation(harness, "google/gemini-4"),
	);

	assert.deepEqual(result, { kind: "error", text: "no llm" });
	assert.deepEqual(harness.created, []);
});

test("a blank or whitespace-only line keeps the source model and never asks llm", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records);
	for (const rawInput of ["", "   "]) {
		const result = await harness.definition.handler(
			invocation(harness, rawInput),
		);
		assert.equal(result.kind, "success");
	}

	assert.deepEqual(harness.selections, [MODEL, MODEL]);
	assert.deepEqual(harness.llmCalls, []);
});

test("host plugin activates without webServer and injects config on webserver/index-inject", async () => {
	assert.equal(plugin.inject.includes("webServer"), false);
	const ctx = new Context();
	const registered: string[] = [];
	ctx.provide("commands", {
		register: (def: CommandDefinition) => {
			registered.push(def.name);
			return () => {};
		},
		execute: async () => undefined,
	});
	ctx.provide("sessionQuery", {
		listSessions: async () => [],
		readSession: async () => snapshot,
	});
	ctx.provide("workingDirectory", { get: () => "/repo" });
	ctx.provide("sessionProjections", {
		register: async () => ({ dispose: async () => {} }),
		getProjections: () => ({ asOfSeq: 0, values: {} }),
	});
	ctx.provide("sessionController", {
		create: async () => ({ sessionId: LAUNCHED_ID, agentPreset: "code" }),
		resolveAgent: async () => ({ error: { message: "unused" } }),
	});
	ctx.provide("sessionTitle", {
		get: () => undefined,
		rename: () => undefined,
	});
	ctx.provide("workspaceRegistry", { list: () => [] });
	ctx.provide("llm", {
		listProviders: () => [],
		resolveCallConfig: async () => undefined,
	});
	const config = { defaults: { warmSoft: 42_000 }, titleMaxBytes: TITLE_CAP };
	const fiber = ctx.plugin(plugin, config);
	await fiber.await();
	assert.equal(fiber.state, 2);
	assert.deepEqual(registered, ["handoff"]);
	// The shipped composition mounts with an empty config, so this default is load-bearing.
	const titleField = plugin.Config.dict;
	assert.ok(titleField !== undefined);
	assert.equal(titleField.titleMaxBytes.meta.default, TITLE_CAP);

	const table: unknown[] = [];
	ctx.emit("webserver/index-inject" as never, table);
	assert.deepEqual(table, [
		{
			kind: "global",
			name: "__DSH_SESSION_HANDOFF_CONFIG__",
			value: {
				defaults: { warmSoft: 42_000 },
				providers: {},
				models: {},
				titleMaxBytes: TITLE_CAP,
			},
		},
	]);
	await fiber.dispose();
});

test("handoff links each session's scratch directory without listing its files", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const sourceScratch = path.join(cwd, ".agents", "scratch", TARGET_ID);
	await mkdir(path.join(sourceScratch, "qa"), { recursive: true });
	await writeFile(path.join(sourceScratch, "report.png"), "png");
	await writeFile(path.join(sourceScratch, "demo.html"), "<html/>");
	await writeFile(path.join(sourceScratch, ".hidden"), "secret");
	await writeFile(path.join(sourceScratch, "HANDOFF.md"), "# old brief");
	await writeFile(path.join(sourceScratch, "qa", "nested.txt"), "nested");

	const harness = await setup(cwd, records);
	const result = await harness.definition.handler(
		invocation(harness, "", TARGET_ID),
	);
	assert.equal(result.kind, "success");

	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.ok(brief.includes(`Directory: \`${sourceScratch}/\``));
	assert.doesNotMatch(brief, /demo\.html|report\.png|\.hidden|nested\.txt/);
	assert.doesNotMatch(brief, /## Scratch files/);
});

test("handoff shows each ancestor's scratch directory using its own cwd", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	const ancestorCwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-anc-"));
	t.after(async () => {
		await rm(cwd, { recursive: true, force: true });
		await rm(ancestorCwd, { recursive: true, force: true });
	});

	const MISSING = "00000000-0000";
	const ANCESTOR = "aaaaaaaa-0000";
	const logMissing = sessionLog(MISSING, [{ ask: "step 0" }]);
	const logAncestor = {
		...sessionLog(ANCESTOR, [handoffSpec(MISSING), { ask: "step 1" }]),
		session: {
			version: 4,
			id: ANCESTOR,
			createdAt: CREATED,
			cwd: ancestorCwd,
			isSeeded: false,
		},
	} as unknown as SessionLogSnapshot;
	const logCurrent = sessionLog(CURRENT_ID, [
		handoffSpec(ANCESTOR),
		{ ask: "step 2" },
	]);

	const ancScratch = path.join(ancestorCwd, ".agents", "scratch", ANCESTOR);
	const missingScratch = path.join(cwd, ".agents", "scratch", MISSING);
	const curScratch = path.join(cwd, ".agents", "scratch", CURRENT_ID);
	await mkdir(ancScratch, { recursive: true });
	await mkdir(curScratch, { recursive: true });
	await writeFile(path.join(ancScratch, "demo.html"), "old demo");
	await writeFile(path.join(curScratch, "demo.html"), "new demo");
	await writeFile(path.join(curScratch, "notes.md"), "notes");

	const harness = await setup(cwd, recordsOf(MISSING, ANCESTOR, CURRENT_ID), {
		logs: {
			[MISSING]: logMissing,
			[ANCESTOR]: logAncestor,
			[CURRENT_ID]: logCurrent,
		},
	});
	const result = await harness.definition.handler(invocation(harness, ""));
	assert.equal(result.kind, "success");

	const brief = await readFile(
		path.join(cwd, ".agents", "scratch", LAUNCHED_ID, "HANDOFF.md"),
		"utf8",
	);
	assert.ok(
		brief.includes(
			`### Session \`${MISSING}\`\n\nDirectory: \`${missingScratch}/\``,
		),
	);
	assert.ok(
		brief.includes(
			`### Session \`${ANCESTOR}\`\n\nDirectory: \`${ancScratch}/\``,
		),
	);
	assert.ok(
		brief.includes(
			`### Session \`${CURRENT_ID}\`\n\nDirectory: \`${curScratch}/\``,
		),
	);
	assert.ok(brief.includes("**User (seq 1):** step 0"));
	assert.doesNotMatch(brief, /demo\.html|notes\.md/);
	assert.doesNotMatch(brief, /## Scratch files/);
	assert.deepEqual(harness.listed, []);
});
