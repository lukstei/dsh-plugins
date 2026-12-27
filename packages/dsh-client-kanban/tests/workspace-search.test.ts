import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import type { SessionId, SessionSeq } from "@deepseek-ai/dsh-session/types";
import type { SessionQueryEngine } from "@deepseek-ai/dsh-session-query";
import type {
	SessionSearchMatch,
	SessionSearchService,
	SessionSearchSessionHit,
} from "@deepseek-ai/dsh-session-search";
import type { RemoteAccessResourceOf } from "@deepseek-ai/dsh-typert-protocol";
import { expect, test, vi } from "vitest";
import {
	searchEventsRequestSchema,
	searchEventsResultSchema,
	searchRemote,
	searchRequestSchema,
	searchResultSchema,
} from "../src/search.ts";
import { KanbanSearch } from "../src/search-host.ts";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface PrincipalMap {
		"kanban-test": { readonly kind: "kanban-test" };
	}
}

function makeHit(
	id: string,
	snippet: string,
	highlights: readonly { start: number; end: number }[] = [],
	field: SessionSearchMatch["field"] = "prompt",
	seq = 1,
	time = 1000,
): SessionSearchSessionHit {
	return {
		sessionId: id as SessionId,
		createdAt: time,
		match: {
			field,
			seq: seq as SessionSeq,
			time,
			snippet,
			highlights,
		},
	};
}

function makeMatch(
	seq: number,
	field: SessionSearchMatch["field"],
	snippet: string,
	highlights: readonly { start: number; end: number }[] = [],
	time = seq * 100,
): SessionSearchMatch {
	return {
		field,
		seq: seq as SessionSeq,
		time,
		snippet,
		highlights,
	};
}

function setupHost(options: {
	readonly search?: SessionSearchService["search"];
	readonly stream?: SessionSearchService["stream"];
	readonly searchSession?: SessionSearchService["searchSession"];
	readonly maxLimit?: number;
	readonly allows?: (resource: RemoteAccessResourceOf<"session">) => boolean;
	readonly observeSession?: SessionQueryEngine["observeSession"];
}) {
	const ctx = new Context();
	const search = vi.fn<SessionSearchService["search"]>(
		options.search ??
			(async () => ({ items: [], hasMore: false, complete: true })),
	);
	const stream = vi.fn<SessionSearchService["stream"]>(
		options.stream ??
			async function* (query, callOptions) {
				const res = await search(query, callOptions);
				if (res.items.length > 0) {
					yield { type: "matches", items: res.items };
				}
				yield {
					type: "done",
					hasMore: res.hasMore,
					complete: res.complete,
				};
			},
	);
	const searchSession = vi.fn<SessionSearchService["searchSession"]>(
		options.searchSession ??
			(async (query) => ({
				sessionId: query.sessionId,
				items: [],
				hasMore: false,
				complete: true,
			})),
	);
	const allows = vi.fn(options.allows ?? (() => true));
	ctx.provide("sessionSearch", {
		capabilities: () => ({
			enabled: true,
			indexedFields: ["title", "prompt", "response", "thinking", "tool-call"],
			maxLimit: options.maxLimit ?? 100,
		}),
		search,
		stream,
		searchSession,
	});
	ctx.provide("sessionQuery", {
		observeSession: options.observeSession ?? vi.fn(),
	});
	ctx.provide("sessionPersistence", {
		list: async () => [],
		stat: async () => undefined,
	});
	ctx.provide("sessionProjectionCache", { write: async () => {} });
	ctx.provide("sessionProjections", {
		getProjectionsFromCache: () => undefined,
	});
	ctx.provide("sessionData", { open: vi.fn() });
	ctx.provide("sessions", { get: () => undefined });
	ctx.provide("remoteAccess", { allows });
	ctx.provide("typert", { register: vi.fn() });
	return {
		ctx,
		service: new KanbanSearch(ctx),
		search,
		stream,
		searchSession,
		allows,
	};
}

