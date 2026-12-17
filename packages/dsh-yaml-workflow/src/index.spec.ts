/**
 * PURPOSE: Unit tests for Cordis plugin entrypoint (src/index.ts).
 * CONTRACT: Tests plugin registration, slash commands (/wf, /wf-resume, /wf-abort), tool offers, save_output and wf_validate.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Context, Logger } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {
	CommandDefinition,
	CommandInvocation,
} from "@deepseek-ai/dsh-commands";
import { CommandId } from "@deepseek-ai/dsh-commands";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import type { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import { test, vi } from "vitest";
import { apply, Config, inject, name, type WorkflowConfig } from "./index.ts";
import {
	RUN_RECORD_NAME,
	readQueueRecords,
	readRunEvents,
} from "./runner/records.ts";
import { fold } from "./state/index.ts";
import type { WorkflowDocument } from "./types.ts";

test("plain Node imports the built JavaScript package entry", () => {
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`
		import assert from "node:assert/strict";
		assert.ok(import.meta.resolve("@lukstei/dsh-yaml-workflow").endsWith("/dist/index.js"));
		const plugin = await import("@lukstei/dsh-yaml-workflow");
		assert.equal(plugin.name, "dsh-workflow-runner");
		assert.equal(typeof plugin.apply, "function");
		assert.equal(typeof plugin.Config, "function");
		assert.deepEqual(plugin.inject, ["commands", "subagents", "tools", "skills", "agents", "workingDirectory"]);
	`,
		],
		{
			cwd: fileURLToPath(new URL("../", import.meta.url)),
			env: { ...process.env, NODE_OPTIONS: "" },
		},
	);
});

interface LogEntry {
	readonly type: string;
	readonly data?: unknown;
}

function createMockContext() {
	const listeners = new Set<(session: Session, event: SessionEvent) => void>();
	const registeredCommands = new Map<string, CommandDefinition>();
	const registeredTools = new Map<string, ToolDefinition>();
	const logs: { warn: string[]; info: string[]; error: string[] } = {
		warn: [],
		info: [],
		error: [],
	};

	const logger: Logger = {
		name: "dsh-workflow-runner",
		info(msg: string) {
			logs.info.push(msg);
		},
		warn(msg: string) {
			logs.warn.push(msg);
		},
		error(msg: string) {
			logs.error.push(msg);
		},
		debug() {},
	} as unknown as Logger;

	let registeredSkill: unknown = null;
	const skills = {
		register(skill: unknown) {
			registeredSkill = skill;
			return () => {
				registeredSkill = null;
			};
		},
	};

	let offered: AgentToolRegistry;
	let onAgentCreated: (payload: { agent: Agent }) => void;

	const ctx = {
		effect(fn: () => (() => void) | undefined) {
			return fn();
		},
		logger() {
			return logger;
		},
		skills,
		commands: {
			register(cmd: CommandDefinition) {
				registeredCommands.set(cmd.name, cmd);
			},
		},
		agents: { list: () => [], get: () => undefined },
		workingDirectory: {
			get: (session: { header: { cwd: string } }) => session.header.cwd,
		},
		tools: {
			include(registry: AgentToolRegistry) {
				offered = registry;
				for (const tool of registry.getAll())
					registeredTools.set(tool.name, tool);
			},
		},
		emit() {},
		on(
			event: string,
			listener: (session: Session, event: SessionEvent) => void,
		) {
			if (event === "agent/created") {
				// type-safe: the mock dispatches by event name, and this name carries the agent payload.
				onAgentCreated = listener as unknown as typeof onAgentCreated;
				return () => {};
			}
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};

	return {
		ctx,
		registeredCommands,
		registeredTools,
		offeredTo(session: { readonly id: string } & Session): string[] {
			// type-safe: the plugin reads only the Agent's identity and Session here.
			const agent = { id: session.id, session } as unknown as Agent;
			onAgentCreated({ agent });
			return offered.getAll(agent).map((tool) => tool.name);
		},
		getRegisteredSkill: () => registeredSkill,
		logs,
		publish(session: Session, event: SessionEvent) {
			for (const listener of [...listeners]) listener(session, event);
		},
	};
}

function makeSession(
	id: string,
	events: LogEntry[] = [],
	cwd = "/tmp",
): Session & { events: LogEntry[] } {
	return {
		id,
		header: { cwd },
		events,
		snapshotEvents: () => events,
		append(type: string, data: unknown) {
			events.push({ type, data });
		},
	} as unknown as Session & { events: LogEntry[] };
}

const OWNER = "sess-1";
const RUN_ID = "run-1";

const runEntry = (record: unknown): LogEntry => ({
	type: "command/run",
	data: {
		commandId: "wf-run-test",
		name: RUN_RECORD_NAME,
		args: JSON.stringify(record),
		source: { kind: "user" },
	},
});

function defEntry(
	workflow: WorkflowDocument,
	owner = OWNER,
	runId = RUN_ID,
): LogEntry {
	return runEntry({
		kind: "def",
		def: {
			runId,
			owner,
			workflow,
			invocation: { targetPath: "wf.yaml", resolvedArgs: {}, runId },
		},
	});
}

const eventEntry = (event: Record<string, unknown>, owner = OWNER): LogEntry =>
	runEntry({ kind: "event", event: { ...event, owner, runId: RUN_ID } });

const initEntry = (stepCount = 1, owner = OWNER): LogEntry =>
	eventEntry({ type: "init", stepCount }, owner);

function runningSession(
	id: string,
	workflow: WorkflowDocument,
	owner = id,
	runId = RUN_ID,
): Session & { events: LogEntry[] } {
	return makeSession(id, [
		defEntry(workflow, owner, runId),
		runEntry({
			kind: "event",
			event: { type: "init", runId, owner, stepCount: workflow.steps.length },
		}),
	]);
}

/** type-safe: the mock Session supplies only the surface the effects layer reads. */
function mockAgent(
	session: Session,
	extra: {
		readonly whenIdle?: () => Promise<void>;
		readonly followup?: () => void;
		readonly status?: Agent["status"];
	} = {},
) {
	return {
		id: session.id,
		session,
		status: extra.status ?? "idle",
		whenIdle: extra.whenIdle ?? (() => Promise.resolve()),
		followup: extra.followup ?? (() => {}),
	};
}

