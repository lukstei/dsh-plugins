import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { TypertGatewayService } from "@deepseek-ai/dsh-api-gateway";
import * as clientGateway from "@deepseek-ai/dsh-api-gateway/client";
import { RemoteAccessService } from "@deepseek-ai/dsh-api-remote-access";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	SessionQueryEngine,
	SessionSearchCursor,
	SessionSearchHit,
} from "@deepseek-ai/dsh-session-query";
import type {
	PeerScope,
	RemoteAccessResourceOf,
} from "@deepseek-ai/dsh-typert-protocol";
import { TypertRegistry } from "@deepseek-ai/dsh-typert-registry";
import { expect, test, vi } from "vitest";
import {
	searchEventsRequestSchema,
	searchRemote,
	searchRequestSchema,
} from "../src/search.ts";
import { KanbanSearch } from "../src/search-host.ts";

type Observation = Awaited<ReturnType<SessionQueryEngine["observeSession"]>>;

const prompt = (seq: number, text: string, kind = "user") => ({
	type: "user/message",
	seq,
	time: seq * 100,
	surfaceOp: "append",
	data: { source: { kind }, content: [{ type: "text", text }] },
});

const reply = (seq: number, ...content: object[]) => ({
	type: "assistant/message",
	seq,
	time: seq * 100,
	surfaceOp: "append",
	data: { message: { content } },
});

/** Provide cold session logs, keyed by ID, the way DSH reads and lists them. */
function provideLogs(
	ctx: Context,
	logs: Record<string, readonly object[]> = {},
) {
	const revisions = new Map(Object.keys(logs).map((id) => [id, "r1"]));
	const observeSession = vi.fn(
		async (id: SessionId) =>
			// edge case: the search reads only events and revision from the lease
			({
				events: logs[id],
				revision: revisions.get(id),
				[Symbol.dispose]: () => {},
			}) as unknown as Observation,
	);
	const snapshot = (id: string) => ({
		header: { id },
		revision: revisions.get(id),
	});
	ctx.provide("sessionPersistence", {
		list: async () => [...revisions.keys()].map(snapshot),
		stat: async (id: string) => snapshot(id),
	});
	ctx.provide("sessions", { get: () => undefined });
	return { observeSession, revisions };
}

// edge case: only the header ID of a candidate hit is read
const candidates = (...ids: string[]) =>
	ids.map((id) => ({ header: { id } }) as unknown as SessionSearchHit);

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface PrincipalMap {
		"kanban-test": { readonly kind: "kanban-test" };
	}
}

test("restricts the query to authorized board sessions before ranking and limiting", async () => {
	// edge case: fixture IDs use DSH's branded string type
	const sessionIds = ["workspace-session", "forbidden-session"] as SessionId[];
	const ctx = new Context();
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockResolvedValue({ items: [] });
	const allows = vi.fn(
		(resource: RemoteAccessResourceOf<"session">) =>
			resource.id === sessionIds[0],
	);
	ctx.provide("sessionQuery", { searchSessions });
	ctx.provide("remoteAccess", { allows });
	ctx.provide("typert", { register: vi.fn() });
	provideLogs(ctx);
	const search = new KanbanSearch(ctx);
	expect(
		await search.search(
			{ query: "phrase", sessionIds },
			new AbortController().signal,
		),
	).toEqual({ items: [], hasMore: false });
	expect(searchSessions.mock.calls.at(-1)?.[0]).toMatchInlineSnapshot(`
		{
		  "eventFilters": [
		    {
		      "kind": "type",
		      "values": [
		        "user/message",
		        "assistant/message",
		      ],
		    },
		    {
		      "kind": "surface",
		      "values": [
		        "current",
		        "shadowed",
		      ],
		    },
		  ],
		  "limit": 100,
		  "query": "phrase",
		  "sessionFilters": [
		    {
		      "kind": "id",
		      "values": [
		        "workspace-session",
		      ],
		    },
		  ],
		}
	`);
});

test("an empty or wholly unauthorized scope never becomes a global query", async () => {
	const ctx = new Context();
	const searchSessions = vi.fn();
	ctx.provide("sessionQuery", { searchSessions });
	ctx.provide("remoteAccess", { allows: () => false });
	ctx.provide("typert", { register: vi.fn() });
	provideLogs(ctx);
	const search = new KanbanSearch(ctx);
	for (const sessionIds of [[], ["forbidden"]]) {
		expect(
			await search.search(
				searchRequestSchema.parse({ query: "phrase", sessionIds }),
				new AbortController().signal,
			),
		).toEqual({ items: [], hasMore: false });
	}
	expect(searchSessions).not.toHaveBeenCalled();
});

