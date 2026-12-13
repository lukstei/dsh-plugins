import type { SessionEvent, SessionEventMap } from "@deepseek-ai/dsh-session";
import { describe, expect, it } from "vitest";
import { commandRuns, skillInvoked } from "./folds.ts";

function commandRun(args: string | undefined, seq = 1): SessionEvent {
	return {
		type: "command/run",
		seq,
		time: 0,
		data: { name: "kanban", args },
	} as unknown as SessionEvent;
}

function otherEvent(type: "tool/call" = "tool/call"): SessionEvent {
	return {
		type,
		seq: 9,
		time: 0,
		data: {} as SessionEventMap[typeof type],
	} as unknown as SessionEvent;
}

describe("commandRuns", () => {
	it("yields the named runs in log order with their raw and parsed args", () => {
		const runs = [
			...commandRuns(
				[commandRun('{"a":1}', 1), otherEvent(), commandRun('{"a":2}', 2)],
				"kanban",
			),
		];
		expect(runs).toEqual([
			{ seq: 1, args: '{"a":1}', payload: { a: 1 } },
			{ seq: 2, args: '{"a":2}', payload: { a: 2 } },
		]);
	});

	it("skips another command name, missing args and unreadable args", () => {
		const other = {
			type: "command/run",
			seq: 3,
			time: 0,
			data: { name: "git-review", args: "{}" },
		} as unknown as SessionEvent;
		const runs = [
			...commandRuns([other, commandRun(undefined), commandRun("{")], "kanban"),
		];
		expect(runs).toEqual([]);
	});
});

describe("skillInvoked", () => {
	it("accepts a parsed record and a JSON string", () => {
		expect(skillInvoked({ name: "wf" }, "wf")).toBe(true);
		expect(skillInvoked('{"name":"wf"}', "wf")).toBe(true);
	});

	it("rejects another skill, other shapes and malformed JSON", () => {
		expect(skillInvoked({ name: "kanban" }, "wf")).toBe(false);
		expect(skillInvoked(null, "wf")).toBe(false);
		expect(skillInvoked([], "wf")).toBe(false);
		expect(skillInvoked("{", "wf")).toBe(false);
		expect(skillInvoked(undefined, "wf")).toBe(false);
	});
});
