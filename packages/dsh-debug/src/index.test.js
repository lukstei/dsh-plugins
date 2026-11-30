import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "@deepseek-ai/cordis";
import { TypertGatewayService } from "@deepseek-ai/dsh-api-gateway";
import { RemoteAccessService } from "@deepseek-ai/dsh-api-remote-access";
import { TypertRegistry } from "@deepseek-ai/dsh-typert-registry";
import { apply } from "../dist/index.js";

const sessionId = "session-abc";
const events = [
	{ seq: 0, type: "user/message", time: 1000, data: { content: "private" } },
	{ seq: 1, type: "turn/start", time: 1001, data: { turn: 1 } },
];
const jsonl = `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;

test("the commands settle without publishing transcript contents", async () => {
	const commands = new Map();
	apply({
		plugin() {},
		commands: {
			register(definition) {
				commands.set(definition.name, definition.handler);
			},
		},
	});
	const invoke = (name) =>
		commands.get(name)({ agent: { session: { id: sessionId } } });
	assert.deepEqual(await invoke("copy-transcript"), {
		kind: "success",
		text: sessionId,
	});
	assert.deepEqual(await invoke("copy-session-id"), {
		kind: "success",
		text: sessionId,
	});
});

test("the transcript remote scopes reads to the caller's authorized session", async (t) => {
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	new TypertRegistry(ctx);
	const access = new RemoteAccessService(ctx);
	let allowed = false;
	let revoke = false;
	let readCount = 0;
	let snapshotEvents = events;
	ctx.provide("sessionQuery", {
		async readSession(id) {
			assert.equal(id, sessionId);
			readCount++;
			if (revoke) allowed = false;
			return { events: snapshotEvents };
		},
	});
	apply({
		plugin(Plugin) {
			new Plugin(ctx);
		},
		commands: { register() {} },
	});
	const gateway = new TypertGatewayService(ctx, {});
	access.registerPolicy("debug-test", {
		bindings: () =>
			allowed
				? [
						{
							role: {
								name: "debug",
								resource: "session",
								actions: ["debugTranscript/read"],
							},
							resource: { kind: "session", id: sessionId },
						},
					]
				: [],
	});
	const call = {
		namespace: "debugTranscript",
		method: "read",
		args: { id: sessionId },
		peer: {
			id: "debug-test-peer",
			ctx,
			principal: { kind: "debug-test" },
			signal: new AbortController().signal,
			interactions: "none",
			dispose: async () => {},
		},
	};
	await assert.rejects(gateway.invoke(call), { code: "remote-access/denied" });
	allowed = true;
	await assert.rejects(
		gateway.invoke({ ...call, args: { id: "other-session" } }),
		{
			code: "remote-access/denied",
		},
	);
	assert.equal(readCount, 0);
	assert.equal(await gateway.invoke(call), jsonl);
	const largeEvent = {
		...events[0],
		data: { content: "x".repeat(2 * 1024 * 1024) },
	};
	snapshotEvents = [largeEvent];
	assert.equal(await gateway.invoke(call), `${JSON.stringify(largeEvent)}\n`);
	snapshotEvents = [];
	assert.equal(await gateway.invoke(call), "");
	revoke = true;
	await assert.rejects(gateway.invoke(call), /Session access denied/);
});