test("the real Gateway validates the contract and enforces caller access before ranking", async () => {
	const ctx = new Context();
	new TypertRegistry(ctx);
	const access = new RemoteAccessService(ctx);
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockResolvedValue({ items: [] });
	ctx.provide("sessionQuery", { searchSessions });
	provideLogs(ctx);
	new KanbanSearch(ctx);
	const gateway = new TypertGatewayService(ctx, {});
	const peer: PeerScope = {
		// edge case: fixture peer IDs use DSH's branded string type
		id: "kanban-test-peer" as PeerScope["id"],
		ctx,
		principal: { kind: "kanban-test" },
		signal: new AbortController().signal,
		interactions: "none",
		dispose: async () => {
			await ctx.fiber.dispose();
		},
	};
	const call = {
		namespace: "kanban",
		method: "search",
		args: { request: { query: "phrase", sessionIds: ["allowed", "denied"] } },
		peer,
	};
	await expect(gateway.invoke(call)).rejects.toMatchObject({
		code: "remote-access/denied",
	});
	expect(searchSessions).not.toHaveBeenCalled();
	access.registerPolicy("kanban-test", {
		bindings: () => [
			{
				role: {
					name: "search",
					resource: "global",
					actions: ["kanban/search"],
				},
				resource: { kind: "global" },
			},
			{
				role: {
					name: "search",
					resource: "session",
					actions: ["kanban/search"],
				},
				// edge case: fixture IDs use DSH's branded string type
				resource: { kind: "session", id: "allowed" as SessionId },
			},
		],
	});
	expect(await gateway.invoke(call)).toEqual({ items: [], hasMore: false });
	expect(searchSessions.mock.calls.at(-1)?.[0].sessionFilters).toEqual([
		{ kind: "id", values: ["allowed"] },
	]);
	await expect(
		gateway.invoke({
			...call,
			args: { request: { query: " ", sessionIds: [] } },
		}),
	).rejects.toMatchObject({ code: "gateway/input-invalid" });
	await expect(
		gateway.invoke({
			...call,
			args: { request: { ...call.args.request, extra: true } },
		}),
	).rejects.toMatchObject({ code: "gateway/input-invalid" });
	await ctx.fiber.dispose();
});

test("the real Client Remote mounts the contract and sends the scoped wire request", async () => {
	const ctx = new Context();
	new TypertRegistry(ctx);
	const value = { items: [], hasMore: false };
	const call = vi.fn().mockResolvedValue({ ok: true, value });
	ctx.provide("connection", {
		interactions: "none",
		rpc: { call, open: () => {} },
	});
	clientGateway.apply(ctx);
	await ctx.remote.$mount(searchRemote);
	const request = { query: "phrase", sessionIds: ["board-session"] };
	expect(
		await ctx.remote.kanban.search(request, new AbortController().signal),
	).toEqual({ ok: true, value });
	expect(call).toHaveBeenCalledWith(
		"/api",
		"kanban/search",
		{ args: { request } },
		expect.any(AbortSignal),
	);
	await ctx.fiber.dispose();
});

function host(
	logs: Record<string, readonly object[]>,
	searchSessions: SessionQueryEngine["searchSessions"],
	allows: () => boolean = () => true,
) {
	const ctx = new Context();
	const provided = provideLogs(ctx, logs);
	ctx.provide("sessionQuery", {
		searchSessions,
		observeSession: provided.observeSession,
	});
	ctx.provide("remoteAccess", { allows });
	ctx.provide("typert", { register: vi.fn() });
	return { ctx, search: new KanbanSearch(ctx), ...provided };
}

const parse = (sessionIds: string[], role?: "user" | "assistant") =>
	searchRequestSchema.parse({
		query: "pool teardown",
		sessionIds,
		...(role === undefined ? {} : { role }),
	});