test("restricts cross-session search to authorized board sessions before ranking and limiting", async () => {
	const sessionIds = ["workspace-session", "forbidden-session"] as SessionId[];
	const { service, search } = setupHost({
		allows: (resource) => resource.id === sessionIds[0],
		search: async () => ({
			items: [makeHit(sessionIds[0], "hello needle", [{ start: 6, end: 12 }])],
			hasMore: false,
			complete: true,
		}),
	});
	const result = await service.search(
		searchRequestSchema.parse({ query: "needle", sessionIds }),
		new AbortController().signal,
	);
	expect(search).toHaveBeenCalledWith(
		{
			query: "needle",
			includeSessionIds: [sessionIds[0]],
			fields: ["prompt", "response"],
			limit: 50,
		},
		{ signal: expect.any(AbortSignal) },
	);
	expect(result).toEqual({
		items: [
			{
				sessionId: sessionIds[0],
				snippet: "hello needle",
				highlights: [{ start: 6, end: 12 }],
			},
		],
		hasMore: false,
		complete: true,
	});
});

test("clamps cross-session search limit to provider capabilities().maxLimit (R1)", async () => {
	const sessionIds = ["s1"] as SessionId[];
	const { service, search } = setupHost({
		maxLimit: 20,
		search: async () => ({
			items: [makeHit("s1", "hello", [{ start: 0, end: 5 }])],
			hasMore: true,
			complete: true,
		}),
	});
	const result = await service.search(
		searchRequestSchema.parse({ query: "hello", sessionIds }),
		new AbortController().signal,
	);
	expect(search).toHaveBeenCalledWith(
		expect.objectContaining({ limit: 20 }),
		expect.anything(),
	);
	expect(result.hasMore).toBe(true);
});

test("passes the continuation option to the provider on retry", async () => {
	const { service, stream } = setupHost({});
	const signal = new AbortController().signal;
	await service.search(
		searchRequestSchema.parse({
			query: "hit",
			sessionIds: ["s1"],
			continuation: true,
		}),
		signal,
	);
	expect(stream).toHaveBeenCalledWith(expect.anything(), {
		signal,
		continuation: true,
	});
});

test("rejects contradictory board search responses", () => {
	const incomplete = { complete: false, items: [], hasMore: false };
	const progress = { state: "indexing" };
	expect(
		searchResultSchema.safeParse({ ...incomplete, progress }).success,
	).toBe(true);
	for (const result of [
		{
			...incomplete,
			items: [{ sessionId: "s1", snippet: "hit", highlights: [] }],
		},
		{ ...incomplete, hasMore: true },
		{ ...incomplete, complete: true, progress },
	]) {
		expect(searchResultSchema.safeParse(result).success).toBe(false);
	}
});

test("rejects event matches and cursors when coverage is incomplete", () => {
	const incomplete = { complete: false, items: [] };
	const match = {
		seq: 1,
		type: "user/message",
		time: 100,
		snippet: "hit",
		highlights: [],
	};
	const complete = { complete: true, items: [match], nextCursor: 1 };
	expect(searchEventsResultSchema.safeParse(incomplete).success).toBe(true);
	expect(searchEventsResultSchema.safeParse(complete).success).toBe(true);
	expect(
		searchEventsResultSchema.safeParse({ ...incomplete, items: [match] })
			.success,
	).toBe(false);
	expect(
		searchEventsResultSchema.safeParse({ ...incomplete, nextCursor: 1 })
			.success,
	).toBe(false);
});

test("searchEvents withholds matches and pagination for an incomplete session", async () => {
	const sessionId = "s1" as SessionId;
	const { service } = setupHost({
		searchSession: async (query) => ({
			sessionId: query.sessionId,
			items: [makeMatch(3, "prompt", "hit", [{ start: 0, end: 3 }])],
			hasMore: true,
			complete: false,
		}),
	});
	const result = await service.searchEvents(
		searchEventsRequestSchema.parse({ query: "hit", sessionId }),
		new AbortController().signal,
	);
	expect(result).toEqual({
		items: [],
		complete: false,
	});
});

