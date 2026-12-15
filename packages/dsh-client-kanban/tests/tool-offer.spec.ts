import { Context } from "@deepseek-ai/cordis";
import { type Agent, agentEvents } from "@deepseek-ai/dsh-agent";
import { MemorySessionDataService } from "@deepseek-ai/dsh-agent-loop-testkit";
import { CommandId } from "@deepseek-ai/dsh-commands";
import {
	buildSessionHeader,
	checkSessionLog,
	type Session,
} from "@deepseek-ai/dsh-session";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { ArraySessionData } from "@deepseek-ai/dsh-session-data";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SessionStore from "@deepseek-ai/dsh-session-store";
import ToolsService from "@deepseek-ai/dsh-tools";
import { NativeToolRegistry, ToolStep } from "@deepseek-ai/dsh-tools/pipeline";
import { expect, test } from "vitest";
import * as plugin from "../src/index.ts";

function createAgent(
	store: SessionStore,
	sessionData: Context["sessionData"],
	id: string,
) {
	const sessionId = SessionId(id);
	const session = store.prepare(
		new ArraySessionData(
			checkSessionLog(
				sessionId,
				buildSessionHeader(sessionId),
				undefined,
				undefined,
				"snapshot",
			),
			sessionData,
		),
		{ mode: "create" },
	);
	store.enter(session);
	store.announce(session);
	// type-safe: the plugin and the real tools service only read the Agent's identity and Session.
	return { id: sessionId, session } as unknown as Agent;
}

function appendKanban(session: Session, payload: object) {
	session.append("command/run", {
		commandId: CommandId(`cmd-${session.seq}`),
		name: "kanban",
		args: JSON.stringify(payload),
		source: { kind: "user" },
	});
}

test("real services: the link tool is declared only while the session is on the board", async () => {
	const ctx = new Context();
	await ctx.plugin(MemorySessionDataService);
	const agents = new Map<string, Agent>();
	ctx.provide("systemPrompt", { tools: () => () => {} });
	ctx.provide("commands", { register: () => () => {} });
	ctx.provide("agents", {
		list: () => [...agents.values()],
		get: (id: string) => agents.get(id),
	});
	const store = new SessionStore(ctx);
	await ctx.plugin(SessionProjectionRegistry);
	await ctx.plugin(ToolsService);
	await ctx.plugin(
		Object.assign(
			(inner: Context) => {
				inner.tools.setRoot(new NativeToolRegistry());
			},
			{ inject: ["tools"] },
		),
	);
	const restored = createAgent(store, ctx.sessionData, "restored");
	appendKanban(restored.session, { action: "init", createdAt: 1 });
	agents.set(restored.id, restored);
	const fiber = ctx.plugin(plugin, {});
	await fiber.await();

	const declared = (agent: Agent) =>
		ToolStep.capture(ctx.tools, agent).declarations.map((tool) => tool.name);
	expect(declared(restored)).toEqual(["kanban_add_link"]);

	const live = createAgent(store, ctx.sessionData, "live");
	agents.set(live.id, live);
	await agentEvents(ctx, live).serial("agent/created", { source: "startup" });
	expect(declared(live)).toEqual([]);

	appendKanban(live.session, { action: "init", createdAt: 2 });
	expect(declared(live)).toEqual(["kanban_add_link"]);

	appendKanban(live.session, { action: "delete", deletedAt: 3 });
	expect(declared(live)).toEqual([]);
	expect(declared(restored)).toEqual(["kanban_add_link"]);

	await fiber.dispose();
	expect(declared(restored)).toEqual([]);
	await ctx.fiber.dispose();
});