function createPublishedSession(
	id: string,
	cwd: string,
	publish: (session: Session, event: SessionEvent) => void,
) {
	const events: LogEntry[] = [];
	const session = {
		id,
		header: { cwd },
		events,
		snapshotEvents: () => events,
		append(type: string, data: unknown) {
			const event = { type, data };
			events.push(event);
			publish(session as unknown as Session, event as unknown as SessionEvent);
		},
	};
	return session as unknown as Session & { readonly events: LogEntry[] };
}

function createWaitingAgent(session: Session) {
	const idleWaiters: Array<() => void> = [];
	const agent = {
		id: session.id,
		session,
		status: "running" as "running" | "idle",
		whenIdle: () =>
			agent.status === "idle"
				? Promise.resolve()
				: new Promise<void>((resolve) => {
						idleWaiters.push(resolve);
					}),
		followup: () => {},
	};
	return {
		agent: agent as unknown as Agent,
		goIdle() {
			agent.status = "idle";
			for (const resolve of idleWaiters.splice(0)) resolve();
		},
	};
}

function commandId(id: string) {
	return CommandId(id);
}

async function withFlowDir(
	content: string,
	fn: (dir: string) => Promise<void>,
): Promise<void> {
	const dir = await mkdtemp(path.join(tmpdir(), "dsh-wf-queue-"));
	await writeFile(path.join(dir, "flow.yaml"), content, "utf8");
	try {
		await fn(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const workflowWithStep = (
	step: WorkflowDocument["steps"][number],
): WorkflowDocument => ({
	args: {},
	steps: [step],
});

test("plugin metadata exports", () => {
	assert.equal(name, "dsh-workflow-runner");
	// edge case: the shipped plugin row uses an empty config, so the default must materialize.
	assert.deepEqual(Config({} as WorkflowConfig), {
		modelShortcuts: {},
		subagentWith: [],
	});
	assert.deepEqual(inject, [
		"commands",
		"subagents",
		"tools",
		"skills",
		"agents",
		"workingDirectory",
	]);
});

test("apply does not start when the model shortcut config is invalid", async () => {
	const { ctx, registeredCommands, registeredTools, getRegisteredSkill } =
		createMockContext();

	await assert.rejects(
		() =>
			apply(ctx as unknown as Context, {
				modelShortcuts: { fast: "deepseek-chat" },
				subagentWith: [],
			}),
		/Invalid config for dsh-workflow-runner:\n- modelShortcuts\.fast: expected '<llmProvider>\/<model>\[:thinking\]'/,
	);

	assert.equal(registeredCommands.size, 0);
	assert.equal(registeredTools.size, 0);
	assert.equal(getRegisteredSkill(), null);
});

test("apply registers commands and tools", async () => {
	const { ctx, registeredCommands, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	assert.ok(registeredCommands.has("wf"));
	assert.ok(registeredCommands.has("wf-resume"));
	assert.ok(registeredCommands.has("wf-abort"));
	assert.ok(registeredCommands.has("wf-list"));
	assert.ok(registeredCommands.has("wf-validate"));
	assert.ok(registeredTools.has("save_output"));
	assert.ok(registeredTools.has("wf_validate"));
});

test("apply throws when injected tools service is missing", async () => {
	const { ctx } = createMockContext();
	const ctxNoTools = { ...ctx, tools: undefined };
	await assert.rejects(
		async () =>
			apply(ctxNoTools as unknown as Context, {
				modelShortcuts: {},
				subagentWith: [],
			}),
		TypeError,
	);
});

test("plugin registers embedded skill", async () => {
	const { ctx, getRegisteredSkill } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const skill = getRegisteredSkill() as {
		name: string;
		description: string;
		content: string;
	} | null;
	assert.ok(skill);
	assert.equal(skill.name, "yaml-workflow");
	assert.ok(skill.description.length > 0);
	assert.ok(skill.content.includes("YAML Workflow Skill"));
});

test("tool offer: save_output only while running, wf_validate after workflow activity or skill", async () => {
	const { ctx, offeredTo } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const inactive = makeSession("sess-inactive");
	assert.deepEqual(offeredTo(inactive), []);

	const skillSession = makeSession("sess-skill", [
		{
			type: "tool/call",
			data: {
				name: "skill",
				arguments: JSON.stringify({ name: "yaml-workflow" }),
			},
		},
	]);
	assert.deepEqual(offeredTo(skillSession), ["wf_validate"]);

	const commandSession = makeSession("sess-cmd", [
		{ type: "command/run", data: { name: "wf", args: "deploy.yaml" } },
	]);
	assert.deepEqual(offeredTo(commandSession), []);

	const queuedSession = makeSession("sess-queued-offer", [
		runEntry({
			kind: "queue",
			queue: {
				queueId: "cmd-queued",
				runId: "cmd-queued",
				owner: "sess-queued-offer",
				state: "queued",
				rawInput: "deploy.yaml",
			},
		}),
	]);
	assert.deepEqual(offeredTo(queuedSession), []);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
	});
	const running = runningSession("sess-running", workflow, "sess-running");
	assert.deepEqual(offeredTo(running), ["save_output", "wf_validate"]);

	const aborted = makeSession("sess-aborted", [
		defEntry(workflow, "sess-aborted"),
		runEntry({
			kind: "event",
			event: {
				type: "init",
				runId: RUN_ID,
				owner: "sess-aborted",
				stepCount: 1,
			},
		}),
		runEntry({
			kind: "event",
			event: { type: "aborted", runId: RUN_ID, owner: "sess-aborted" },
		}),
	]);
	assert.deepEqual(offeredTo(aborted), ["wf_validate"]);
});

test("agent creation pauses a run left running by a previous process", async () => {
	const { ctx, offeredTo } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "First",
		prompt: "First step",
	});
	const session = runningSession("sess-restart", workflow, "sess-restart");
	offeredTo(session);

	const state = fold(readRunEvents(session.events), "sess-restart").state;
	assert.equal(state?.status, "paused");
	assert.equal(
		state?.status === "paused" ? state.reason.kind : undefined,
		"interrupted",
	);
	const repair = session.events
		.filter((event) => event.type === "command/run")
		.map((event) => {
			const data = event.data as {
				readonly name?: string;
				readonly args?: string;
			};
			return data.name === RUN_RECORD_NAME && typeof data.args === "string"
				? (JSON.parse(data.args) as {
						readonly kind?: string;
						readonly event?: {
							readonly type?: string;
							readonly owner?: string;
						};
					})
				: undefined;
		})
		.find((record) => record?.event?.type === "paused");
	assert.equal(repair?.event?.owner, "sess-restart");
});

