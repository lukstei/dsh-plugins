import { Context } from "@deepseek-ai/cordis";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { SessionQueryError } from "@deepseek-ai/dsh-session-query";
import { describe, expect, test, vi } from "vitest";
import { SessionRefService } from "../src/host-service.ts";
import { resolveRequestSchema } from "../src/remote.ts";

type LogEvent = Record<string, unknown>;

const userEvent = (seq: number, text: string): LogEvent => ({
	type: "user/message",
	seq,
	time: seq * 100,
	surfaceOp: "append",
	data: { source: { kind: "user" }, content: [{ type: "text", text }] },
});

const assistantEvent = (seq: number, text: string): LogEvent => ({
	type: "assistant/message",
	seq,
	time: seq * 100,
	surfaceOp: "append",
	data: { message: { content: [{ type: "text", text }] } },
});

const handoffEvent = (parent: string): LogEvent => ({
	type: "user/message",
	seq: 0,
	time: 0,
	surfaceOp: "append",
	data: {
		source: {
			kind: "handoff",
			form: "notice",
			summary: "handoff",
			parentSessionId: parent,
		},
		content: [],
	},
});

const legacyHandoffEvent = (parent: string): LogEvent => ({
	type: "user/message",
	seq: 0,
	time: 0,
	surfaceOp: "append",
	data: {
		source: { kind: "user" },
		content: [
			{
				type: "text",
				text: `The handoff brief for session ${parent} is at /tmp/HANDOFF.md.`,
			},
		],
	},
});

interface Harness {
	readonly ctx: Context;
	readonly service: SessionRefService;
	readonly observeSession: ReturnType<typeof vi.fn>;
	readonly allows: ReturnType<typeof vi.fn>;
	readonly revisions: Map<string, string>;
}

function setup(
	logs: Record<string, readonly LogEvent[]>,
	options: {
		readonly allowed?: (id: string) => boolean;
		readonly live?: readonly string[];
	} = {},
): Harness {
	const ctx = new Context();
	const revisions = new Map(Object.keys(logs).map((id) => [id, "r1"]));
	const live = new Set(options.live ?? []);
	const observeSession = vi.fn(async (id: SessionId) => {
		const events = logs[id];
		if (events === undefined) {
			throw new SessionQueryError(
				`session "${id}" is missing`,
				"SESSION_QUERY_SESSION_NOT_FOUND",
			);
		}
		return {
			header: { id },
			inheritedEventCount: 0,
			...(live.has(id) ? {} : { revision: revisions.get(id) }),
			data: { readEvents: async () => events },
			[Symbol.dispose]: () => {},
		};
	});
	const allows = vi.fn((resource: { id: string }) =>
		options.allowed === undefined ? true : options.allowed(resource.id),
	);
	ctx.provide("typert", { register: vi.fn() });
	ctx.provide("remoteAccess", { allows });
	ctx.provide("sessionQuery", { observeSession });
	return {
		ctx,
		service: new SessionRefService(ctx),
		observeSession,
		allows,
		revisions,
	};
}

const request = (input: Record<string, unknown>) =>
	resolveRequestSchema.parse(input);
const signal = () => new AbortController().signal;

