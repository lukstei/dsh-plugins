import type { SessionEvent } from "@deepseek-ai/dsh-session";
import { describe, expect, it } from "vitest";
import {
	carriedApprovalsArgs,
	foldToolApproval,
	TOOL_APPROVALS_RECORD,
	type ToolApprovalState,
	toolApprovalStateSchema,
} from "./approvals.ts";

const EMPTY: ToolApprovalState = { asked: {}, approved: {} };

function event(type: string, data: unknown, seq = 0): SessionEvent {
	return { type, seq, time: 0, data } as unknown as SessionEvent;
}

function asked(id: string, toolName: string, seq = 0): SessionEvent {
	return event("approval/asked", { id, toolName }, seq);
}

function decided(id: string, outcome: string, seq = 0): SessionEvent {
	return event("approval/decided", { id, outcome }, seq);
}

function carried(
	args: string | undefined,
	seq = 0,
	name = TOOL_APPROVALS_RECORD,
): SessionEvent {
	return event("command/run", { name, args }, seq);
}

describe("toolApprovalStateSchema", () => {
	it("accepts only the approval state shape", () => {
		expect(
			toolApprovalStateSchema.safeParse({
				asked: { a: "subagent" },
				approved: { subagent: true },
			}).success,
		).toBe(true);
		expect(
			toolApprovalStateSchema.safeParse({ asked: {}, approved: { x: false } })
				.success,
		).toBe(false);
	});
});

describe("foldToolApproval", () => {
	it("approves a tool only when an allowed-once decision pairs with its ask", () => {
		const asking = foldToolApproval(EMPTY, asked("a", "subagent"));
		expect(asking).toEqual({
			asked: { a: "subagent" },
			approved: {},
		});
		expect(foldToolApproval(asking, decided("a", "allowed-once"))).toEqual({
			asked: { a: "subagent" },
			approved: { subagent: true },
		});
	});

	it("ignores rejected, unpaired and unrelated decisions", () => {
		const asking = foldToolApproval(EMPTY, asked("a", "subagent"));
		expect(foldToolApproval(asking, decided("a", "rejected"))).toBe(asking);
		expect(foldToolApproval(EMPTY, decided("a", "allowed-once"))).toBe(EMPTY);
		expect(foldToolApproval(asking, decided("other", "allowed-once"))).toBe(
			asking,
		);
		const other = event("tool/call", {});
		expect(foldToolApproval(asking, other)).toBe(asking);
	});

	it("merges the tools of a carry record and preserves the asked map", () => {
		const asking = foldToolApproval(EMPTY, asked("a", "subagent"));
		const args = JSON.stringify({
			from: "source",
			tools: ["subagent", "debug_browser_eval"],
		});
		const next = foldToolApproval(asking, carried(args));
		expect(next).toEqual({
			asked: { a: "subagent" },
			approved: { subagent: true, debug_browser_eval: true },
		});
		expect(foldToolApproval(next, carried(args))).toBe(next);
		expect(
			foldToolApproval(
				asking,
				carried(JSON.stringify({ from: "source", tools: [] })),
			),
		).toBe(asking);
	});

	it("ignores another record name, missing args and malformed payloads", () => {
		const args = JSON.stringify({ from: "source", tools: ["subagent"] });
		expect(foldToolApproval(EMPTY, carried(args, 0, "git-review"))).toBe(EMPTY);
		expect(foldToolApproval(EMPTY, carried(undefined))).toBe(EMPTY);
		expect(foldToolApproval(EMPTY, carried("{"))).toBe(EMPTY);
		for (const bad of [
			JSON.stringify({ from: "", tools: ["subagent"] }),
			JSON.stringify({ from: "source", tools: [""] }),
			JSON.stringify({ from: "source", tools: "subagent" }),
			JSON.stringify({ from: "source", tools: ["subagent"], extra: true }),
		]) {
			expect(foldToolApproval(EMPTY, carried(bad))).toBe(EMPTY);
		}
	});

	it("ignores a command/run whose data is not an object", () => {
		const asking = foldToolApproval(EMPTY, asked("a", "subagent"));
		for (const data of [null, "text", 42, ["subagent"]]) {
			const malformed = event("command/run", data);
			expect(foldToolApproval(asking, malformed)).toBe(asking);
			expect(carriedApprovalsArgs([malformed], 0, "source")).toBeUndefined();
		}
	});

	it("keeps identity when the same ask or approval repeats", () => {
		const asking = foldToolApproval(EMPTY, asked("a", "subagent"));
		expect(foldToolApproval(asking, asked("a", "subagent"))).toBe(asking);
		const approved = foldToolApproval(asking, decided("a", "allowed-once"));
		expect(foldToolApproval(approved, decided("a", "allowed-once"))).toBe(
			approved,
		);
	});
});

describe("carriedApprovalsArgs", () => {
	const source = "source-session";

	it("returns sorted tools from any allowed-once decision, including per-call asks", () => {
		// edge case: the carry stays over-broad (includes per-call `ask`/unlisted grants);
		// the gate reads the set only for its `ask-once` rules.
		const events = [
			asked("a", "subagent", 0),
			decided("a", "allowed-once", 1),
			asked("b", "debug_browser_eval", 2),
			decided("b", "allowed-once", 3),
			decided("unpaired", "allowed-once", 4),
		];
		expect(JSON.parse(carriedApprovalsArgs(events, 0, source) ?? "")).toEqual({
			from: source,
			tools: ["debug_browser_eval", "subagent"],
		});
	});

	it("unions a source's own approvals with a carried record", () => {
		const events = [
			carried(JSON.stringify({ from: "grandparent", tools: ["subagent"] }), 0),
			asked("a", "subagent", 1),
			decided("a", "allowed-once", 2),
			asked("b", "debug_browser_eval", 3),
			decided("b", "allowed-once", 4),
			carried("{", 5),
		];
		expect(JSON.parse(carriedApprovalsArgs(events, 0, source) ?? "")).toEqual({
			from: source,
			tools: ["debug_browser_eval", "subagent"],
		});
	});

	it("skips fork-inherited events and returns undefined without approvals", () => {
		const events = [
			asked("a", "subagent", 0),
			decided("a", "allowed-once", 1),
			carried(JSON.stringify({ from: "grandparent", tools: ["old_tool"] }), 2),
			asked("b", "debug_browser_eval", 3),
			decided("b", "allowed-once", 4),
		];
		expect(JSON.parse(carriedApprovalsArgs(events, 3, source) ?? "")).toEqual({
			from: source,
			tools: ["debug_browser_eval"],
		});
		expect(carriedApprovalsArgs(events.slice(0, 3), 3, source)).toBeUndefined();
		expect(carriedApprovalsArgs([], 0, source)).toBeUndefined();
	});
});