test("reports indexing without returning partial hits or store-wide counts", async () => {
	const sessionIds = ["s1"] as SessionId[];
	const { service } = setupHost({
		stream: async function* () {
			yield {
				type: "matches",
				items: [makeHit("s1", "partial", [{ start: 0, end: 7 }])],
			};
			yield {
				type: "done",
				hasMore: true,
				complete: false,
				progress: { state: "indexing", counts: { indexed: 4, total: 12 } },
			};
		},
	});
	const result = await service.search(
		searchRequestSchema.parse({ query: "partial", sessionIds }),
		new AbortController().signal,
	);
	expect(result).toEqual({
		items: [],
		hasMore: false,
		complete: false,
		progress: { state: "indexing" },
	});
});

test("rejects a search stream that ends before its done frame", async () => {
	const { service } = setupHost({
		stream: async function* () {
			yield { type: "matches", items: [makeHit("s1", "hit")] };
		},
	});
	await expect(
		service.search(
			searchRequestSchema.parse({ query: "hit", sessionIds: ["s1"] }),
			new AbortController().signal,
		),
	).rejects.toThrow(
		"session search stream ended without a terminal done frame",
	);
});

test("re-checks authorization after search returns and short-circuits empty allowlists", async () => {
	const sessionIds = ["allowed", "revoked"] as SessionId[];
	let after = false;
	const { service, search } = setupHost({
		allows: (resource) => !after || resource.id === sessionIds[0],
		search: async () => {
			after = true;
			return {
				items: [makeHit("allowed", "ok"), makeHit("revoked", "secret")],
				hasMore: true,
				complete: true,
			};
		},
	});
	const result = await service.search(
		searchRequestSchema.parse({ query: "ok", sessionIds }),
		new AbortController().signal,
	);
	expect(result).toEqual({
		items: [{ sessionId: "allowed", snippet: "ok", highlights: [] }],
		hasMore: true,
		complete: true,
	});

	search.mockClear();
	const empty = await service.search(
		searchRequestSchema.parse({ query: "ok", sessionIds: [] }),
		new AbortController().signal,
	);
	expect(empty).toEqual({ items: [], hasMore: false, complete: true });
	expect(search).not.toHaveBeenCalled();
});

test("maps role filter to sessionSearch semantic fields", async () => {
	const sessionIds = ["s1"] as SessionId[];
	const { service, search } = setupHost({});
	const signal = new AbortController().signal;

	await service.search(
		searchRequestSchema.parse({ query: "q", sessionIds, role: "user" }),
		signal,
	);
	await service.search(
		searchRequestSchema.parse({ query: "q", sessionIds, role: "assistant" }),
		signal,
	);
	expect(search.mock.calls.map(([req]) => req.fields)).toEqual([
		["prompt"],
		["response"],
	]);
});

test("propagates AbortSignal and rejects when already aborted", async () => {
	const controller = new AbortController();
	const sessionIds = ["s1"] as SessionId[];
	const { service, search } = setupHost({
		search: async (_query, options) => {
			options?.signal?.throwIfAborted();
			return { items: [], hasMore: false, complete: true };
		},
	});
	controller.abort(new Error("cancelled"));
	await expect(
		service.search(
			searchRequestSchema.parse({ query: "q", sessionIds }),
			controller.signal,
		),
	).rejects.toThrow("cancelled");
	expect(search).not.toHaveBeenCalled();
});