describe("sessionRef.resolve", () => {
	test("matches append-origin prompts and replies, including shadowed messages, and skips replacements", async () => {
		const logs = {
			origin: [
				userEvent(1, "the needle is here"),
				assistantEvent(2, "needle answer"),
				{
					...assistantEvent(3, "needle replacement"),
					surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
				},
				{
					...userEvent(4, "needle injected"),
					data: {
						source: { kind: "agent-instructions" },
						content: [{ type: "text", text: "needle injected" }],
					},
				},
				assistantEvent(5, "no match"),
			],
		};
		const { service } = setup(logs);
		const result = await service.resolve(
			request({ originSessionId: "origin", query: "needle" }),
			signal(),
		);
		expect(result).toEqual({
			hits: [
				{
					sessionId: "origin",
					seq: 2,
					role: "assistant",
					time: 200,
					snippet: "needle answer",
				},
				{
					sessionId: "origin",
					seq: 1,
					role: "user",
					time: 100,
					snippet: "the needle is here",
				},
			],
			hasMore: false,
			truncatedLineage: false,
		});
	});

	test("applies beforeSeq and role only to the origin session", async () => {
		const logs = {
			child: [
				handoffEvent("parent"),
				userEvent(1, "needle early"),
				assistantEvent(2, "needle reply"),
				userEvent(3, "needle later"),
			],
			parent: [handoffEvent("grandparent"), userEvent(1, "needle in parent")],
			grandparent: [assistantEvent(1, "needle in grandparent")],
		};
		const { service } = setup(logs);
		const all = await service.resolve(
			request({ originSessionId: "child", query: "needle", beforeSeq: 3 }),
			signal(),
		);
		expect(all.hits.map((hit) => [hit.sessionId, hit.seq])).toEqual([
			["child", 2],
			["child", 1],
			["parent", 1],
			["grandparent", 1],
		]);
		const assistant = await service.resolve(
			request({
				originSessionId: "child",
				query: "needle",
				role: "assistant",
			}),
			signal(),
		);
		expect(
			assistant.hits.map((hit) => [hit.sessionId, hit.seq, hit.role]),
		).toEqual([
			["child", 2, "assistant"],
			["grandparent", 1, "assistant"],
		]);
	});

	test("walks a legacy instruction-line parent chain", async () => {
		const logs = {
			child: [legacyHandoffEvent("parent"), userEvent(1, "needle child")],
			parent: [userEvent(1, "needle parent")],
		};
		const { service } = setup(logs);
		const result = await service.resolve(
			request({ originSessionId: "child", query: "needle" }),
			signal(),
		);
		expect(result.hits.map((hit) => hit.sessionId)).toEqual([
			"child",
			"parent",
		]);
	});

	test("stops on a cycle and sets truncatedLineage", async () => {
		const logs = {
			a: [handoffEvent("b"), userEvent(1, "needle a")],
			b: [handoffEvent("a"), userEvent(1, "needle b")],
		};
		const { service, observeSession } = setup(logs);
		const result = await service.resolve(
			request({ originSessionId: "a", query: "needle" }),
			signal(),
		);
		expect(result.hits.map((hit) => hit.sessionId)).toEqual(["a", "b"]);
		expect(result.truncatedLineage).toBe(true);
		expect(observeSession).toHaveBeenCalledTimes(2);
	});

	test("bounds the parent walk at maxParents and truncates longer chains", async () => {
		const logs = {
			a: [handoffEvent("b"), userEvent(1, "needle a")],
			b: [handoffEvent("c"), userEvent(1, "needle b")],
			c: [handoffEvent("d"), userEvent(1, "needle c")],
			d: [userEvent(1, "needle d")],
		};
		const { service } = setup(logs);
		const bounded = await service.resolve(
			request({ originSessionId: "a", query: "needle", maxParents: 1 }),
			signal(),
		);
		expect(bounded.hits.map((hit) => hit.sessionId)).toEqual(["a", "b"]);
		expect(bounded.truncatedLineage).toBe(true);

		const none = await service.resolve(
			request({ originSessionId: "a", query: "needle", maxParents: 0 }),
			signal(),
		);
		expect(none.hits.map((hit) => hit.sessionId)).toEqual(["a"]);
		expect(none.truncatedLineage).toBe(true);

		const complete = await service.resolve(
			request({ originSessionId: "a", query: "needle", maxParents: 10 }),
			signal(),
		);
		expect(complete.hits.map((hit) => hit.sessionId)).toEqual([
			"a",
			"b",
			"c",
			"d",
		]);
		expect(complete.truncatedLineage).toBe(false);
	});

	test("checks remoteAccess on every inspected session and stops cleanly at denied or missing parents", async () => {
		const deniedLogs = {
			child: [handoffEvent("parent"), userEvent(1, "needle child")],
			parent: [userEvent(1, "needle parent")],
		};
		const denied = setup(deniedLogs, {
			allowed: (id) => id !== "parent",
		});
		const deniedResult = await denied.service.resolve(
			request({ originSessionId: "child", query: "needle" }),
			signal(),
		);
		expect(deniedResult.hits.map((hit) => hit.sessionId)).toEqual(["child"]);
		expect(deniedResult.truncatedLineage).toBe(true);
		expect(denied.allows).toHaveBeenCalledWith({
			kind: "session",
			id: "child",
		});
		expect(denied.allows).toHaveBeenCalledWith({
			kind: "session",
			id: "parent",
		});
		expect(denied.observeSession).toHaveBeenCalledTimes(1);

		const missing = setup({
			child: [handoffEvent("ghost"), userEvent(1, "needle child")],
		});
		const missingResult = await missing.service.resolve(
			request({ originSessionId: "child", query: "needle" }),
			signal(),
		);
		expect(missingResult.hits.map((hit) => hit.sessionId)).toEqual(["child"]);
		expect(missingResult.truncatedLineage).toBe(true);

		const originDenied = setup(deniedLogs, { allowed: () => false });
		expect(
			await originDenied.service.resolve(
				request({ originSessionId: "child", query: "needle" }),
				signal(),
			),
		).toEqual({ hits: [], hasMore: false, truncatedLineage: false });
		expect(originDenied.observeSession).not.toHaveBeenCalled();
	});

	test("limits hits and reports hasMore", async () => {
		const events = Array.from({ length: 5 }, (_, index) =>
			userEvent(index + 1, `needle ${index + 1}`),
		);
		const { service } = setup({ origin: events });
		const result = await service.resolve(
			request({ originSessionId: "origin", query: "needle", limit: 2 }),
			signal(),
		);
		expect(result.hits.map((hit) => hit.seq)).toEqual([5, 4]);
		expect(result.hasMore).toBe(true);
	});

	test("resolves a direct target hit and its parent depth", async () => {
		const logs = {
			child: [handoffEvent("parent"), userEvent(1, "needle child")],
			parent: [
				userEvent(1, "first"),
				assistantEvent(2, "the exact phrase lives here"),
			],
		};
		const { service, allows } = setup(logs);
		const result = await service.resolve(
			request({
				originSessionId: "child",
				targetSessionId: "parent",
				targetSeq: 2,
				query: "exact phrase",
				role: "assistant",
			}),
			signal(),
		);
		expect(result).toEqual({
			hits: [
				{
					sessionId: "parent",
					seq: 2,
					role: "assistant",
					time: 200,
					snippet: "the exact phrase lives here",
				},
			],
			hasMore: false,
			truncatedLineage: false,
		});
		expect(allows).toHaveBeenCalledWith({
			kind: "session",
			id: "parent",
		});
	});

	test("falls back to phrase search when a direct target is denied or misses", async () => {
		const logs = {
			child: [handoffEvent("parent"), userEvent(1, "needle child")],
			parent: [userEvent(1, "needle parent")],
		};
		const { service, observeSession } = setup(logs, {
			allowed: (id) => id !== "parent",
		});
		const result = await service.resolve(
			request({
				originSessionId: "child",
				targetSessionId: "parent",
				targetSeq: 1,
				query: "needle",
			}),
			signal(),
		);
		expect(result.hits.map((hit) => hit.sessionId)).toEqual(["child"]);
		expect(observeSession).toHaveBeenCalledTimes(1);

		const missing = setup({
			child: [userEvent(1, "needle child")],
		});
		const fallback = await missing.service.resolve(
			request({
				originSessionId: "child",
				targetSessionId: "parent",
				targetSeq: 1,
				query: "needle",
			}),
			signal(),
		);
		expect(fallback.hits.map((hit) => hit.sessionId)).toEqual(["child"]);
	});

	test("resolves a query-less direct target and propagates target read errors", async () => {
		const logs = {
			child: [handoffEvent("parent"), userEvent(1, "child text")],
			parent: [assistantEvent(2, "exact target message")],
		};
		const { service } = setup(logs);
		const found = await service.resolve(
			request({
				originSessionId: "child",
				targetSessionId: "parent",
				targetSeq: 2,
			}),
			signal(),
		);
		expect(found.hits).toEqual([
			{
				sessionId: "parent",
				seq: 2,
				role: "assistant",
				time: 200,
				snippet: "exact target message",
			},
		]);

		const broken = setup(logs);
		broken.observeSession.mockImplementationOnce(async () => {
			throw new Error("corrupt session log");
		});
		await expect(
			broken.service.resolve(
				request({
					originSessionId: "child",
					targetSessionId: "parent",
					targetSeq: 2,
				}),
				signal(),
			),
		).rejects.toThrow("corrupt session log");
	});

	test("resolves a unique short hex prefix in origin or handoff parent", async () => {
		const childId = "session-11111111-aaaa-bbbb-cccc-000000000001";
		const parentId = "session-c1a3173a-b7b2-463f-a45f-53b0b25bed33";
		const logs = {
			[childId]: [handoffEvent(parentId), userEvent(1, "child text")],
			[parentId]: [assistantEvent(2, "parent decision")],
		};
		const { service } = setup(logs);

		const byHex = await service.resolve(
			request({
				originSessionId: childId,
				targetSessionId: "c1a3173a",
				targetSeq: 2,
			}),
			signal(),
		);
		expect(byHex.hits.map((hit) => [hit.sessionId, hit.seq])).toEqual([
			[parentId, 2],
		]);

		const byPrefixed = await service.resolve(
			request({
				originSessionId: childId,
				targetSessionId: "session-11111111",
				targetSeq: 1,
			}),
			signal(),
		);
		expect(byPrefixed.hits.map((hit) => [hit.sessionId, hit.seq])).toEqual([
			[childId, 1],
		]);
	});

	test("fails closed on ambiguous prefixes, unauthorized parents, and wrong full UUIDs", async () => {
		const childId = "session-abcd1234-0000-0000-0000-000000000001";
		const parentId = "session-abcd1234-0000-0000-0000-000000000002";
		const otherParentId = "session-c1a3173a-b7b2-463f-a45f-53b0b25bed33";
		const logs = {
			[childId]: [handoffEvent(parentId), userEvent(1, "needle child")],
			[parentId]: [handoffEvent(otherParentId), userEvent(1, "needle parent")],
			[otherParentId]: [userEvent(1, "needle other")],
		};

		const ambiguous = setup(logs);
		const ambRes = await ambiguous.service.resolve(
			request({
				originSessionId: childId,
				targetSessionId: "abcd1234",
				targetSeq: 1,
			}),
			signal(),
		);
		expect(ambRes.hits).toEqual([]);

		const wrongFull = await ambiguous.service.resolve(
			request({
				originSessionId: childId,
				targetSessionId: "session-c1a3173a-b7b2-463f-a45f-be7301e42a10",
				targetSeq: 1,
			}),
			signal(),
		);
		expect(wrongFull.hits).toEqual([]);

		const denied = setup(logs, { allowed: (id) => id !== otherParentId });
		const deniedRes = await denied.service.resolve(
			request({
				originSessionId: childId,
				targetSessionId: "c1a3173a",
				targetSeq: 1,
				query: "needle",
			}),
			signal(),
		);
		expect(deniedRes.hits.map((hit) => hit.sessionId)).toEqual([
			childId,
			parentId,
		]);
	});

	test("snaps non-message targetSeq to the previous searchable message (or first if earlier)", async () => {
		const logs = {
			origin: [userEvent(3, "first user"), assistantEvent(7, "reply")],
			empty: [],
		};
		const { service } = setup(logs);

		// Between seq=3 and seq=7 -> snaps backward to seq=3
		const between = await service.resolve(
			request({
				originSessionId: "origin",
				targetSessionId: "origin",
				targetSeq: 6,
			}),
			signal(),
		);
		expect(between.hits.map((hit) => hit.seq)).toEqual([3]);

		// Past the last message -> snaps backward to seq=7
		const after = await service.resolve(
			request({
				originSessionId: "origin",
				targetSessionId: "origin",
				targetSeq: 99,
			}),
			signal(),
		);
		expect(after.hits.map((hit) => hit.seq)).toEqual([7]);

		// Before the first message -> falls forward to seq=3
		const before = await service.resolve(
			request({
				originSessionId: "origin",
				targetSessionId: "origin",
				targetSeq: 1,
			}),
			signal(),
		);
		expect(before.hits.map((hit) => hit.seq)).toEqual([3]);

		// Empty conversation -> no hit
		const empty = await service.resolve(
			request({
				originSessionId: "empty",
				targetSessionId: "empty",
				targetSeq: 5,
			}),
			signal(),
		);
		expect(empty.hits).toEqual([]);
	});

	test("delegates every session read to sessionQuery.observeSession without an internal cache", async () => {
		const logs = { origin: [userEvent(1, "needle")] };
		const cold = setup(logs);
		const run = () =>
			cold.service.resolve(
				request({ originSessionId: "origin", query: "needle" }),
				signal(),
			);
		await run();
		await run();
		expect(cold.observeSession).toHaveBeenCalledTimes(2);

		const live = setup(logs, { live: ["origin"] });
		await live.service.resolve(
			request({ originSessionId: "origin", query: "needle" }),
			signal(),
		);
		await live.service.resolve(
			request({ originSessionId: "origin", query: "needle" }),
			signal(),
		);
		expect(live.observeSession).toHaveBeenCalledTimes(2);
	});

	test("excerpts long messages around the phrase and keeps long phrases whole", async () => {
		const phrase = "x".repeat(300);
		const text = `${"a".repeat(150)} ${phrase} ${"b".repeat(150)}`;
		const { service } = setup({ origin: [userEvent(1, text)] });
		const result = await service.resolve(
			request({ originSessionId: "origin", query: phrase }),
			signal(),
		);
		expect(result.hits[0].snippet).toContain(phrase);
		expect(result.hits[0].snippet.startsWith("…")).toBe(true);
		expect(result.hits[0].snippet.endsWith("…")).toBe(true);
	});

	test("rejects a pre-aborted signal", async () => {
		const { service } = setup({ origin: [userEvent(1, "needle")] });
		const controller = new AbortController();
		controller.abort();
		await expect(
			service.resolve(
				request({ originSessionId: "origin", query: "needle" }),
				controller.signal,
			),
		).rejects.toThrow();
	});

	test("applies defaults when called directly without schema parsing", async () => {
		const events = Array.from({ length: 60 }, (_, index) =>
			userEvent(index + 1, `needle ${index + 1}`),
		);
		const { service } = setup({ origin: events });
		const result = await service.resolve(
			{ originSessionId: "origin" as SessionId, query: "needle" },
			signal(),
		);
		expect(result.hits).toHaveLength(50);
		expect(result.hasMore).toBe(true);
		expect(result.hits[0].seq).toBe(60);
	});
});