test("save_output tool: render helper returns formatted text", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const tool = registeredTools.get("save_output");
	assert.ok(tool);
	const rendered = tool.output.render(
		{ name: "token", value: "abc" },
		{ success: true, message: "Saved token" },
	);
	assert.deepEqual(rendered, [{ type: "text", text: "Saved token" }]);
});

test("save_output tool execute: fails when agent session is missing", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const res = await tool.execute({ name: "token", value: "val" }, {
		agent: undefined,
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message: "No active agent session",
	});
});

test("save_output tool execute: fails when no active workflow run exists", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const session = makeSession(OWNER);
	const res = await tool.execute({ name: "token", value: "val" }, {
		agent: mockAgent(session),
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message: "No active workflow run found",
	});
});

test("save_output tool execute: fails when workflow is not running", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
	});
	const session = makeSession(OWNER, [
		defEntry(workflow),
		initEntry(),
		eventEntry({
			type: "paused",
			reason: { kind: "gate", resumeAt: 1 },
		}),
	]);
	const res = await tool.execute({ name: "token", value: "val" }, {
		agent: mockAgent(session),
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message: "Workflow is not currently running",
	});
});

test("save_output tool execute: fails when current step declares no outputs", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
	});
	const session = makeSession(OWNER, [defEntry(workflow), initEntry()]);
	const res = await tool.execute({ name: "token", value: "val" }, {
		agent: mockAgent(session),
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message: "Current step 1 does not declare any outputs",
	});
});

