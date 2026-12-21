import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import {
	activeSubagentParentIds,
	isChildSession,
	isSubagent,
	type SessionHierarchy,
	subagentChain,
} from "./subagent-hierarchy.ts";

const id = (value: string): SessionId => value as SessionId;

const SUBAGENT: SessionHierarchy = {
	origin: "subagent",
	parentId: id("root"),
	running: true,
};
const SIDE: SessionHierarchy = { origin: "side", parentId: id("root") };
const ROOT: SessionHierarchy = { origin: "side" };

describe("isSubagent", () => {
	it("recognizes the subagent origin and nothing else", () => {
		expect(isSubagent(SUBAGENT)).toBe(true);
		expect(isSubagent(SIDE)).toBe(false);
		expect(isSubagent(ROOT)).toBe(false);
		expect(isSubagent(undefined)).toBe(false);
	});
});

describe("isChildSession", () => {
	it("counts a parent link even when the origin is a continuation", () => {
		expect(isChildSession(SUBAGENT)).toBe(true);
		expect(isChildSession(SIDE)).toBe(true);
		expect(isChildSession(ROOT)).toBe(false);
		expect(isChildSession(undefined)).toBe(false);
	});
});

describe("subagentChain", () => {
	it("walks a subagent's parent links nearest first", () => {
		const byId = {
			child: SUBAGENT,
			root: ROOT,
		};
		expect(subagentChain(byId, id("child"))).toEqual([id("child"), id("root")]);
	});

	it("stops at a non-subagent parent or a missing row", () => {
		expect(subagentChain({ child: SIDE, root: ROOT }, id("child"))).toEqual([
			id("child"),
		]);
		expect(subagentChain({}, id("child"))).toEqual([]);
		expect(
			subagentChain({ child: { origin: "subagent" } }, id("child")),
		).toEqual([id("child")]);
	});

	it("returns a root as a one-element chain and breaks a cycle", () => {
		expect(subagentChain({ root: ROOT }, id("root"))).toEqual([id("root")]);
		const cycle: Record<string, SessionHierarchy> = {
			a: { origin: "subagent", parentId: id("b") },
			b: { origin: "subagent", parentId: id("a") },
		};
		expect(subagentChain(cycle, id("a"))).toEqual([id("a"), id("b")]);
	});
});

describe("activeSubagentParentIds", () => {
	it("collects parents of running subagents only", () => {
		const parents = activeSubagentParentIds({
			child: SUBAGENT,
			done: { origin: "subagent", parentId: id("other"), running: false },
			side: SIDE,
			orphan: { origin: "subagent", running: true },
		});
		expect([...parents]).toEqual([id("root")]);
	});

	it("silently misses a child that is not listed yet", () => {
		expect([...activeSubagentParentIds({ parent: ROOT })]).toEqual([]);
	});

	it("ignores inherited properties", () => {
		const byId = Object.create({ inherited: SUBAGENT });
		expect([...activeSubagentParentIds(byId)]).toEqual([]);
	});

	it("prefers live status running state over catalog row fallback", () => {
		const byId: Record<string, SessionHierarchy> = {
			catalogOnly: { origin: "subagent", parentId: id("root"), running: false },
			stoppedLive: { origin: "subagent", parentId: id("other"), running: true },
			fallbackOnly: {
				origin: "subagent",
				parentId: id("fallback-parent"),
				running: true,
			},
		};
		const statuses = new Map<SessionId, { running?: boolean | undefined }>([
			[id("catalogOnly"), { running: true }],
			[id("stoppedLive"), { running: false }],
			[id("fallbackOnly"), { running: undefined }],
		]);
		expect([...activeSubagentParentIds(byId, statuses)]).toEqual([
			id("root"),
			id("fallback-parent"),
		]);
	});

	it("includes ancestors of a running nested grandchild subagent", () => {
		const byId: Record<string, SessionHierarchy> = {
			root: ROOT,
			child: { origin: "subagent", parentId: id("root"), running: false },
			grandchild: {
				origin: "subagent",
				parentId: id("child"),
				running: false,
			},
		};
		const statuses = new Map<SessionId, { running?: boolean | undefined }>([
			[id("grandchild"), { running: true }],
		]);
		expect([...activeSubagentParentIds(byId, statuses)]).toEqual([
			id("child"),
			id("root"),
		]);
	});
});
