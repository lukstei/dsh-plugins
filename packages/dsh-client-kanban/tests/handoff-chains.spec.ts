import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import { deriveKanbanBoard, groupHandoffChains } from "../src/client/store.ts";
import { ONE_WEEK_MS } from "../src/types.ts";

function session(
	id: string,
	updatedAt: number,
	parent?: string,
	extra: Record<string, unknown> = {},
): SessionSummary {
	return {
		id: id as SessionId,
		updatedAt,
		blank: false,
		running: false,
		retainedBy: {},
		projectionValues: parent === undefined ? {} : { handoffParent: parent },
		...extra,
	} as SessionSummary;
}

function group(done: SessionSummary[], others: SessionSummary[] = []) {
	const byId = Object.fromEntries(
		[...done, ...others].map((entry) => [entry.id, entry]),
	) as SessionListState["byId"];
	return groupHandoffChains(done, byId).map((chain) =>
		chain.map((entry) => entry.id),
	);
}

describe("groupHandoffChains", () => {
	it("collects a whole chain with its branches, newest first", () => {
		const root = session("root", 1);
		const child = session("child", 3, "root");
		const branch = session("branch", 2, "root");
		const grandchild = session("grandchild", 4, "child");
		expect(group([child], [root, branch, grandchild])).toEqual([
			["grandchild", "child", "branch", "root"],
		]);
	});

	it("orders chains by their first Done session and emits each once", () => {
		const a = session("a", 1);
		const b = session("b", 9);
		const a2 = session("a2", 5, "a");
		expect(group([a, b, a2])).toEqual([["a2", "a"], ["b"]]);
	});

	it("keeps siblings together when their parent is deleted", () => {
		expect(group([session("x", 2, "gone"), session("y", 1, "gone")])).toEqual([
			["x", "y"],
		]);
	});

	it("tolerates a parent cycle", () => {
		expect(group([session("a", 1, "b"), session("b", 2, "a")])).toEqual([
			["b", "a"],
		]);
	});

	it("leaves out subagents, side conversations and rewinds, but follows their links", () => {
		const fork = session("fork", 2, "a", { origin: "subagent" });
		const side = session("side", 3, "a", { origin: "side" });
		const rewind = session("rewind", 4, "a", { origin: "rewind" });
		const child = session("child", 5, "rewind");
		expect(group([session("a", 1)], [fork, side, rewind, child])).toEqual([
			["child", "a"],
		]);
	});

	it("finds an expired parent, and drops a fully expired chain", () => {
		const now = 10 * ONE_WEEK_MS;
		const record = (id: string, doneAt: number) => ({
			sessionId: id,
			createdAt: 0,
			doneAt,
			links: [],
		});
		const old = session("old", 1, undefined, {
			projectionValues: { kanban: record("old", 1) },
		});
		const fresh = session("fresh", 2, "old", {
			projectionValues: {
				handoffParent: "old",
				kanban: record("fresh", now),
			},
		});
		const done = (entries: SessionSummary[]) => {
			const byId = Object.fromEntries(
				entries.map((entry) => [entry.id, entry]),
			) as SessionListState["byId"];
			const list = { ids: entries.map((entry) => entry.id), byId };
			const board = deriveKanbanBoard(list, [], new Map(), now);
			return groupHandoffChains(board.partition().done, byId).map((chain) =>
				chain.map((entry) => entry.id),
			);
		};
		expect(done([old, fresh])).toEqual([["fresh", "old"]]);
		expect(done([old])).toEqual([]);
	});
});