test("keeps only typed prompts and reply text, paging past false candidates", async () => {
	const logs = {
		injected: [
			prompt(1, "AGENTS.md: pool teardown", "agent-instructions"),
			reply(2, { type: "tool-call", arguments: "pool teardown" }),
			reply(3, { type: "reasoning", text: "pool teardown" }),
			{ ...prompt(4, "pool teardown"), surfaceOp: { op: "replace" } },
		],
		typed: [prompt(1, "please fix the pool teardown")],
		answered: [reply(1, { type: "text", text: "Pool teardown is fixed." })],
	};
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockImplementation(async (request) => {
			if (request.sessionFilters === undefined) return { items: [] };
			const [filter] = request.sessionFilters;
			assert(filter.kind === "id");
			return filter.values.includes("injected" as SessionId)
				? {
						items: candidates("injected", "typed"),
						// edge case: fixture continuation values use DSH's branded cursor type
						nextCursor: "more" as SessionSearchCursor,
					}
				: { items: candidates("answered") };
		});
	const { ctx, search } = host(logs, searchSessions);
	expect(
		await search.search(
			parse(["injected", "typed", "answered"]),
			new AbortController().signal,
		),
	).toEqual({
		items: [
			{ sessionId: "typed", snippet: "please fix the pool teardown" },
			{ sessionId: "answered", snippet: "Pool teardown is fixed." },
		],
		hasMore: false,
	});
	await ctx.fiber.dispose();
});

test("reads an unchanged log once and a changed one again", async () => {
	const { ctx, search, observeSession, revisions } = host(
		{ one: [prompt(1, "pool teardown")] },
		async () => ({ items: candidates("one") }),
	);
	const run = () => search.search(parse(["one"]), new AbortController().signal);
	await run();
	await run();
	expect(observeSession).toHaveBeenCalledTimes(1);
	revisions.set("one", "r2");
	await run();
	expect(observeSession).toHaveBeenCalledTimes(2);
	await ctx.fiber.dispose();
});

test("keeps only messages of the selected role and narrows the index candidates", async () => {
	const logs = {
		both: [
			prompt(1, "please fix the pool teardown"),
			reply(2, { type: "text", text: "pool teardown is fixed" }),
		],
	};
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockResolvedValue({ items: candidates("both") });
	const { ctx, search } = host(logs, searchSessions);
	const run = (role?: "user" | "assistant") =>
		search.search(parse(["both"], role), new AbortController().signal);
	expect((await run("user")).items).toEqual([
		{ sessionId: "both", snippet: "please fix the pool teardown" },
	]);
	expect(searchSessions.mock.calls.at(-1)?.[0].eventFilters).toEqual([
		{ kind: "type", values: ["user/message"] },
		{ kind: "surface", values: ["current", "shadowed"] },
	]);
	expect((await run("assistant")).items).toEqual([
		{ sessionId: "both", snippet: "pool teardown is fixed" },
	]);
	expect(searchSessions.mock.calls.at(-1)?.[0].eventFilters).toEqual([
		{ kind: "type", values: ["assistant/message"] },
		{ kind: "surface", values: ["current", "shadowed"] },
	]);
	await ctx.fiber.dispose();
});

test("a cancelled search leaves the first index build running", async () => {
	const build =
		Promise.withResolvers<
			Awaited<ReturnType<SessionQueryEngine["searchSessions"]>>
		>();
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockReturnValueOnce(build.promise)
		.mockResolvedValue({ items: [] });
	const { ctx, search } = host({}, searchSessions);
	const controller = new AbortController();
	const cancelled = search.search(parse(["one"]), controller.signal);
	controller.abort();
	await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
	const next = search.search(parse(["one"]), new AbortController().signal);
	build.resolve({ items: [] });
	await next;
	expect(searchSessions.mock.calls.map(([, exec]) => exec?.signal)).toEqual([
		undefined,
		expect.any(AbortSignal),
	]);
	await ctx.fiber.dispose();
});

test("a failed index build is retried by the next search", async () => {
	const searchSessions = vi
		.fn<SessionQueryEngine["searchSessions"]>()
		.mockRejectedValueOnce(new Error("index failed"))
		.mockResolvedValue({ items: [] });
	const { ctx, search } = host({}, searchSessions);
	const run = () => search.search(parse(["one"]), new AbortController().signal);
	await expect(run()).rejects.toThrow("index failed");
	expect(await run()).toEqual({ items: [], hasMore: false });
	await ctx.fiber.dispose();
});

test("searchEvents lists matches newest first, five at a time, and hides revoked sessions", async () => {
	const sessionId = "one" as SessionId;
	const allows = vi.fn(() => true);
	const { ctx, search } = host(
		{
			one: [1, 2, 3, 4, 5, 6].map((seq) => prompt(seq, `pool teardown ${seq}`)),
		},
		async () => ({ items: [] }),
		allows,
	);
	const run = (cursor?: number) =>
		search.searchEvents(
			searchEventsRequestSchema.parse({
				query: "pool teardown",
				sessionId,
				...(cursor === undefined ? {} : { cursor }),
			}),
			new AbortController().signal,
		);
	const first = await run();
	expect([first.items.map((item) => item.seq), first.nextCursor]).toEqual([
		[6, 5, 4, 3, 2],
		2,
	]);
	expect(await run(first.nextCursor)).toEqual({
		items: [
			{ seq: 1, type: "user/message", time: 100, snippet: "pool teardown 1" },
		],
	});
	allows.mockReturnValue(false);
	expect(await run()).toEqual({ items: [] });
	await ctx.fiber.dispose();
});

