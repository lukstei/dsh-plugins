import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import type { SessionHierarchy } from "../hack/subagent-hierarchy.ts";
import {
	classifySessionLane,
	SESSION_ACTIVITY_CSS,
	type SessionActivityInteraction,
	type SessionActivityStatus,
	sessionActivityOf,
	sessionAlertLabel,
	sessionAlertOf,
	sessionLaneLabel,
	subagentPendingInteraction,
} from "./session-activity.ts";

const sid = (id: string): SessionId => id as SessionId;

function pending(
	kind: string,
	overrides: Partial<SessionActivityInteraction> = {},
): SessionActivityInteraction {
	return { key: `${kind}:1`, kind, ...overrides };
}

function status(
	interaction: SessionActivityInteraction | undefined,
): SessionActivityStatus {
	return { pendingInteraction: interaction };
}

function byId(
	...rows: readonly (readonly [string, SessionHierarchy])[]
): Readonly<Record<string, SessionHierarchy | undefined>> {
	const map: Record<string, SessionHierarchy> = {};
	for (const [id, row] of rows) map[id] = row;
	return map;
}

describe("classifySessionLane", () => {
	const idle = { running: false, blank: false };
	const running = { running: true, blank: false };
	const blank = { running: false, blank: true };

	it("puts a pending interaction in review whatever the runtime state is", () => {
		expect(classifySessionLane(running, {}, true)).toBe("review");
		expect(classifySessionLane(blank, {}, true)).toBe("review");
		expect(classifySessionLane(undefined, undefined, true)).toBe("review");
	});

	it("puts a running session, or a session with a running subagent, in active", () => {
		expect(classifySessionLane(running, {})).toBe("active");
		expect(classifySessionLane(idle, {}, false, true)).toBe("active");
	});

	it("reads done and explicit review placement off the board marks, live state first", () => {
		expect(classifySessionLane(idle, { doneAt: 2000 })).toBe("done");
		expect(classifySessionLane(idle, { reviewAt: 2000 })).toBe("review");
		expect(classifySessionLane(blank, { reviewAt: 2000 })).toBe("review");
		expect(classifySessionLane(running, { doneAt: 2000 })).toBe("active");
	});

	it("puts a blank or held session in todo", () => {
		expect(classifySessionLane(blank, {})).toBe("todo");
		expect(classifySessionLane(idle, { heldAt: 1500 })).toBe("todo");
		// edge case: a held session still reads active while its turn runs
		expect(classifySessionLane(running, { heldAt: 1500 })).toBe("active");
	});

	it("falls back to review for an at-rest session without board marks", () => {
		expect(classifySessionLane(idle, {})).toBe("review");
		expect(classifySessionLane(idle, undefined)).toBe("review");
		expect(classifySessionLane(idle, null)).toBe("review");
		expect(classifySessionLane(undefined, undefined)).toBe("review");
	});
});

describe("sessionAlertOf", () => {
	it("returns undefined without a pending interaction", () => {
		expect(sessionAlertOf(undefined)).toBeUndefined();
		expect(sessionAlertOf(status(undefined))).toBeUndefined();
	});

	it("returns permission for approvals and for ACP requests disguised as questions", () => {
		expect(sessionAlertOf(status(pending("approval")))).toBe("permission");
		expect(
			sessionAlertOf(status(pending("question", { key: "acp-permission:7" }))),
		).toBe("permission");
		expect(
			sessionAlertOf(
				status(
					pending("question", {
						questions: [{ id: "acp-permission:8" }],
					}),
				),
			),
		).toBe("permission");
	});

	it("returns question for a plain question", () => {
		expect(sessionAlertOf(status(pending("question")))).toBe("question");
	});

	it("returns error for any other interaction and nothing for a plan review", () => {
		expect(sessionAlertOf(status(pending("permission")))).toBe("error");
		expect(sessionAlertOf(status(pending("plan-review")))).toBeUndefined();
	});
});

