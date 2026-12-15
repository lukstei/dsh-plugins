import { Context } from "@deepseek-ai/cordis";
import { SessionId } from "@deepseek-ai/dsh-session";
import { Session } from "@deepseek-ai/dsh-session-store";
import { afterEach, expect, test, vi } from "vitest";
import { KanbanSearch } from "../src/search-host.ts";

afterEach(() => {
	vi.restoreAllMocks();
});

test("saves missing statuses from durable events and returns once they are readable", async () => {
	const ids = ["cold", "saved", "live", "denied", "old-format", "broken"].map(
		(id) => SessionId(id),
	);
	const [cold, saved, live, denied, oldFormat, broken] = ids;
	const stored = new Map<string, unknown>([[saved, null]]);
	const write = vi.fn(async (session: { id: string }) => {
		// edge case: simulates delayed visibility after projection cache write
		setTimeout(() => stored.set(session.id, null), 30);
	});
	vi.spyOn(Session, "fromData").mockImplementation(
		(data) => ({ id: (data as unknown as { id: string }).id }) as Session,
	);
	const observeSession = vi.fn(async (id: string) => {
		if (id === broken) throw new Error("unreadable log");
		return {
			header: { id },
			inheritedEventCount: 0,
			persistedEventCount: 1,
			events: ["durable", "synthetic"],
			[Symbol.dispose]: () => {},
		};
	});
	const ctx = new Context();
	ctx.provide("typert", { register: vi.fn() });
	ctx.provide("remoteAccess", {
		allows: (resource: { id: string }) => resource.id !== denied,
	});
	ctx.provide("sessions", {
		get: (id: string) => (id === live ? {} : undefined),
	});
	ctx.provide("sessionPersistence", {
		stat: async (id: string) => ({
			header: { id },
			...(id === oldFormat ? { formatStatus: "migration-required" } : {}),
		}),
	});
	ctx.provide("sessionQuery", { observeSession });
	ctx.provide("sessionProjections", {
		getProjectionsFromCache: (header: { id: string }) =>
			stored.has(header.id)
				? { values: { kanban: stored.get(header.id) } }
				: undefined,
	});
	ctx.provide("sessionData", {
		open: async (id: string) => ({ id, flush: vi.fn(), close: vi.fn() }),
	});
	ctx.provide("sessionProjectionCache", {
		write,
	});
	const search = new KanbanSearch(ctx);

	const result = await search.fillStatus(
		{ sessionIds: ids },
		new AbortController().signal,
	);

	expect(result).toEqual({ failed: [broken] });
	expect(observeSession.mock.calls.map(([id]) => id)).toEqual([cold, broken]);
	expect(write.mock.calls).toEqual([[{ id: cold }]]);
	expect(stored.has(cold)).toBe(true);
});

test("checks checkpoint visibility against observation.header when it differs from stat", async () => {
	const id = SessionId("changed-header");
	let savedTag: string | undefined;
	const ctx = new Context();
	ctx.provide("typert", { register: vi.fn() });
	ctx.provide("remoteAccess", { allows: () => true });
	ctx.provide("sessions", { get: () => undefined });
	ctx.provide("sessionPersistence", {
		stat: async () => ({ header: { id, tag: "stat" } }),
	});
	ctx.provide("sessionQuery", {
		observeSession: async () => ({
			header: { id, tag: "observation" },
			inheritedEventCount: 0,
			persistedEventCount: 1,
			events: ["durable"],
			[Symbol.dispose]: () => {},
		}),
	});
	vi.spyOn(Session, "fromData").mockImplementation(
		(data) => ({ id: (data as unknown as { id: string }).id }) as Session,
	);
	ctx.provide("sessionProjections", {
		getProjectionsFromCache: (header: { id: string; tag?: string }) =>
			header.tag === savedTag ? { values: { kanban: null } } : undefined,
	});
	ctx.provide("sessionData", {
		open: async (id: string) => ({ id, flush: vi.fn(), close: vi.fn() }),
	});
	ctx.provide("sessionProjectionCache", {
		write: async () => {
			setTimeout(() => {
				savedTag = "observation";
			}, 20);
		},
	});
	const search = new KanbanSearch(ctx);

	const result = await search.fillStatus(
		{ sessionIds: [id] },
		new AbortController().signal,
	);

	expect(result).toEqual({ failed: [] });
});

test("runs cold saves concurrently and bounds failed write waits under 2s total", async () => {
	const ids = ["w1", "w2", "w3"].map((id) => SessionId(id));
	const ctx = new Context();
	ctx.provide("typert", { register: vi.fn() });
	ctx.provide("remoteAccess", { allows: () => true });
	ctx.provide("sessions", { get: () => undefined });
	ctx.provide("sessionPersistence", {
		stat: async (id: string) => ({ header: { id } }),
	});
	ctx.provide("sessionQuery", {
		observeSession: async (id: string) => ({
			header: { id },
			inheritedEventCount: 0,
			persistedEventCount: 1,
			events: ["durable"],
			[Symbol.dispose]: () => {},
		}),
	});
	vi.spyOn(Session, "fromData").mockImplementation(
		(data) => ({ id: (data as unknown as { id: string }).id }) as Session,
	);
	ctx.provide("sessionProjections", {
		getProjectionsFromCache: () => undefined,
	});
	ctx.provide("sessionData", {
		open: async (id: string) => ({ id, flush: vi.fn(), close: vi.fn() }),
	});
	ctx.provide("sessionProjectionCache", {
		write: async () => {},
	});
	const search = new KanbanSearch(ctx);
	const startedAt = Date.now();

	const result = await search.fillStatus(
		{ sessionIds: ids },
		new AbortController().signal,
	);

	expect(result).toEqual({ failed: ids });
	expect(Date.now() - startedAt).toBeLessThan(2500);
});
