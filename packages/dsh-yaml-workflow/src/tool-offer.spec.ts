import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { type Agent, agentEvents } from "@deepseek-ai/dsh-agent";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import ToolsService from "@deepseek-ai/dsh-tools";
import { NativeToolRegistry, ToolStep } from "@deepseek-ai/dsh-tools/pipeline";
import { test } from "vitest";
import * as plugin from "./index.ts";
import { foldWorkflowEvent, initialWorkflowRunSummary } from "./transitions.ts";
import { WORKFLOW_EVENT_NAME, type WorkflowRunSummary } from "./types.ts";

function createAgent(id: string, events: SessionEvent[] = []) {
	const session = { id, events };
	// type-safe: the plugin and the real tools service only read the Agent's identity and Session.
	return { id, session } as unknown as Agent & {
		session: Session & { events: SessionEvent[] };
	};
}

// type-safe: the projection fold reads only `type` and `data` of these events.
const skillCall = {
	type: "tool/call",
	data: { name: "skill", arguments: JSON.stringify({ name: "yaml-workflow" }) },
} as unknown as SessionEvent;

const workflowEvent = (payload: object) =>
	// type-safe: the projection fold reads only `type` and `data` of these events.
	({
		type: "command/run",
		data: { name: WORKFLOW_EVENT_NAME, args: JSON.stringify(payload) },
	}) as unknown as SessionEvent;

const init = workflowEvent({
	action: "init",
	sessionId: "live",
	runId: "run-1",
	invocation: { targetPath: "wf.yaml", resolvedArgs: {}, runId: "run-1" },
	workflow: { name: "Flow", steps: [{ kind: "prompt", prompt: "Step 1" }] },
});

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
	ctx.provide("sessionProjections", {
		register: async () => ({
			stateOf: (session: Session & { events: SessionEvent[] }) =>
				session.events.reduce(
					(state: WorkflowRunSummary, event) => foldWorkflowEvent(state, event),
					initialWorkflowRunSummary(),
				),
			dispose: async () => {},
		}),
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

	append(live, init);
	assert.deepEqual(declared(live), ["save_output", "wf_validate"]);
	assert.deepEqual(declared(restored), ["wf_validate"]);

	append(
		live,
		workflowEvent({ action: "state", runId: "run-1", status: "aborted" }),
	);
	assert.deepEqual(declared(live), ["wf_validate"]);

	await fiber.dispose();
	assert.deepEqual(declared(restored), []);
	await ctx.fiber.dispose();
});
