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
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	SessionLogSnapshot,
	SessionRecord,
} from "@deepseek-ai/dsh-session-query";
import type { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import {
	handoffInstruction,
	parentSessionId,
	renderHandoff,
	type ScratchListing,
} from "./handoff.ts";
import * as plugin from "./index.ts";
import { formatLaunchResult, launchedSessionId } from "./launch.ts";

const CURRENT_ID = "session-11111111-2222-3333-4444-555555555555";
const TARGET_ID = "06542298-c989-417d-9ed4-fa5877768140";
const LAUNCHED_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const WORKSPACE_ID =
	"99999999-8888-7777-6666-555555555555" as unknown as WorkspaceId;
const CREATED = 1700000000000;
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

interface Harness {
	readonly definition: CommandDefinition;
	readonly followups: unknown[];
	readonly created: SessionCreateRequest[];
	readonly selections: ModelSelection[];
	/** Calls into the `llm` service, in order. */
	readonly llmCalls: string[];
	readonly read: string[];
	readonly kanban: string[];
	readonly titles: { sessionId: unknown; title: string }[];
}

async function setup(
	cwd: string,
	sessions: readonly SessionRecord[],
	options: {
		readonly resolveError?: string;
		readonly unassigned?: boolean;
		readonly sourceTitle?: string;
		readonly logs?: Readonly<Record<string, SessionLogSnapshot | Error>>;
		readonly listProvidersError?: string;
	} = {},
): Promise<Harness> {
	const definition: CommandDefinition[] = [];
	const followups: unknown[] = [];
	const created: SessionCreateRequest[] = [];
	const selections: ModelSelection[] = [];
	const llmCalls: string[] = [];
	const read: string[] = [];
	const kanban: string[] = [];
	const titles: { sessionId: unknown; title: string }[] = [];
	const launched = {
		session: { id: LAUNCHED_ID, header: { agentPreset: "code" } },
		model: {
			current: () => undefined,
			select: (selection: ModelSelection) => {
				selections.push(selection);
			},
		},
		followup: (message: unknown) => {
			followups.push(message);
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
			titles.push({ sessionId: session.id, title });
			return { title };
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
	ctx.provide("workingDirectory", { get: () => cwd });
	ctx.provide("sessionQuery", {
		listSessions: async () => sessions,
		readSession: async (sessionId: string) => {
			read.push(sessionId);
			const log =
				options.logs === undefined ? undefined : options.logs[sessionId];
			if (log instanceof Error) throw log;
			return log === undefined ? snapshot : log;
		},
	});
	ctx.provide("workspaceRegistry", {
		list: () => [
			{
				id: WORKSPACE_ID,
				sessionIds: options.unassigned === true ? [] : [CURRENT_ID],
			},
		],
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
	plugin.apply(ctx, {});
	return {
		definition: definition[0],
		followups,
		created,
		selections,
		llmCalls,
		read,
		kanban,
		titles,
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

test("renderHandoff summarizes goal, turns, failures and scratch files", () => {
	const rendered = renderHandoff(
		[snapshot],
		new Map([
			[
				TARGET_ID,
				{ dir: `/repo/app/.agents/scratch/${TARGET_ID}`, names: ["demo.html"] },
			],
		]),
	);

	assert.equal(rendered.turns, 2);
	assert.equal(
		rendered.markdown,
		`# Handoff — ${TARGET_ID}

- session: \`${TARGET_ID}\`
- cwd: \`/repo/app\`
- created: 2023-11-14T22:13:20.000Z
- events: 12
- turns: 2

Cut text (\`[N chars omitted]\`) and omitted turns, messages or failures are still in the session logs. When the brief lacks context you need, look it up with the session tools if they are available: \`session_event_read\` (\`session_id\`, \`seq\`) reads one event in full, \`session_event_search\` (\`session_id\`, \`query\`, \`seq_from\`, \`seq_to\`) searches a seq range. Seqs count per session: always pass the \`session_id\` from the \`### Session\` heading above a seq; without it the tools read your own session.

## Original goal

Build the handoff command plugin

## Turns

### Session \`${TARGET_ID}\`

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

## Failures

### Session \`${TARGET_ID}\`

- **T2** (seq 11) tool \`bash\`: command failed: exit 1

## Scratch files

### Session \`${TARGET_ID}\`

Directory: \`/repo/app/.agents/scratch/${TARGET_ID}/\`

- \`demo.html\`
`,
	);
});

test("renderHandoff degrades every empty section to none", () => {
	const rendered = renderHandoff([
		{
			session: {
				version: 4,
				id: TARGET_ID,
				createdAt: CREATED,
				isSeeded: false,
			},
			inheritedEventCount: 0,
			events: [],
		} as unknown as SessionLogSnapshot,
	]);

	assert.equal(rendered.turns, 0);
	assert.match(rendered.markdown, /^- cwd: `unknown`$/m);
	assert.match(rendered.markdown, /## Original goal\n\nnone\n/);
	assert.match(rendered.markdown, /## Turns\n\nnone\n/);
	assert.match(rendered.markdown, /## Scratch files\n\nnone\n/);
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

	const rendered = renderHandoff([
		{
			session: {
				version: 4,
				id: TARGET_ID,
				createdAt: CREATED,
				isSeeded: false,
			},
			inheritedEventCount: 0,
			events: events as SessionEvent[],
		} as unknown as SessionLogSnapshot,
	]);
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

	const md = renderHandoff([
		{
			session: {
				version: 4,
				id: TARGET_ID,
				createdAt: CREATED,
				isSeeded: false,
			},
			inheritedEventCount: 0,
			events,
		} as unknown as SessionLogSnapshot,
	]).markdown;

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

	const rendered = renderHandoff([
		{
			session: {
				version: 4,
				id: TARGET_ID,
				createdAt: CREATED,
				isSeeded: false,
			},
			inheritedEventCount: 0,
			events,
		} as unknown as SessionLogSnapshot,
	]);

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
	assert.match(JSON.stringify(harness.followups[0]), /HANDOFF\.md/);
	assert.match(JSON.stringify(harness.followups[0]), /\*\*Goal:\*\* /);
	assert.equal(harness.kanban.length, 2);
	const resumed = JSON.parse(harness.kanban[1].slice("/kanban ".length)) as {
		label: string;
	};
	assert.match(
		resumed.label,
		/^Resumed from session 11111111 \(Handoff at \d{4}-\d\d-\d\d \d\d:\d\d\)$/,
	);
	assert.deepEqual(
		{ ...resumed, label: "" },
		{
			action: "add-link",
			label: "",
			url: `dsh://sessions/${CURRENT_ID}`,
			priority: -1000,
		},
	);
	const init = JSON.parse(harness.kanban[0].slice("/kanban ".length)) as {
		action: string;
		createdAt: unknown;
	};
	assert.equal(init.action, "init");
	assert.equal(typeof init.createdAt, "number");
});

test("handoff launch copies kanban links from the source session", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const link =
		'{"action":"add-link","label":"PR","url":"https://x.test/1","priority":-1}';
	const original = snapshot.events;
	(snapshot as { events: unknown }).events = [
		...original,
		{
			type: "command/run",
			seq: 99,
			time: CREATED,
			data: { name: "kanban", args: link },
		},
	];
	t.after(() => {
		(snapshot as { events: unknown }).events = original;
	});

	const harness = await setup(cwd, records);
	await harness.definition.handler(invocation(harness, ""));

	assert.equal(harness.kanban.length, 3);
	assert.equal(harness.kanban[1], `/kanban ${link}`);
});

test("handoff launch names the new session after the source title", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, { sourceTitle: "Fix split panes" });
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.titles, [
		{ sessionId: LAUNCHED_ID, title: "Fix split panes" },
		{ sessionId: CURRENT_ID, title: "Fix split panes (Resumed)" },
	]);
});

test("handoff launch does not stack the (Resumed) suffix on the source title", async (t) => {
	const cwd = await mkdtemp(path.join(tmpdir(), "dsh-handoff-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	const harness = await setup(cwd, records, {
		sourceTitle: "Fix split panes (Resumed)",
	});
	await harness.definition.handler(invocation(harness, ""));

	assert.deepEqual(harness.titles, [
		{ sessionId: LAUNCHED_ID, title: "Fix split panes (Resumed)" },
	]);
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
});

test("handoffInstruction formats Goal, State, and Next as a Markdown list", () => {
	assert.equal(
		handoffInstruction(TARGET_ID, "/scratch/HANDOFF.md"),
		[
			`The handoff brief for session ${TARGET_ID} is at /scratch/HANDOFF.md.`,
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
	readonly failure?: string;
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
					source: { kind: "user" },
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
		if (spec.failure !== undefined) {
			log.push({
				type: "tool/result",
				seq: 0,
				time: CREATED,
				data: {
					turn,
					step: 1,
					message: {
						id: `r${turn}`,
						role: "tool",
						content: [],
						source: { kind: "tool" },
						toolCallId: `c${turn}`,
						isError: true,
					},
					error: { name: "Error", code: "X", reason: spec.failure },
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

test("a chained handoff keeps goal, turns, failures and scratch files grouped by source session", () => {
	const a = sessionLog("aaaaaaaa-0000", [
		{ ask: "original goal", path: "/repo/a.ts", failure: "boom" },
	]);
	const b = sessionLog("bbbbbbbb-0000", [
		{ ask: handoffInstruction("aaaaaaaa-0000", BRIEF), path: BRIEF },
		{ ask: "second ask", path: "/repo/b.ts" },
	]);
	const c = sessionLog("cccccccc-0000", [
		{ ask: handoffInstruction("bbbbbbbb-0000", BRIEF), path: BRIEF },
	]);

	assert.equal(parentSessionId(c), "bbbbbbbb-0000");
	assert.equal(parentSessionId(a), undefined);

	const scratch = new Map([
		[
			"aaaaaaaa-0000",
			{ dir: "/repo/.agents/scratch/aaaaaaaa-0000", names: ["demo.html"] },
		],
		[
			"bbbbbbbb-0000",
			{
				dir: "/repo/.agents/scratch/bbbbbbbb-0000",
				names: ["demo.html", "sheet.png"],
			},
		],
	]);
	const rendered = renderHandoff([a, b, c], scratch);
	assert.equal(rendered.turns, 2);
	assert.match(
		rendered.markdown,
		/- chain: `aaaaaaaa-0000` → `bbbbbbbb-0000` → `cccccccc-0000`/,
	);
	assert.match(rendered.markdown, /## Original goal\n\noriginal goal\n/);
	assert.match(
		rendered.markdown,
		/### Session `aaaaaaaa-0000`\n\n#### T1 \[completed\] \(seq 0–4\)\n\n\*\*User \(seq 1\):\*\*\n\noriginal goal\n\n\*\*Assistant:\*\* \(no reply\)/,
	);
	assert.match(
		rendered.markdown,
		/### Session `bbbbbbbb-0000`\n\n#### T2 \[completed\] \(seq 4–7\)\n\n\*\*User \(seq 5\):\*\*\n\nsecond ask/,
	);
	assert.match(
		rendered.markdown,
		/## Failures\n\n### Session `aaaaaaaa-0000`\n\n- \*\*T1\*\* \(seq 3\) tool `read`: boom\n/,
	);
	assert.ok(
		rendered.markdown.endsWith(
			"## Scratch files\n\n### Session `aaaaaaaa-0000`\n\nDirectory: `/repo/.agents/scratch/aaaaaaaa-0000/`\n\n- `demo.html`\n\n### Session `bbbbbbbb-0000`\n\nDirectory: `/repo/.agents/scratch/bbbbbbbb-0000/`\n\n- `demo.html`\n- `sheet.png`\n",
		),
	);
	assert.doesNotMatch(rendered.markdown, /HANDOFF\.md/);
});

test("a ten-link chain stays within the section bounds", () => {
	const chain: SessionLogSnapshot[] = [];
	const scratch = new Map<string, ScratchListing>();
	let previous: string | undefined;
	for (let link = 0; link < 10; link++) {
		const id = `${String(link).padStart(8, "0")}-0000`;
		const specs: TurnSpec[] = [];
		const files: string[] = [];
		if (previous !== undefined)
			specs.push({ ask: handoffInstruction(previous, BRIEF), path: BRIEF });
		for (let n = 0; n < 20; n++) {
			specs.push({
				ask: `ask ${link}.${n}`,
				path: `/repo/f${link}-${n}.ts`,
				failure: `fail ${link}.${n}`,
			});
			files.push(`f${link}-${n}.txt`);
		}
		chain.push(sessionLog(id, specs));
		scratch.set(id, { dir: `/repo/.agents/scratch/${id}`, names: files });
		previous = id;
	}

	const md = renderHandoff(chain, scratch).markdown;
	assert.match(
		md,
		/### Session `00000000-0000`\n\n#### T1 \[completed\] \(seq 0–4\)\n\n\*\*User \(seq 1\):\*\* ask 0\.0\n\n#### T2 /,
	);
	assert.match(md, /- … 180 older failures omitted/);
	assert.match(md, /- … 100 files omitted/);
	assert.match(md, /f9-19\.txt/);
	assert.doesNotMatch(md, /scratch\/00000000-0000/);
	assert.match(md, /ask 9\.19/);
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
			{ ask: handoffInstruction(parent, BRIEF) },
			...Array.from({ length: 30 }, (_, n) => ({ ask: `${id} ${n}` })),
		]);

	const md = renderHandoff([
		a,
		later("bbbbbbbb-0000", "aaaaaaaa-0000"),
		later("cccccccc-0000", "bbbbbbbb-0000"),
	]).markdown;

	assert.ok(
		md.includes(
			`#### T1 [completed] (seq 0–4)\n\n**User (seq 1):** start\n\n**User (seq 2):** never touch the disk\n\n**User (seq 3):** ${"H".repeat(600)} … [100 chars omitted] … ${"E".repeat(200)}\n\n### Session \`bbbbbbbb-0000\``,
		),
	);
});

test("old turns without a user message are only counted", () => {
	const specs = Array.from({ length: 40 }, (_, n) => ({ ask: `ask ${n}` }));
	specs[0] = { ask: "" };
	specs[1] = { ask: "" };

	const md = renderHandoff([sessionLog("aaaaaaaa-0000", specs)]).markdown;

	assert.match(
		md,
		/### Session `aaaaaaaa-0000`\n\n… 2 earlier turns omitted \(seq 0–5\)\n\n#### T3 /,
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
		[A]: sessionLog(A, [{ ask: handoffInstruction(B, BRIEF) }, { ask: "a" }]),
		[B]: sessionLog(B, [{ ask: handoffInstruction(A, BRIEF) }, { ask: "b" }]),
	});
	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [A, B]);
});

test("a deleted parent ends the chain without an error", async (t) => {
	const A = "aaaaaaaa-0000";
	const { harness, result } = await handoffOf(t, A, [A], {
		[A]: sessionLog(A, [
			{ ask: handoffInstruction("deleted-0000", BRIEF) },
			{ ask: "a" },
		]),
	});
	assert.equal(result.kind, "success");
	assert.deepEqual(harness.read, [A]);
});

test("a failing read of a listed parent surfaces as an error", async (t) => {
	const A = "aaaaaaaa-0000";
	const B = "bbbbbbbb-0000";
	const { result } = await handoffOf(t, A, [A, B], {
		[A]: sessionLog(A, [{ ask: handoffInstruction(B, BRIEF) }, { ask: "a" }]),
		[B]: new Error("corrupt log"),
	});
	assert.equal(result.kind, "error");
	assert.match(JSON.stringify(result), /Handoff failed: corrupt log/);
});

test("an instruction pasted later in a session is an ordinary ask", () => {
	const log = sessionLog("aaaaaaaa-0000", [
		{ ask: "real goal" },
		{ ask: handoffInstruction("bbbbbbbb-0000", BRIEF) },
	]);
	assert.equal(parentSessionId(log), undefined);
	const rendered = renderHandoff([log]);
	assert.equal(rendered.turns, 2);
	assert.match(
		rendered.markdown,
		/#### T2 \[completed\] \(seq 3–5\)\n\n\*\*User \(seq 4\):\*\*\n\nThe handoff brief for session bbbbbbbb-0000/,
	);
});

test("scratch directories and file names are kept whole, long failure reasons keep head and tail", () => {
	const longDir = `/repo/${"d".repeat(1000)}`;
	const longName = `${"p".repeat(1000)}.ts`;
	const md = renderHandoff(
		[
			sessionLog("aaaaaaaa-0000", [
				{
					ask: "go",
					path: "/repo/x.ts",
					failure: `${"a".repeat(150)}${"b".repeat(150)}`,
				},
			]),
		],
		new Map([["aaaaaaaa-0000", { dir: longDir, names: [longName] }]]),
	).markdown;
	assert.ok(md.includes(`Directory: \`${longDir}/\``));
	assert.ok(md.includes(`- \`${longName}\``));
	assert.match(
		md,
		/- \*\*T1\*\* \(seq 3\) tool `read`: a{120} … \[100 chars omitted\] … b{80}\n/,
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
	const md = renderHandoff([log]).markdown;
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
	const config = { defaults: { warmSoft: 42_000 } };
	const fiber = ctx.plugin(plugin, config);
	await fiber.await();
	assert.equal(fiber.state, 2);
	assert.deepEqual(registered, ["handoff"]);

	const table: unknown[] = [];
	ctx.emit("webserver/index-inject" as never, table);
	assert.deepEqual(table, [
		{
			kind: "global",
			name: "__DSH_SESSION_HANDOFF_CONFIG__",
			value: { defaults: { warmSoft: 42_000 }, providers: {}, models: {} },
		},
	]);
	await fiber.dispose();
});

test("handoff lists top-level regular scratch files and skips hidden files, subdirs, and HANDOFF.md", async (t) => {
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
	assert.ok(
		brief.endsWith(
			`## Scratch files\n\n### Session \`${TARGET_ID}\`\n\nDirectory: \`${sourceScratch}/\`\n\n- \`demo.html\`\n- \`report.png\`\n`,
		),
	);
	assert.doesNotMatch(brief, /\.hidden/);
	assert.doesNotMatch(brief, /nested\.txt/);
	assert.doesNotMatch(brief, /HANDOFF\.md/);
});

test("handoff groups scratch files by ancestor session and skips missing scratch dirs", async (t) => {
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
		...sessionLog(ANCESTOR, [
			{ ask: handoffInstruction(MISSING, BRIEF) },
			{ ask: "step 1" },
		]),
		session: {
			version: 4,
			id: ANCESTOR,
			createdAt: CREATED,
			cwd: ancestorCwd,
			isSeeded: false,
		},
	} as unknown as SessionLogSnapshot;
	const logCurrent = sessionLog(CURRENT_ID, [
		{ ask: handoffInstruction(ANCESTOR, BRIEF) },
		{ ask: "step 2" },
	]);

	const ancScratch = path.join(ancestorCwd, ".agents", "scratch", ANCESTOR);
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
		brief.endsWith(
			`## Scratch files\n\n### Session \`${ANCESTOR}\`\n\nDirectory: \`${ancScratch}/\`\n\n- \`demo.html\`\n\n### Session \`${CURRENT_ID}\`\n\nDirectory: \`${curScratch}/\`\n\n- \`demo.html\`\n- \`notes.md\`\n`,
		),
	);
	assert.doesNotMatch(brief, /scratch\/00000000-0000/);
});
