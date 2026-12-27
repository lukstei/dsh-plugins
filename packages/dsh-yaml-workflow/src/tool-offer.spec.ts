import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { type Agent, agentEvents } from "@deepseek-ai/dsh-agent";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import ToolsService from "@deepseek-ai/dsh-tools";
import { NativeToolRegistry, ToolStep } from "@deepseek-ai/dsh-tools/pipeline";
import { test } from "vitest";
import * as plugin from "./index.ts";
import { RUN_RECORD_NAME } from "./runner/records.ts";

function createAgent(id: string, events: SessionEvent[] = []) {
	const session = {
		id,
		header: { id },
		events,
		snapshotEvents: () => events,
	};
	// type-safe: the plugin and the real tools service only read the Agent's identity and Session.
	return { id, session } as unknown as Agent & {
		session: Session & { events: SessionEvent[] };
	};
}

// type-safe: the plugin reads only `type` and `data` of these events.
const skillCall = {
	type: "tool/call",
	data: { name: "skill", arguments: JSON.stringify({ name: "yaml-workflow" }) },
} as unknown as SessionEvent;

const runRecord = (record: object) =>
	// type-safe: the fold reads only `type` and `data` of these events.
	({
		type: "command/run",
		data: { name: RUN_RECORD_NAME, args: JSON.stringify(record) },
	}) as unknown as SessionEvent;

const definition = {
	runId: "run-1",
	owner: "live",
	workflow: {
		name: "Flow",
		args: {},
		steps: [{ kind: "prompt", prompt: "Step 1" }],
	},
	invocation: { targetPath: "wf.yaml", resolvedArgs: {}, runId: "run-1" },
};

test("real tools service: a step captured right after a Session event declares the current offer", async () => {
	const restored = createAgent("restored", [skillCall]);
	const agents = new Map<string, Agent>([[restored.id, restored]]);
	const ctx = new Context();
	ctx.provide("systemPrompt", { tools: () => () => {} });
	ctx.provide("commands", { register: () => () => {} });
	ctx.provide("subagents", {});
	ctx.provide("skills", { register: () => () => {} });
	ctx.provide("workingDirectory", { get: () => "/" });
	ctx.provide("agents", {
		list: () => [...agents.values()],
		get: (id: string) => agents.get(id),
	});
	await ctx.plugin(ToolsService);
	await ctx.plugin(
		Object.assign(
			(inner: Context) => {
				inner.tools.setRoot(new NativeToolRegistry());
			},
			{ inject: ["tools"] },
		),
	);
	const fiber = ctx.plugin(plugin);
	await fiber.await();

	const declared = (agent: Agent) =>
		ToolStep.capture(ctx.tools, agent).declarations.map((tool) => tool.name);
	const append = (
		agent: ReturnType<typeof createAgent>,
		event: SessionEvent,
	) => {
		agent.session.events.push(event);
		ctx.emit("session/event", agent.session, event);
	};

	assert.deepEqual(declared(restored), ["wf_validate"], "offered at load");

	const live = createAgent("live");
	agents.set(live.id, live);
	await agentEvents(ctx, live).serial("agent/created", { source: "startup" });
	assert.deepEqual(declared(live), []);

	const queueRecord = {
		kind: "queue",
		queue: {
			queueId: "cmd-queued",
			runId: "cmd-queued",
			owner: "live",
			state: "queued",
			rawInput: "wf.yaml",
		},
	};
	append(live, runRecord(queueRecord));
	assert.deepEqual(
		declared(live),
		[],
		"a queue record alone does not offer wf_validate",
	);
	append(
		live,
		runRecord({
			kind: "queue",
			queue: { ...queueRecord.queue, state: "failed", error: "cancelled" },
		}),
	);
	assert.deepEqual(declared(live), []);

	append(live, runRecord({ kind: "def", def: definition }));
	append(
		live,
		runRecord({
			kind: "event",
			event: { type: "init", runId: "run-1", owner: "live", stepCount: 1 },
		}),
	);
	assert.deepEqual(declared(live), ["save_output", "wf_validate"]);
	assert.deepEqual(declared(restored), ["wf_validate"]);

	append(
		live,
		runRecord({
			kind: "event",
			event: { type: "aborted", runId: "run-1", owner: "live" },
		}),
	);
	assert.deepEqual(declared(live), ["wf_validate"]);

	await fiber.dispose();
	assert.deepEqual(declared(restored), []);
	await ctx.fiber.dispose();
});