describe("sessionAlertLabel and sessionLaneLabel", () => {
	it("names every alert", () => {
		expect(sessionAlertLabel("permission")).toBe("Permission");
		expect(sessionAlertLabel("question")).toBe("Question");
		expect(sessionAlertLabel("error")).toBe("Stopped");
	});

	it("names every lane", () => {
		expect(sessionLaneLabel("active")).toBe("In Progress");
		expect(sessionLaneLabel("review")).toBe("In Review");
		expect(sessionLaneLabel("todo")).toBe("On Hold");
		expect(sessionLaneLabel("done")).toBe("Done");
	});
});

describe("sessionActivityOf", () => {
	it("lets the session's own alert override the lane in the state and the label", () => {
		expect(
			sessionActivityOf({
				session: { running: true, blank: false },
				status: status(pending("approval")),
				marks: {},
			}),
		).toEqual({
			lane: "review",
			alert: "permission",
			state: "alert",
			label: "Permission",
		});
	});

	it("uses a subagent's request when the session raises none of its own", () => {
		expect(
			sessionActivityOf({
				session: { running: false, blank: false },
				status: status(undefined),
				marks: {},
				subagentInteraction: pending("question"),
			}),
		).toEqual({
			lane: "review",
			alert: "question",
			state: "alert",
			label: "Question",
		});
	});

	it("keeps the session's own alert when a subagent also asks", () => {
		expect(
			sessionActivityOf({
				session: { running: false, blank: false },
				status: status(pending("approval")),
				marks: {},
				subagentInteraction: pending("question"),
			}).alert,
		).toBe("permission");
	});

	it("paints the lane when nothing needs the user", () => {
		expect(
			sessionActivityOf({
				session: { running: true, blank: false },
				status: status(undefined),
				marks: {},
			}),
		).toEqual({
			lane: "active",
			alert: undefined,
			state: "active",
			label: "In Progress",
		});
	});

	it("counts a running subagent as activity", () => {
		expect(
			sessionActivityOf({
				session: { running: false, blank: false },
				status: undefined,
				marks: undefined,
				hasActiveSubagent: true,
			}).state,
		).toBe("active");
	});
});

describe("subagentPendingInteraction", () => {
	const parent: readonly [string, SessionHierarchy] = [
		"parent",
		{ running: false },
	];
	const child: readonly [string, SessionHierarchy] = [
		"child",
		{ origin: "subagent", parentId: sid("parent") },
	];
	const grandchild: readonly [string, SessionHierarchy] = [
		"grandchild",
		{ origin: "subagent", parentId: sid("child") },
	];

	it("finds a descendant's request for every ancestor above it", () => {
		const statuses = new Map([
			[sid("grandchild"), status(pending("question"))],
		]);
		expect(
			subagentPendingInteraction(
				byId(parent, child, grandchild),
				statuses,
				sid("child"),
			)?.kind,
		).toBe("question");
		expect(
			subagentPendingInteraction(
				byId(parent, child, grandchild),
				statuses,
				sid("parent"),
			)?.kind,
		).toBe("question");
	});

	it("ignores the session's own status", () => {
		expect(
			subagentPendingInteraction(
				byId(parent),
				new Map([[sid("parent"), status(pending("approval"))]]),
				sid("parent"),
			),
		).toBeUndefined();
	});

	it("ignores a descendant status without an alert and an unrelated session", () => {
		const statuses = new Map([
			[sid("child"), status(undefined)],
			[sid("grandchild"), status(pending("plan-review"))],
			[sid("stranger"), status(pending("question"))],
		]);
		expect(
			subagentPendingInteraction(
				byId(
					parent,
					child,
					["grandchild", { origin: "subagent", parentId: sid("child") }],
					["stranger", { running: false }],
				),
				statuses,
				sid("parent"),
			),
		).toBeUndefined();
	});
});

describe("SESSION_ACTIVITY_CSS", () => {
	it("paints every state and respects reduced motion", () => {
		for (const state of ["active", "review", "alert", "todo", "done"]) {
			expect(SESSION_ACTIVITY_CSS).toContain(`.dsh-activity-dot.is-${state}`);
		}
		expect(SESSION_ACTIVITY_CSS).toContain(
			"@media (prefers-reduced-motion: reduce)",
		);
	});
});