test("searchEvents sorts relevance-ranked provider matches newest-first and paginates with seq cursor (R1a)", async () => {
	const sessionId = "s1" as SessionId;
	const { service, searchSession } = setupHost({
		maxLimit: 80,
		searchSession: async (query) => {
			// Return intentionally out-of-order seqs (as relevance scoring does)
			const all = [
				makeMatch(12, "prompt", "hit 12", [{ start: 0, end: 3 }]),
				makeMatch(2, "response", "hit 2"),
				makeMatch(30, "response", "hit 30"),
				makeMatch(18, "prompt", "hit 18"),
				makeMatch(7, "prompt", "hit 7"),
				makeMatch(25, "response", "hit 25"),
				makeMatch(1, "prompt", "hit 1"),
			];
			const maxSeq = query.seq?.to;
			const filtered =
				maxSeq === undefined ? all : all.filter((m) => (m.seq ?? 0) <= maxSeq);
			return {
				sessionId,
				items: filtered,
				hasMore: false,
				complete: true,
			};
		},
	});

	const first = await service.searchEvents(
		searchEventsRequestSchema.parse({ query: "hit", sessionId }),
		new AbortController().signal,
	);
	assert(first.complete);
	expect(searchSession).toHaveBeenCalledWith(
		{
			sessionId,
			query: "hit",
			fields: ["prompt", "response"],
			limit: 80,
		},
		{ signal: expect.any(AbortSignal) },
	);
	expect(first.items.map((i) => i.seq)).toEqual([30, 25, 18, 12, 7]);
	expect(first.items.map((i) => i.type)).toEqual([
		"assistant/message",
		"assistant/message",
		"user/message",
		"user/message",
		"user/message",
	]);
	expect(first.nextCursor).toBe(7);

	const second = await service.searchEvents(
		searchEventsRequestSchema.parse({
			query: "hit",
			sessionId,
			cursor: first.nextCursor,
		}),
		new AbortController().signal,
	);
	assert(second.complete);
	expect(searchSession).toHaveBeenLastCalledWith(
		{
			sessionId,
			query: "hit",
			fields: ["prompt", "response"],
			seq: { to: 6 },
			limit: 80,
		},
		{ signal: expect.any(AbortSignal) },
	);
	expect(second.items.map((i) => i.seq)).toEqual([2, 1]);
	expect(second.nextCursor).toBeUndefined();

	// cursor === 0 short-circuits without calling provider
	searchSession.mockClear();
	const zero = await service.searchEvents(
		searchEventsRequestSchema.parse({ query: "hit", sessionId, cursor: 0 }),
		new AbortController().signal,
	);
	expect(zero).toEqual({ items: [], complete: true });
	expect(searchSession).not.toHaveBeenCalled();
});

test("searchEvents filters by role and rejects unauthorized sessions", async () => {
	const sessionId = "s1" as SessionId;
	const { service, searchSession } = setupHost({
		allows: () => false,
	});
	const denied = await service.searchEvents(
		searchEventsRequestSchema.parse({ query: "hit", sessionId, role: "user" }),
		new AbortController().signal,
	);
	expect(denied).toEqual({ items: [], complete: true });
	expect(searchSession).not.toHaveBeenCalled();

	const allowed = setupHost({
		searchSession: async (query) => ({
			sessionId: query.sessionId,
			items: [makeMatch(3, "prompt", "user hit")],
			hasMore: false,
			complete: true,
		}),
	});
	const res = await allowed.service.searchEvents(
		searchEventsRequestSchema.parse({ query: "hit", sessionId, role: "user" }),
		new AbortController().signal,
	);
	expect(allowed.searchSession).toHaveBeenCalledWith(
		expect.objectContaining({ fields: ["prompt"] }),
		expect.anything(),
	);
	expect(res.items).toHaveLength(1);
});

test("registers remote contract descriptors on typert", () => {
	const host = new Context();
	const register = vi.fn();
	host.provide("typert", { register });
	host.provide("remoteAccess", { allows: () => true });
	host.provide("sessionSearch", {
		capabilities: () => ({
			enabled: true,
			indexedFields: ["prompt", "response"],
			maxLimit: 100,
		}),
		search: vi.fn(),
		stream: vi.fn(),
		searchSession: vi.fn(),
	});
	host.provide("sessionQuery", { observeSession: vi.fn() });
	host.provide("sessionPersistence", {
		list: async () => [],
		stat: async () => undefined,
	});
	host.provide("sessionProjectionCache", { write: async () => {} });
	host.provide("sessionProjections", {
		getProjectionsFromCache: () => undefined,
	});
	host.provide("sessionData", { open: vi.fn() });
	host.provide("sessions", { get: () => undefined });

	new KanbanSearch(host);

	assert.equal(searchRemote.package, "dsh-client-kanban");
	expect(register).toHaveBeenCalledWith(
		expect.objectContaining({
			package: "dsh-client-kanban",
			face: "host",
			invocations: searchRemote.descriptors,
		}),
	);
});