describe("resolveRequestSchema", () => {
	test("applies defaults and validates bounded strict input", () => {
		expect(
			resolveRequestSchema.parse({
				originSessionId: "origin",
				query: "needle",
			}),
		).toEqual({
			originSessionId: "origin",
			query: "needle",
			limit: 50,
			maxParents: 10,
		});
		expect(
			resolveRequestSchema.safeParse({
				originSessionId: "origin",
				query: "needle",
				limit: 101,
			}).success,
		).toBe(false);
		expect(
			resolveRequestSchema.safeParse({
				originSessionId: "origin",
				query: "needle",
				maxParents: 21,
			}).success,
		).toBe(false);
		expect(
			resolveRequestSchema.safeParse({
				originSessionId: "origin",
				query: "needle",
				extra: true,
			}).success,
		).toBe(false);
		expect(
			resolveRequestSchema.safeParse({ originSessionId: "origin" }).success,
		).toBe(false);
		expect(
			resolveRequestSchema.safeParse({
				originSessionId: "origin",
				targetSessionId: "target",
			}).success,
		).toBe(false);
		expect(
			resolveRequestSchema.safeParse({
				originSessionId: "origin",
				targetSessionId: "target",
				targetSeq: 3,
			}).success,
		).toBe(true);
	});
});