test("save_output tool execute: fails when output name is undeclared or non-string", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
		outputs: { report: { type: "file", path: "out.md", base: "scratch" } },
	});
	const session = makeSession(OWNER, [defEntry(workflow), initEntry()]);
	const res = await tool.execute({ name: "report", value: "val" }, {
		agent: mockAgent(session),
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message:
			"Current step does not declare a string or list output named 'report'",
	});
});

test("save_output tool execute: successfully saves output and appends a wf-run event", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
		outputs: { token: { type: "string" } },
	});
	const session = makeSession(OWNER, [defEntry(workflow), initEntry()]);
	const appended: LogEntry[] = [];
	const mutable = session as unknown as {
		append: (type: string, data: unknown) => void;
	};
	const originalAppend = mutable.append.bind(session);
	mutable.append = (type: string, data: unknown) => {
		appended.push({ type, data });
		originalAppend(type, data);
	};

	const res = await tool.execute({ name: "token", value: "secret-xyz" }, {
		agent: mockAgent(session),
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: true,
		message: "Successfully saved output 'token'",
	});
	assert.equal(appended.length, 2);
	assert.equal(appended[0].type, "command/run");
	assert.equal((appended[0].data as { name: string }).name, RUN_RECORD_NAME);
	assert.equal(appended[1].type, "command/done");

	const record = JSON.parse((appended[0].data as { args: string }).args) as {
		readonly kind: string;
		readonly event: {
			readonly type: string;
			readonly name: string;
			readonly value: string;
		};
	};
	assert.equal(record.kind, "event");
	assert.deepEqual(record.event, {
		type: "output",
		runId: RUN_ID,
		owner: OWNER,
		name: "token",
		value: "secret-xyz",
	});
});

