import type { SessionEvent } from "@deepseek-ai/dsh-session";
import { describe, expect, test } from "vitest";
import {
	foldParent,
	isLegacyHandoffInstruction,
	NO_PARENT,
	parentSessionId,
} from "./parent-session.ts";

const LEGACY_PARENT = "aaaaaaaa-0000";

function user(
	source: Record<string, unknown>,
	content: readonly Record<string, unknown>[] = [],
): SessionEvent {
	return {
		type: "user/message",
		seq: 0,
		time: 0,
		surfaceOp: "append",
		data: { source, content },
	} as unknown as SessionEvent;
}

const handoff = (parent: unknown): SessionEvent =>
	user({
		kind: "handoff",
		form: "notice",
		summary: "brief",
		parentSessionId: parent,
	});

const instruction = (text: string): SessionEvent =>
	user({ kind: "user" }, [{ type: "text", text }]);

describe("foldParent", () => {
	test("takes the parent from a handoff source on the first user message", () => {
		const state = foldParent(NO_PARENT, handoff("parent-1"));
		expect(state).toEqual({ settled: true, parent: "parent-1" });
	});

	test("treats a missing, empty or non-string handoff parent as no parent", () => {
		expect(foldParent(NO_PARENT, handoff(""))).toEqual({
			settled: true,
			parent: null,
		});
		expect(foldParent(NO_PARENT, handoff(123))).toEqual({
			settled: true,
			parent: null,
		});
	});

	test("reads the legacy instruction line when the source is a plain user message", () => {
		expect(
			foldParent(
				NO_PARENT,
				instruction(
					`The handoff brief for session ${LEGACY_PARENT} is at /tmp/HANDOFF.md.`,
				),
			),
		).toEqual({ settled: true, parent: LEGACY_PARENT });
	});

	test("keeps unreadable or ordinary first messages open until a user message determines the parent", () => {
		const nonUser = {
			type: "user/message",
			seq: 0,
			time: 0,
			surfaceOp: "append",
			data: { source: { kind: "agent-instructions" }, content: [] },
		} as unknown as SessionEvent;
		expect(foldParent(NO_PARENT, nonUser)).toBe(NO_PARENT);
		expect(foldParent(NO_PARENT, instruction(""))).toBe(NO_PARENT);
		expect(
			foldParent(NO_PARENT, user({ kind: "user" }, [{ type: "image" }])),
		).toBe(NO_PARENT);
		expect(foldParent(NO_PARENT, instruction("ordinary prompt"))).toEqual({
			settled: true,
			parent: null,
		});
		expect(foldParent(NO_PARENT, { type: "turn/start" } as SessionEvent)).toBe(
			NO_PARENT,
		);
	});

	test("returns the settled state unchanged", () => {
		const settled = { settled: true, parent: "parent-1" };
		expect(foldParent(settled, handoff("other"))).toBe(settled);
	});
});

describe("isLegacyHandoffInstruction", () => {
	test("checks only the first line and requires the exact instruction shape", () => {
		expect(
			isLegacyHandoffInstruction(
				`The handoff brief for session ${LEGACY_PARENT} is at /tmp/HANDOFF.md.\nmore`,
			),
		).toBe(true);
		expect(isLegacyHandoffInstruction(`ordinary\nfirst line`)).toBe(false);
	});
});

describe("parentSessionId", () => {
	test("returns the parent of the first user message only", () => {
		const snapshot = {
			events: [
				{ type: "turn/start" } as SessionEvent,
				user({ kind: "handoff", parentSessionId: "late" }),
				handoff("parent-2"),
			],
		};
		expect(parentSessionId(snapshot)).toBe("late");
		expect(parentSessionId({ events: [instruction("plain")] })).toBeUndefined();
		expect(parentSessionId({ events: [handoff("")] })).toBeUndefined();
	});
});