test("an excerpt covers a matched phrase longer than the usual excerpt", async () => {
	const phrase = "word ".repeat(80).trim();
	const { ctx, search } = host(
		{ one: [prompt(1, `${phrase} and the rest`)] },
		async () => ({ items: [] }),
		() => true,
	);
	const { items } = await search.searchEvents(
		searchEventsRequestSchema.parse({ query: phrase, sessionId: "one" }),
		new AbortController().signal,
	);
	expect(items.map((item) => item.snippet)).toEqual([`${phrase}…`]);
	await ctx.fiber.dispose();
});

test("searchEvents lists only the selected role's matches", async () => {
	const { ctx, search } = host(
		{
			one: [
				prompt(1, "pool teardown 1"),
				reply(2, { type: "text", text: "pool teardown 2" }),
			],
		},
		async () => ({ items: [] }),
	);
	const run = (role: "user" | "assistant") =>
		search.searchEvents(
			searchEventsRequestSchema.parse({
				query: "pool teardown",
				sessionId: "one",
				role,
			}),
			new AbortController().signal,
		);
	expect(await run("assistant")).toEqual({
		items: [
			{
				seq: 2,
				type: "assistant/message",
				time: 200,
				snippet: "pool teardown 2",
			},
		],
	});
	expect((await run("user")).items.map((item) => item.seq)).toEqual([1]);
	await ctx.fiber.dispose();
});

test("Gateway validates kanban/searchEvents and Client Remote sends the request", async () => {
	const ctx = new Context();
	new TypertRegistry(ctx);
	const access = new RemoteAccessService(ctx);
	const { observeSession } = provideLogs(ctx, { allowed: [] });
	ctx.provide("sessionQuery", { observeSession });
	new KanbanSearch(ctx);
	const gateway = new TypertGatewayService(ctx, {});
	const peer: PeerScope = {
		id: "kanban-events-peer" as PeerScope["id"],
		ctx,
		principal: { kind: "kanban-test" },
		signal: new AbortController().signal,
		interactions: "none",
		dispose: async () => {
			await ctx.fiber.dispose();
		},
	};
	const call = {
		namespace: "kanban",
		method: "searchEvents",
		args: { request: { query: "phrase", sessionId: "allowed" } },
		peer,
	};
	await expect(gateway.invoke(call)).rejects.toMatchObject({
		code: "remote-access/denied",
	});
	access.registerPolicy("kanban-test", {
		bindings: () => [
			{
				role: {
					name: "search",
					resource: "global",
					actions: ["kanban/searchEvents"],
				},
				resource: { kind: "global" },
			},
			{
				role: {
					name: "search",
					resource: "session",
					actions: ["kanban/searchEvents"],
				},
				resource: { kind: "session", id: "allowed" as SessionId },
			},
		],
	});
	expect(await gateway.invoke(call)).toEqual({ items: [] });
	await expect(
		gateway.invoke({
			...call,
			args: { request: { query: "phrase", sessionId: "allowed", extra: true } },
		}),
	).rejects.toMatchObject({ code: "gateway/input-invalid" });

	const clientCtx = new Context();
	new TypertRegistry(clientCtx);
	const rpcCall = vi
		.fn()
		.mockResolvedValue({ ok: true, value: { items: [], nextCursor: 1 } });
	clientCtx.provide("connection", {
		interactions: "none",
		rpc: { call: rpcCall, open: () => {} },
	});
	clientGateway.apply(clientCtx);
	await clientCtx.remote.$mount(searchRemote);
	const request = { query: "phrase", sessionId: "allowed", cursor: 2 };
	expect(
		await clientCtx.remote.kanban.searchEvents(
			request,
			new AbortController().signal,
		),
	).toEqual({ ok: true, value: { items: [], nextCursor: 1 } });
	expect(rpcCall).toHaveBeenCalledWith(
		"/api",
		"kanban/searchEvents",
		{ args: { request } },
		expect.any(AbortSignal),
	);
	await clientCtx.fiber.dispose();
	await ctx.fiber.dispose();
});