test("save_output tool execute: validates and saves list outputs with bounds", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const tool = registeredTools.get("save_output");
	assert.ok(tool);

	const workflow = workflowWithStep({
		kind: "prompt",
		name: "Step 1",
		prompt: "work",
		outputs: { items: { type: "list", min: 1, max: 2 } },
	});
	const makeAgent = () =>
		mockAgent(makeSession(OWNER, [defEntry(workflow), initEntry()]));

	const tooFew = await tool.execute({ name: "items", value: "[]" }, {
		agent: makeAgent(),
	} as unknown as Parameters<typeof tool.execute>[1]);
	assert.equal((tooFew as { success: boolean }).success, false);
	assert.match((tooFew as { message: string }).message, /at least 1 item/);

	const tooMany = await tool.execute(
		{ name: "items", value: JSON.stringify(["a", "b", "c"]) },
		{ agent: makeAgent() } as unknown as Parameters<typeof tool.execute>[1],
	);
	assert.equal((tooMany as { success: boolean }).success, false);
	assert.match((tooMany as { message: string }).message, /at most 2 items/);

	const session = makeSession(OWNER, [defEntry(workflow), initEntry()]);
	const appended: LogEntry[] = [];
	const mutable = session as unknown as {
		append: (type: string, data: unknown) => void;
	};
	mutable.append = (type: string, data: unknown) => {
		appended.push({ type, data });
	};
	const saved = await tool.execute(
		{ name: "items", value: JSON.stringify(["a", "b"]) },
		{ agent: mockAgent(session) } as unknown as Parameters<
			typeof tool.execute
		>[1],
	);
	assert.deepEqual(saved, {
		success: true,
		message: "Successfully saved output 'items'",
	});
	const record = JSON.parse((appended[0].data as { args: string }).args) as {
		readonly event: { readonly value: string };
	};
	assert.equal(record.event.value, '["a","b"]');
});

test("/wf command: returns validation error for missing workflow file", async () => {
	const { ctx, registeredCommands } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	const session = makeSession("test-sess");
	const res = await wfCmd.handler({
		rawInput: "missing.yaml",
		agent: mockAgent(session),
	} as unknown as CommandInvocation);

	assert.equal(res.kind, "error");
	assert.ok(res.text);
	assert.match(res.text, /not found/);
});

test("/wf command: validates, acknowledges and starts the run after command/done", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-wf-cmd-"));
	await writeFile(
		path.join(testDir, "flow.yaml"),
		'name: Valid Flow\nsteps:\n  - print: "All good"\n',
		"utf8",
	);
	try {
		const events: LogEntry[] = [];
		const session = {
			id: "sess-success",
			header: { cwd: testDir },
			snapshotEvents: () => events,
			append(type: string, data: unknown) {
				const event = { type, data };
				events.push(event);
				publish(
					session as unknown as Session,
					event as unknown as SessionEvent,
				);
			},
		};
		const agent = mockAgent(session as unknown as Session);
		const commandId = CommandId("accepted-command");
		session.append("command/run", {
			commandId,
			name: "wf",
			args: "flow.yaml",
			source: { kind: "user" },
		});
		const res = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent,
			commandId,
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);

		assert.deepEqual(res, { kind: "success", text: "Workflow starting" });
		session.append("command/done", { commandId, ...res });
		await vi.waitFor(() =>
			assert.equal(
				fold(readRunEvents(events), "sess-success").state?.status,
				"completed",
			),
		);
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("/wf queues while the agent is busy, rejects a second queue, and starts the validated snapshot once idle", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	await withFlowDir('steps:\n  - print: "first version"\n', async (dir) => {
		const session = createPublishedSession("sess-queue", dir, publish);
		const waiter = createWaitingAgent(session);
		const invoke = (id: string) =>
			wfCmd.handler({
				rawInput: "flow.yaml",
				agent: waiter.agent,
				commandId: commandId(id),
				attachments: [],
				signal: new AbortController().signal,
			} as unknown as CommandInvocation);

		const first = await invoke("cmd-queue");
		assert.deepEqual(first, {
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		const queued = readQueueRecords(session.events).at(-1);
		assert.equal(queued?.state, "queued");
		assert.equal(queued?.runId, "cmd-queue");
		assert.equal(queued?.rawInput, "flow.yaml");

		const second = await invoke("cmd-other");
		assert.equal(second.kind, "error");
		assert.equal(second.text, "A workflow is already queued in this session");

		await writeFile(
			path.join(dir, "flow.yaml"),
			'steps:\n  - print: "second version"\n',
			"utf8",
		);
		session.append("command/done", {
			commandId: commandId("cmd-queue"),
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			fold(readRunEvents(session.events), "sess-queue").state,
			undefined,
		);

		waiter.goIdle();
		await vi.waitFor(() =>
			assert.equal(
				fold(readRunEvents(session.events), "sess-queue").state?.status,
				"completed",
			),
		);
		const printTexts = session.events.flatMap((event) => {
			if (event.type !== "command/run") return [];
			const args = (event.data as { readonly args?: unknown }).args;
			if (typeof args !== "string") return [];
			const parsed = JSON.parse(args) as {
				readonly kind?: string;
				readonly display?: { readonly kind?: string; readonly text?: string };
			};
			return parsed.kind === "display" && parsed.display?.kind === "print"
				? [parsed.display.text]
				: [];
		});
		assert.deepEqual(printTexts, ["first version"]);
	});
});

test("/wf abort watcher cancels a queued startup when the busy turn is stopped", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession("sess-stop", dir, publish);
		const waiter = createWaitingAgent(session);
		const res = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent: waiter.agent,
			commandId: commandId("cmd-stop"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(res.kind, "success");
		session.append("command/done", {
			commandId: commandId("cmd-stop"),
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		session.append("turn/end", {
			turn: 0,
			reason: { kind: "aborted", reason: { kind: "user" } },
		});
		await vi.waitFor(() =>
			assert.equal(readQueueRecords(session.events).at(-1)?.state, "cancelled"),
		);
		assert.equal(
			fold(readRunEvents(session.events), "sess-stop").state,
			undefined,
		);
		waiter.goIdle();
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			fold(readRunEvents(session.events), "sess-stop").state,
			undefined,
		);
	});
});

test("/wf Stop during validation cancels the pending workflow instead of starting it", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession(
			"sess-stop-validating",
			dir,
			publish,
		);
		const waiter = createWaitingAgent(session);
		const id = commandId("cmd-stop-validating");
		const pending = wfCmd.handler({
			rawInput: "flow.yaml",
			agent: waiter.agent,
			commandId: id,
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		session.append("turn/end", {
			turn: 0,
			reason: { kind: "aborted", reason: { kind: "user" } },
		});
		waiter.goIdle();
		const res = await pending;
		assert.deepEqual(res, {
			kind: "success",
			text: "Workflow cancelled before it was queued",
		});
		session.append("command/done", {
			commandId: id,
			kind: "success",
			text: res.text,
		});
		await vi.waitFor(() =>
			assert.equal(readQueueRecords(session.events).at(-1)?.state, "cancelled"),
		);
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			fold(readRunEvents(session.events), "sess-stop-validating").state,
			undefined,
		);
	});
});

test("/wf-abort cancels a queued workflow before it starts", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	const abortCmd = registeredCommands.get("wf-abort");
	assert.ok(wfCmd);
	assert.ok(abortCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession("sess-abort-queued", dir, publish);
		const waiter = createWaitingAgent(session);
		const res = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent: waiter.agent,
			commandId: commandId("cmd-abort-queued"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(res.kind, "success");
		const abortRes = await abortCmd.handler({
			rawInput: "",
			agent: waiter.agent,
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.deepEqual(abortRes, {
			kind: "success",
			text: "Queued workflow cancelled",
		});
		assert.equal(readQueueRecords(session.events).at(-1)?.state, "cancelled");
		session.append("command/done", {
			commandId: commandId("cmd-abort-queued"),
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		waiter.goIdle();
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			fold(readRunEvents(session.events), "sess-abort-queued").state,
			undefined,
		);
	});
});

test("/wf-abort cancels a queued workflow while it waits for idle and during validation", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	const abortCmd = registeredCommands.get("wf-abort");
	assert.ok(wfCmd);
	assert.ok(abortCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession("sess-abort-starting", dir, publish);
		const waiter = createWaitingAgent(session);
		await wfCmd.handler({
			rawInput: "flow.yaml",
			agent: waiter.agent,
			commandId: commandId("cmd-starting"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		session.append("command/done", {
			commandId: commandId("cmd-starting"),
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		const abortRes = await abortCmd.handler({
			rawInput: "",
			agent: waiter.agent,
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(abortRes.kind, "success");
		await vi.waitFor(() =>
			assert.equal(readQueueRecords(session.events).at(-1)?.state, "cancelled"),
		);
		waiter.goIdle();
		assert.equal(
			fold(readRunEvents(session.events), "sess-abort-starting").state,
			undefined,
		);

		const validatingSession = createPublishedSession(
			"sess-abort-validating",
			dir,
			publish,
		);
		const validatingWaiter = createWaitingAgent(validatingSession);
		const validating = wfCmd.handler({
			rawInput: "flow.yaml",
			agent: validatingWaiter.agent,
			commandId: commandId("cmd-validating"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		const validatingAbort = await abortCmd.handler({
			rawInput: "",
			agent: validatingWaiter.agent,
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(validatingAbort.kind, "success");
		const validatingRes = await validating;
		assert.deepEqual(validatingRes, {
			kind: "success",
			text: "Workflow cancelled before it was queued",
		});
		assert.equal(
			readQueueRecords(validatingSession.events).at(-1)?.state,
			"cancelled",
		);
		validatingSession.append("command/done", {
			commandId: commandId("cmd-validating"),
			kind: "success",
			text: "Workflow cancelled before it was queued",
		});
		validatingWaiter.goIdle();
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			fold(readRunEvents(validatingSession.events), "sess-abort-validating")
				.state,
			undefined,
		);
	});
});

test("/wf failed queue start shows a failed queue record and validation errors release admission", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession("sess-failed-start", dir, publish);
		const waiter = createWaitingAgent(session);
		const res = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent: waiter.agent,
			commandId: commandId("cmd-failed-start"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(res.kind, "success");
		(
			waiter.agent as unknown as {
				whenIdle: () => Promise<void>;
			}
		).whenIdle = () => Promise.reject(new Error("Agent connection dropped"));
		session.append("command/done", {
			commandId: commandId("cmd-failed-start"),
			kind: "success",
			text: "Workflow queued; starts when the current turn finishes",
		});
		await vi.waitFor(() => {
			const failed = readQueueRecords(session.events).at(-1);
			assert.equal(failed?.state, "failed");
			assert.match(failed?.error ?? "", /Agent connection dropped/);
		});
		assert.equal(
			fold(readRunEvents(session.events), "sess-failed-start").state,
			undefined,
		);

		const idleSession = createPublishedSession(
			"sess-validation-release",
			dir,
			publish,
		);
		const idleAgent = mockAgent(idleSession);
		const missing = await wfCmd.handler({
			rawInput: "missing.yaml",
			agent: idleAgent,
			commandId: commandId("cmd-missing"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(missing.kind, "error");
		const valid = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent: idleAgent,
			commandId: commandId("cmd-valid"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.deepEqual(valid, { kind: "success", text: "Workflow starting" });
	});
});

test("/wf rejects a concurrent command while the first is still validating", async () => {
	const { ctx, registeredCommands, publish } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const wfCmd = registeredCommands.get("wf");
	assert.ok(wfCmd);

	await withFlowDir('steps:\n  - print: "hello"\n', async (dir) => {
		const session = createPublishedSession("sess-concurrent", dir, publish);
		const agent = mockAgent(session);
		const first = wfCmd.handler({
			rawInput: "flow.yaml",
			agent,
			commandId: commandId("cmd-first"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		const second = await wfCmd.handler({
			rawInput: "flow.yaml",
			agent,
			commandId: commandId("cmd-second"),
			attachments: [],
			signal: new AbortController().signal,
		} as unknown as CommandInvocation);
		assert.equal(second.kind, "error");
		assert.equal(second.text, "A workflow is already queued in this session");
		assert.deepEqual(await first, {
			kind: "success",
			text: "Workflow starting",
		});
		session.append("command/done", {
			commandId: commandId("cmd-first"),
			kind: "success",
			text: "Workflow starting",
		});
		await vi.waitFor(() =>
			assert.equal(
				fold(readRunEvents(session.events), "sess-concurrent").state?.status,
				"completed",
			),
		);
	});
});

test("agent creation fails an orphan queued workflow after a restart", async () => {
	const { ctx, offeredTo } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});
	const session = makeSession("sess-restart-queue", [
		runEntry({
			kind: "queue",
			queue: {
				queueId: "cmd-restart",
				runId: "cmd-restart",
				owner: "sess-restart-queue",
				state: "queued",
				rawInput: "flow.yaml",
			},
		}),
	]);
	assert.deepEqual(offeredTo(session), []);
	const latest = readQueueRecords(session.events).at(-1);
	assert.equal(latest?.state, "failed");
	assert.equal(
		latest?.error,
		"Workflow was not started before the harness restarted",
	);
});

test("/wf-resume, /wf-abort and /wf-validate command handlers report missing targets", async () => {
	const { ctx, registeredCommands } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const resumeCmd = registeredCommands.get("wf-resume");
	assert.ok(resumeCmd);
	const abortCmd = registeredCommands.get("wf-abort");
	assert.ok(abortCmd);
	const validateCmd = registeredCommands.get("wf-validate");
	assert.ok(validateCmd);

	const session = makeSession("sess-1");
	const agent = mockAgent(session);

	const resumeRes = await resumeCmd.handler({
		rawInput: "user guidance",
		agent,
		signal: new AbortController().signal,
	} as unknown as CommandInvocation);
	assert.equal(resumeRes.kind, "error");
	assert.match(resumeRes.text ?? "", /No interrupted workflow found/);

	const abortRes = await abortCmd.handler({
		rawInput: "",
		agent,
	} as unknown as CommandInvocation);
	assert.equal(abortRes.kind, "error");
	assert.match(abortRes.text ?? "", /No active workflow to discard/);

	const validateRes = await validateCmd.handler({
		rawInput: "",
		agent,
	} as unknown as CommandInvocation);
	assert.equal(validateRes.kind, "error");
	assert.equal(
		validateRes.text,
		"Usage: /wf-validate <workflow.yaml> [key=value ...]",
	);
});

test("wf_validate tool: render helper returns formatted text", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const tool = registeredTools.get("wf_validate");
	assert.ok(tool);
	const rendered = tool.output.render(
		{ target: "test.yaml" },
		{ success: true, message: "Valid workflow" },
	);
	assert.deepEqual(rendered, [{ type: "text", text: "Valid workflow" }]);
});

test("wf_validate tool execute: fails when agent session is missing", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const tool = registeredTools.get("wf_validate");
	assert.ok(tool);

	const res = await tool.execute({ target: "test.yaml" }, {
		agent: undefined,
	} as unknown as Parameters<typeof tool.execute>[1]);

	assert.deepEqual(res, {
		success: false,
		message: "No active agent session",
	});
});

test("wf_validate tool execute: validates workflow target and returns diagnostics", async () => {
	const { ctx, registeredTools } = createMockContext();
	await apply(ctx as unknown as Context, {
		modelShortcuts: {},
		subagentWith: [],
	});

	const tool = registeredTools.get("wf_validate");
	assert.ok(tool);

	const mockAgentFor = (cwd: string) =>
		mockAgent(makeSession("sess-1", [], cwd));

	// 1. Error case (missing file)
	const errRes = (await tool.execute({ target: "nonexistent.yaml" }, {
		agent: mockAgentFor("/tmp"),
	} as unknown as Parameters<typeof tool.execute>[1])) as {
		success: boolean;
		message: string;
	};
	assert.equal(errRes.success, false);
	assert.match(errRes.message, /Failed to load workflow/);

	// 2. Error case with args
	const emptyRes = (await tool.execute({ target: "", args: "foo=bar" }, {
		agent: mockAgentFor("/tmp"),
	} as unknown as Parameters<typeof tool.execute>[1])) as {
		success: boolean;
		message: string;
	};
	assert.equal(emptyRes.success, false);
	assert.equal(emptyRes.message, "Target workflow path is required");

	// 3. Success case with valid workflow file
	const dir = await mkdtemp(path.join(tmpdir(), "dsh-wf-validate-tool-"));
	try {
		await writeFile(
			path.join(dir, "valid.yaml"),
			'name: Valid Tool Flow\nsteps:\n  - print: "ok"\n',
			"utf8",
		);
		const validAgent = mockAgentFor(dir);
		const successRes = (await tool.execute({ target: "valid.yaml" }, {
			agent: validAgent,
		} as unknown as Parameters<typeof tool.execute>[1])) as {
			success: boolean;
			message: string;
		};
		assert.equal(successRes.success, true);
		assert.match(successRes.message, /Valid Tool Flow/);

		// 4. Success case with path containing whitespace
		await writeFile(
			path.join(dir, "my flow.yaml"),
			'name: Space Flow\nsteps:\n  - print: "ok"\n',
			"utf8",
		);
		const spaceRes = (await tool.execute({ target: "my flow.yaml" }, {
			agent: validAgent,
		} as unknown as Parameters<typeof tool.execute>[1])) as {
			success: boolean;
			message: string;
		};
		assert.equal(spaceRes.success, true);
		assert.match(spaceRes.message, /Space Flow/);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
