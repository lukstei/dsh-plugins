import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type {
	SessionStatus,
	SessionStatusSnapshot,
} from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import {
	compareKanbanSessionPriority,
	deriveKanbanBoard,
	getKanbanSessionTitle,
	getSessionTurnStart,
	getStoredKanbanWorkspace,
	groupSessionsByWorkspace,
	isKanbanTransitionAllowed,
	isSessionInWorkspace,
	isSessionRelevantToSidebar,
	isSessionVisibleInKanban,
	resolveKanbanStartSession,
	setStoredKanbanWorkspace,
	shouldSeedKanbanDraft,
	sortKanbanSearchHits,
} from "../src/client/store.ts";
import {
	type KanbanLane,
	type KanbanRecord,
	ONE_WEEK_MS,
} from "../src/types.ts";

function mockSession(
	id: string,
	running: boolean,
	blank: boolean,
	cwd?: string,
): SessionSummary {
	return {
		id: id as SessionId,
		displayTitle: `Session ${id}`,
		running,
		blank,
		cwd,
		updatedAt: 1000,
		retainedBy: {},
	};
}

describe("isSessionRelevantToSidebar", () => {
	const s1 = "s1" as SessionId;
	const s2 = "s2" as SessionId;

	it("returns true for the active session", () => {
		expect(
			isSessionRelevantToSidebar(s1, undefined, { activeSessionId: s1 }),
		).toBe(true);
		expect(
			isSessionRelevantToSidebar(
				s1,
				{ running: false, retainedBy: { mainView: 1 } },
				{},
			),
		).toBe(true);
	});

	it("returns true for running sessions or subagents", () => {
		expect(
			isSessionRelevantToSidebar(s1, { running: true, retainedBy: {} }, {}),
		).toBe(true);
		const statusSnapshot = new Map([
			[s1, { running: true }],
		]) as unknown as SessionStatusSnapshot;
		expect(
			isSessionRelevantToSidebar(s1, undefined, {
				sessionStatus: statusSnapshot,
			}),
		).toBe(true);
		expect(
			isSessionRelevantToSidebar(s1, undefined, {
				activeSubagentParentIds: new Set([s1]),
			}),
		).toBe(true);
	});

	it("returns true for sessions with pending interactions", () => {
		const statusSnapshot = new Map([
			[
				s1,
				{ running: false, pendingInteraction: { kind: "question" as const } },
			],
		]) as unknown as SessionStatusSnapshot;
		expect(
			isSessionRelevantToSidebar(s1, undefined, {
				sessionStatus: statusSnapshot,
			}),
		).toBe(true);
	});

	it("returns true for the session the workspace shows", () => {
		expect(
			isSessionRelevantToSidebar(s1, undefined, {
				shownSessionId: s1,
			}),
		).toBe(true);
	});

	it("returns false for idle non-sidebar sessions", () => {
		expect(
			isSessionRelevantToSidebar(
				s1,
				{ running: false, retainedBy: {} },
				{
					activeSessionId: s2,
					shownSessionId: s2,
				},
			),
		).toBe(false);
	});
});

describe("isSessionVisibleInKanban", () => {
	const now = 1_000_000_000;

	it("filters out sessions not initialized with the plugin", () => {
		expect(isSessionVisibleInKanban(undefined, undefined, now)).toBe(false);
		expect(isSessionVisibleInKanban(null, undefined, now)).toBe(false);
	});

	it("includes active sessions without doneAt", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 1000,
		};
		expect(isSessionVisibleInKanban(record, undefined, now)).toBe(true);
		expect(isSessionVisibleInKanban(record, { blank: false }, now)).toBe(true);
	});

	it("filters out unstarted blank sessions without prompt or hold state", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 1000,
		};
		expect(isSessionVisibleInKanban(record, { blank: true }, now)).toBe(false);
	});

	it("includes unstarted blank sessions with a prepared prompt", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 1000,
			prompt: "Prepared task prompt",
		};
		expect(isSessionVisibleInKanban(record, { blank: true }, now)).toBe(true);
	});

	it("includes unstarted blank sessions that are held", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 1000,
			heldAt: now - 500,
		};
		expect(isSessionVisibleInKanban(record, { blank: true }, now)).toBe(true);
	});

	it("includes sessions marked done within 7 days", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 2000,
			doneAt: now - (ONE_WEEK_MS - 1000),
		};
		expect(isSessionVisibleInKanban(record, undefined, now)).toBe(true);
	});

	it("filters out sessions marked done more than 7 days ago", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 2000,
			doneAt: now - (ONE_WEEK_MS + 1000),
		};
		expect(isSessionVisibleInKanban(record, undefined, now)).toBe(false);
	});

	it("retains pinned sessions in done lane even if older than 7 days", () => {
		const record: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: now - 2000,
			doneAt: now - (ONE_WEEK_MS + 5000),
			pinnedAt: now - 1000,
		};
		expect(isSessionVisibleInKanban(record, undefined, now)).toBe(true);
	});
});

describe("isSessionInWorkspace", () => {
	it("returns true if session id is in workspace.sessionIds", () => {
		const session = { id: "s1" as SessionId, cwd: "/path/a" };
		const workspace = { sessionIds: ["s1" as SessionId], path: "/path/b" };
		expect(isSessionInWorkspace(session, workspace)).toBe(true);
	});

	it("returns true if session cwd equals workspace path", () => {
		const session = { id: "s1" as SessionId, cwd: "/path/match" };
		const workspace = { sessionIds: [], path: "/path/match" };
		expect(isSessionInWorkspace(session, workspace)).toBe(true);
	});

	it("returns false if neither id nor cwd match", () => {
		const session = { id: "s1" as SessionId, cwd: "/path/a" };
		const workspace = { sessionIds: ["s2" as SessionId], path: "/path/b" };
		expect(isSessionInWorkspace(session, workspace)).toBe(false);
	});
});

describe("workspace order", () => {
	it("keeps the registry order and lists the flat sidebar in group order", () => {
		const workspaces = ["w1", "w2"].map((id) => ({
			workspaceId: id as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			sessionIds: [],
			path: `/${id}`,
			title: id,
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		}));
		const managed = (id: string, cwd: string, updatedAt: number) => ({
			...mockSession(id, false, false, cwd),
			updatedAt,
			projectionValues: {
				kanban: { links: [], sessionId: id as SessionId, createdAt: 1 },
			},
		});
		const sessions = [
			managed("s-old", "/w1", 100),
			{ ...managed("s-running", "/w2", 900), running: true },
			managed("s-new", "/w1", 500),
		];

		const board = deriveKanbanBoard(
			{
				ids: sessions.map((s) => s.id),
				byId: Object.fromEntries(sessions.map((s) => [s.id, s])),
			},
			workspaces,
		);

		expect({
			workspaces: board.workspaces.map((w) => w.workspaceId),
			groups: board.workspaceGroups.map((g) => g.sessions.map((s) => s.id)),
			sidebar: board.sidebarSessions.map((s) => s.id),
		}).toEqual({
			workspaces: ["w1", "w2"],
			groups: [["s-new", "s-old"], ["s-running"]],
			sidebar: ["s-new", "s-old", "s-running"],
		});
	});
});

describe("compareKanbanSessionPriority", () => {
	const s1 = mockSession("s1", false, false);
	const s2 = mockSession("s2", true, false);
	const s3 = mockSession("s3", false, false);

	it("prioritizes sessions with alerts above all others", () => {
		const alertMap = new Map([["s1" as SessionId, "question" as const]]);
		expect(compareKanbanSessionPriority(s1, s2, alertMap)).toBe(-1);
		expect(compareKanbanSessionPriority(s2, s1, alertMap)).toBe(1);
	});

	it("prioritizes running sessions above idle sessions when neither has an alert", () => {
		expect(compareKanbanSessionPriority(s2, s3)).toBe(-1);
		expect(compareKanbanSessionPriority(s3, s2)).toBe(1);
	});

	it("falls back to newest turn start when priority tiers are equal", () => {
		const sRecent = { ...s1, updatedAt: 500 };
		const sOld = { ...s3, updatedAt: 100 };
		expect(compareKanbanSessionPriority(sRecent, sOld)).toBe(-400);
	});

	it("breaks equal turn starts by session id so the order never depends on the input array", () => {
		const sA = { ...s1, updatedAt: 500 };
		const sB = { ...s3, updatedAt: 500 };
		expect(compareKanbanSessionPriority(sA, sB)).toBe(-1);
		expect(compareKanbanSessionPriority(sB, sA)).toBe(1);
	});
});

describe("deriveKanbanBoard", () => {
	const now = 1_000_000_000;

	it.each([
		[true, false, false, false, "active"],
		[false, true, false, false, "active"],
		[false, false, true, false, "active"],
		[false, false, false, true, "review"],
		[true, true, true, true, "review"],
		[false, false, false, false, "todo"],
	] as const)(
		"resolves recordless runtime state without board membership (%s, %s, %s, %s)",
		(running, statusRunning, subagentRunning, pending, lane) => {
			const parent = mockSession("parent", running, false);
			const child: SessionSummary = {
				...mockSession("child", subagentRunning, false),
				origin: "subagent",
				parentId: parent.id,
			};
			const status: SessionStatusSnapshot = new Map([
				[
					parent.id,
					{
						running: statusRunning,
						completionUnread: false,
						completionFailed: false,
						pendingInteraction: pending
							? { kind: "approval", key: "approval", sessionId: parent.id }
							: undefined,
					},
				],
			]);
			const board = deriveKanbanBoard(
				{
					ids: [parent.id, child.id],
					byId: { [parent.id]: parent, [child.id]: child },
				},
				[],
				status,
				now,
			);
			expect(board.getLane(parent.id)).toBe(lane);
			expect(board.getAlert(parent.id)).toBe(
				pending ? "permission" : undefined,
			);
			expect({
				partition: board.partition(),
				sidebar: board.sidebarSessions,
				groups: board.workspaceGroups,
				totals: board.totalCounts,
				workspaceCounts: board.workspaceCounts,
			}).toMatchInlineSnapshot(`
				{
				  "groups": [],
				  "partition": {
				    "active": [],
				    "done": [],
				    "review": [],
				    "todo": [],
				  },
				  "sidebar": [],
				  "totals": {
				    "alerts": 0,
				    "inReview": 0,
				    "running": 0,
				  },
				  "workspaceCounts": Map {},
				}
			`);
		},
	);

	it("shows a nested subagent's request on the session that delegated it", () => {
		const parent: SessionSummary = {
			...mockSession("parent", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "parent" as SessionId,
					createdAt: now,
				},
			},
		};
		const child: SessionSummary = {
			...mockSession("child", false, false),
			origin: "subagent",
			parentId: parent.id,
		};
		const grandchild: SessionSummary = {
			...mockSession("grandchild", true, false),
			origin: "subagent",
			parentId: child.id,
		};
		const board = deriveKanbanBoard(
			{
				ids: [parent.id, child.id, grandchild.id],
				byId: {
					[parent.id]: parent,
					[child.id]: child,
					[grandchild.id]: grandchild,
				},
			},
			[],
			new Map([
				[
					grandchild.id,
					{
						running: true,
						completionUnread: false,
						completionFailed: false,
						pendingInteraction: {
							kind: "approval",
							key: "approval",
							sessionId: grandchild.id,
						},
					},
				],
			]),
			now,
		);

		expect(board.getAlert(parent.id)).toBe("permission");
		expect(board.getLane(parent.id)).toBe("review");
		expect(board.totalCounts.alerts).toBe(1);
		expect(board.getAlert(grandchild.id)).toBe("permission");
		// the subagent in the middle of the chain waits on it too
		expect(board.getAlert(child.id)).toBe("permission");
	});

	it("partitions sessions into appropriate lanes", () => {
		const s1 = {
			...mockSession("s1", false, true),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s1" as SessionId,
					createdAt: now,
					prompt: "Task 1",
				},
			},
		};
		const s2 = {
			...mockSession("s2", true, false),
			projectionValues: {
				kanban: { links: [], sessionId: "s2" as SessionId, createdAt: now },
			},
		};
		const s3 = {
			...mockSession("s3", false, false),
			projectionValues: {
				kanban: { links: [], sessionId: "s3" as SessionId, createdAt: now },
			},
		};
		const s4 = {
			...mockSession("s4", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s4" as SessionId,
					createdAt: now,
					doneAt: now,
				},
			},
		};
		const s5 = mockSession("s5", false, false); // unmanaged (no kanban projection)

		const board = deriveKanbanBoard(
			{
				ids: [
					"s1" as SessionId,
					"s2" as SessionId,
					"s3" as SessionId,
					"s4" as SessionId,
					"s5" as SessionId,
				],
				byId: { s1, s2, s3, s4, s5 } as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);

		const partitioned = board.partition();
		expect(partitioned.todo.map((s) => s.id)).toEqual(["s1"]);
		expect(partitioned.active.map((s) => s.id)).toEqual(["s2"]);
		expect(partitioned.review.map((s) => s.id)).toEqual(["s3"]);
		expect(partitioned.done.map((s) => s.id)).toEqual(["s4"]);
	});

	it("filters out unstarted blank sessions without prompt from todo lane", () => {
		const sEmpty = {
			...mockSession("s-empty", false, true),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-empty" as SessionId,
					createdAt: now,
				},
			},
		};
		const board = deriveKanbanBoard(
			{
				ids: ["s-empty" as SessionId],
				byId: { "s-empty": sEmpty } as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);
		const partitioned = board.partition();
		expect(partitioned.todo).toEqual([]);
		expect(partitioned.active).toEqual([]);
		expect(partitioned.review).toEqual([]);
		expect(partitioned.done).toEqual([]);
	});

	it("routes active session to review lane when pending interaction is true", () => {
		const sActiveQuestion = {
			...mockSession("active-q", true, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "active-q" as SessionId,
					createdAt: now,
				},
			},
		};
		const status = new Map([
			[
				"active-q" as SessionId,
				{
					running: true,
					pendingInteraction: {} as never,
					completionUnread: false,
					completionFailed: false,
				},
			],
		]);
		const board = deriveKanbanBoard(
			{
				ids: ["active-q" as SessionId],
				byId: { "active-q": sActiveQuestion } as Record<
					SessionId,
					SessionSummary
				>,
			},
			[],
			status,
			now,
		);
		const partitioned = board.partition();
		expect(partitioned.active).toHaveLength(0);
		expect(partitioned.review.map((s) => s.id)).toEqual(["active-q"]);
		expect(board.getLane("active-q" as SessionId)).toBe("review");
	});

	it("routes session with active subagent to active lane", () => {
		const parent = {
			...mockSession("parent-1", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "parent-1" as SessionId,
					createdAt: now,
				},
			},
		};
		const subagent: SessionSummary = {
			...mockSession("subagent-1", true, false),
			parentId: "parent-1" as SessionId,
			origin: "subagent",
		};
		const board = deriveKanbanBoard(
			{
				ids: ["parent-1" as SessionId],
				byId: {
					"parent-1": parent,
					"subagent-1": subagent,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);
		const partitioned = board.partition();
		expect(partitioned.active.map((s) => s.id)).toEqual(["parent-1"]);
		expect(partitioned.review).toHaveLength(0);
		expect(board.getLane("parent-1" as SessionId)).toBe("active");
	});

	it("keeps parent in active lane when an unretained subagent reports running via sessionStatus", () => {
		const parent: SessionSummary = {
			...mockSession("parent-1", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "parent-1" as SessionId,
					createdAt: now,
				},
			},
		};
		// Catalog-only subagent rows report running: false when unretained on the client.
		const subagent: SessionSummary = {
			...mockSession("subagent-1", false, false),
			parentId: "parent-1" as SessionId,
			origin: "subagent",
		};
		const statuses = new Map<SessionId, SessionStatus>([
			[
				"subagent-1" as SessionId,
				{
					running: true,
					pendingInteraction: undefined,
					completionUnread: false,
					completionFailed: false,
				},
			],
		]);
		const board = deriveKanbanBoard(
			{
				ids: ["parent-1" as SessionId],
				byId: {
					"parent-1": parent,
					"subagent-1": subagent,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			statuses,
			now,
		);
		expect(board.getLane("parent-1" as SessionId)).toBe("active");
		expect(board.liveSessionIds.has("parent-1" as SessionId)).toBe(true);
		expect(board.totalCounts.running).toBe(1);
		expect(board.totalCounts.inReview).toBe(0);
	});

	it("keeps root session in active lane when a nested grandchild subagent is running", () => {
		const root: SessionSummary = {
			...mockSession("root-1", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "root-1" as SessionId,
					createdAt: now,
				},
			},
		};
		const child: SessionSummary = {
			...mockSession("child-1", false, false),
			parentId: "root-1" as SessionId,
			origin: "subagent",
		};
		const grandchild: SessionSummary = {
			...mockSession("grandchild-1", false, false),
			parentId: "child-1" as SessionId,
			origin: "subagent",
		};
		const statuses = new Map<SessionId, SessionStatus>([
			[
				"grandchild-1" as SessionId,
				{
					running: true,
					pendingInteraction: undefined,
					completionUnread: false,
					completionFailed: false,
				},
			],
		]);
		const board = deriveKanbanBoard(
			{
				ids: ["root-1" as SessionId],
				byId: {
					"root-1": root,
					"child-1": child,
					"grandchild-1": grandchild,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			statuses,
			now,
		);
		expect(board.getLane("root-1" as SessionId)).toBe("active");
		expect(board.totalCounts.running).toBe(1);
		expect(board.totalCounts.inReview).toBe(0);
	});

	it("sorts cards in lanes descending by last activity (updatedAt)", () => {
		const sOld = {
			...mockSession("s-old", false, true),
			updatedAt: 100,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-old" as SessionId,
					createdAt: now,
					prompt: "Old prompt",
				},
			},
		};
		const sRecent = {
			...mockSession("s-recent", false, true),
			updatedAt: 500,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-recent" as SessionId,
					createdAt: now,
					prompt: "Recent prompt",
				},
			},
		};
		const sNewest = {
			...mockSession("s-newest", false, true),
			updatedAt: 900,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-newest" as SessionId,
					createdAt: now,
					prompt: "Newest prompt",
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: [
					"s-old" as SessionId,
					"s-newest" as SessionId,
					"s-recent" as SessionId,
				],
				byId: {
					"s-old": sOld,
					"s-recent": sRecent,
					"s-newest": sNewest,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);

		const partitioned = board.partition();
		expect(partitioned.todo.map((s) => s.id)).toEqual([
			"s-newest",
			"s-recent",
			"s-old",
		]);
	});

	it("sorts cards by turn start when session.updatedAt is stale", () => {
		const sStaleUpdatedRecentActivity = {
			...mockSession("s-stale", false, true),
			updatedAt: 100, // stale updatedAt from old prompt
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-stale" as SessionId,
					createdAt: now,
					lastTurnStartedAt: 2000, // scheduled turn started without a user prompt
					prompt: "Scheduled run prompt",
				},
			},
		};
		const sOrdinary = {
			...mockSession("s-ordinary", false, true),
			updatedAt: 500,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-ordinary" as SessionId,
					createdAt: now,
					prompt: "Ordinary prompt",
				},
			},
		};

		expect(getSessionTurnStart(sStaleUpdatedRecentActivity)).toBe(2000);
		expect(getSessionTurnStart(sOrdinary)).toBe(500);

		const board = deriveKanbanBoard(
			{
				ids: ["s-ordinary" as SessionId, "s-stale" as SessionId],
				byId: {
					"s-stale": sStaleUpdatedRecentActivity,
					"s-ordinary": sOrdinary,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);

		const partitioned = board.partition();
		expect(partitioned.todo.map((s) => s.id)).toEqual([
			"s-stale",
			"s-ordinary",
		]);
	});

	it("keeps running sessions in turn-start order while their turns end", () => {
		const running = (id: string, startedAt: number, endedAt: number) => ({
			...mockSession(id, true, false),
			updatedAt: startedAt,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: id as SessionId,
					createdAt: startedAt,
					lastTurnStartedAt: startedAt,
					lastTurnEndedAt: endedAt,
				},
			},
		});
		const ids = ["s-a" as SessionId, "s-b" as SessionId];
		const derive = (aEnd: number, bEnd: number) =>
			deriveKanbanBoard(
				{
					ids,
					byId: {
						"s-a": running("s-a", 100, aEnd),
						"s-b": running("s-b", 200, bEnd),
					} as Record<SessionId, SessionSummary>,
				},
				[],
				undefined,
				now,
			).sidebarSessions.map((session) => session.id);

		// s-b's turn started later, so it leads; a later turn end moves neither row.
		expect(derive(150, 250)).toEqual(["s-b", "s-a"]);
		expect(derive(9000, 8000)).toEqual(["s-b", "s-a"]);
	});

	it("places pinned sessions in done lane at top regardless of age and recency", () => {
		const sDoneOldPinned = {
			...mockSession("s-done-pinned", false, false),
			updatedAt: 100,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-done-pinned" as SessionId,
					createdAt: now - (ONE_WEEK_MS + 100_000),
					doneAt: now - (ONE_WEEK_MS + 50_000),
					pinnedAt: 200,
				},
			},
		};
		const sDoneRecentUnpinned = {
			...mockSession("s-done-unpinned", false, false),
			updatedAt: 900,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-done-unpinned" as SessionId,
					createdAt: now - 1000,
					doneAt: now - 500,
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: ["s-done-unpinned" as SessionId, "s-done-pinned" as SessionId],
				byId: {
					"s-done-pinned": sDoneOldPinned,
					"s-done-unpinned": sDoneRecentUnpinned,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);

		const partitioned = board.partition();
		expect(partitioned.done.map((s) => s.id)).toEqual([
			"s-done-pinned",
			"s-done-unpinned",
		]);
	});

	it("sorts multiple pinned done sessions by pinnedAt descending", () => {
		const sPin1 = {
			...mockSession("s-pin-1", false, false),
			updatedAt: 500,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-pin-1" as SessionId,
					createdAt: now,
					doneAt: now,
					pinnedAt: 1000,
				},
			},
		};
		const sPin2 = {
			...mockSession("s-pin-2", false, false),
			updatedAt: 200,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-pin-2" as SessionId,
					createdAt: now,
					doneAt: now,
					pinnedAt: 2000,
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: ["s-pin-1" as SessionId, "s-pin-2" as SessionId],
				byId: {
					"s-pin-1": sPin1,
					"s-pin-2": sPin2,
				} as Record<SessionId, SessionSummary>,
			},
			[],
			undefined,
			now,
		);

		const partitioned = board.partition();
		expect(partitioned.done.map((s) => s.id)).toEqual(["s-pin-2", "s-pin-1"]);
	});

	it("partitions by workspace and ungrouped correctly", () => {
		const ws1 = {
			workspaceId: "w1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			title: "Workspace 1",
			path: "/dev/project-1",
			sessionIds: ["s1" as SessionId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		};
		const s1 = {
			...mockSession("s1", false, false, "/dev/project-1"),
			projectionValues: {
				kanban: { links: [], sessionId: "s1" as SessionId, createdAt: now },
			},
		};
		const sUngrouped = {
			...mockSession("s-ungrouped", false, false, "/dev/other"),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-ungrouped" as SessionId,
					createdAt: now,
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: ["s1" as SessionId, "s-ungrouped" as SessionId],
				byId: { s1, "s-ungrouped": sUngrouped } as Record<
					SessionId,
					SessionSummary
				>,
			},
			[ws1],
			undefined,
			now,
		);

		expect(
			board.partition("w1" as WorkspaceId).review.map((s) => s.id),
		).toEqual(["s1"]);
		expect(board.partition("ungrouped").review.map((s) => s.id)).toEqual([
			"s-ungrouped",
		]);
	});

	it("computes workspace counts and total counts accurately", () => {
		const ws1 = {
			workspaceId: "ws-1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path: "/repo-1",
			title: "Repo 1",
			sessionIds: ["s-active-1" as SessionId, "s-review-1" as SessionId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		};
		const ws2 = {
			workspaceId: "ws-2" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path: "/repo-2",
			title: "Repo 2",
			sessionIds: ["s-active-2" as SessionId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		};

		const sActive1 = {
			...mockSession("s-active-1", true, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-active-1" as SessionId,
					createdAt: now,
				},
			},
		};
		const sActive2 = {
			...mockSession("s-active-2", true, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-active-2" as SessionId,
					createdAt: now,
				},
			},
		};
		const sReview1 = {
			...mockSession("s-review-1", false, false),
			updatedAt: now,
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-review-1" as SessionId,
					createdAt: now,
				},
			},
		};
		const sDone = {
			...mockSession("s-done", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-done" as SessionId,
					createdAt: now,
					doneAt: now,
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: [
					"s-active-1" as SessionId,
					"s-active-2" as SessionId,
					"s-review-1" as SessionId,
					"s-done" as SessionId,
				],
				byId: {
					"s-active-1": sActive1,
					"s-active-2": sActive2,
					"s-review-1": sReview1,
					"s-done": sDone,
				} as Record<SessionId, SessionSummary>,
			},
			[ws1, ws2],
			undefined,
			now,
		);

		expect(board.workspaceCounts.get("ws-1" as WorkspaceId)).toEqual({
			running: 1,
			inReview: 1,
			alerts: 0,
		});
		expect(board.workspaceCounts.get("ws-2" as WorkspaceId)).toEqual({
			running: 1,
			inReview: 0,
			alerts: 0,
		});
		expect(board.totalCounts).toEqual({
			running: 2,
			inReview: 1,
			alerts: 0,
		});
	});

	it("does not double-count alert sessions as inReview in workspaceCounts and totalCounts", () => {
		const ws = {
			workspaceId: "ws-1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path: "/repo",
			title: "Repo",
			sessionIds: ["s-alert" as SessionId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		};
		const sAlert = {
			...mockSession("s-alert", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-alert" as SessionId,
					createdAt: now,
				},
			},
		};
		const status = new Map([
			[
				"s-alert" as SessionId,
				{
					running: false,
					pendingInteraction: {
						key: "q-1",
						kind: "question",
						sessionId: "s-alert" as SessionId,
					},
					completionUnread: false,
					completionFailed: false,
				},
			],
		]);
		const board = deriveKanbanBoard(
			{
				ids: ["s-alert" as SessionId],
				byId: { "s-alert": sAlert } as Record<SessionId, SessionSummary>,
			},
			[ws],
			status,
			now,
		);
		expect(board.workspaceCounts.get("ws-1" as WorkspaceId)).toEqual({
			running: 0,
			inReview: 0,
			alerts: 1,
		});
		expect(board.totalCounts).toEqual({
			running: 0,
			inReview: 0,
			alerts: 1,
		});
	});

	it("identifies activeSessionId from mainView retention", () => {
		const s1 = mockSession("s1", false, false);
		const sMain = {
			...mockSession("s-main", false, false),
			retainedBy: { mainView: 1 },
		};

		const board = deriveKanbanBoard(
			{
				ids: ["s1" as SessionId, "s-main" as SessionId],
				byId: { s1, "s-main": sMain } as Record<SessionId, SessionSummary>,
			},
			[],
		);

		expect(board.activeSessionId).toBe("s-main");
	});

	it("keeps the shown session in sidebarSessions even past the done TTL", () => {
		const ws = {
			workspaceId: "ws-1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path: "/repo",
			title: "Repo",
			sessionIds: ["s-active" as SessionId, "s-done" as SessionId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		};
		const sActive = {
			...mockSession("s-active", true, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-active" as SessionId,
					createdAt: now,
				},
			},
		};
		const sDone = {
			...mockSession("s-done", false, false),
			projectionValues: {
				kanban: {
					links: [],
					sessionId: "s-done" as SessionId,
					createdAt: now - 2 * ONE_WEEK_MS,
					doneAt: now - 2 * ONE_WEEK_MS,
				},
			},
		};

		const board = deriveKanbanBoard(
			{
				ids: ["s-active" as SessionId, "s-done" as SessionId],
				byId: {
					"s-active": sActive,
					"s-done": sDone,
				} as Record<SessionId, SessionSummary>,
			},
			[ws],
			undefined,
			now,
			new Map([["s-done" as SessionId, now]]),
		);

		expect(board.sidebarSessions.map((session) => session.id)).toEqual([
			"s-active",
			"s-done",
		]);
		expect(board.workspaceGroups[0]?.sessions.map((s) => s.id)).toEqual([
			"s-active",
			"s-done",
		]);
		// TTL still hides the expired session from the board lanes.
		expect(board.partition().done).toEqual([]);
		expect(board.totalCounts.running).toBe(1);
	});

	it("counts only board sessions as live, not a running unmanaged one", () => {
		const id = "s-unmanaged" as SessionId;
		const board = deriveKanbanBoard(
			{
				ids: [id],
				byId: {
					[id]: {
						id,
						displayTitle: "Unmanaged",
						running: true,
						blank: false,
						updatedAt: 1000,
						retainedBy: {},
						projectionValues: {},
					},
				},
			},
			[],
			undefined,
			2000,
			new Map([[id, 2000]]),
		);

		expect(board.liveSessionIds.has(id)).toBe(false);
		expect(board.sidebarSessions.map((session) => session.id)).toEqual([id]);
	});

	it("lists an explicitly opened session that has no kanban record", () => {
		const sUnmanaged = mockSession("s-unmanaged", false, false);

		const board = deriveKanbanBoard(
			{
				ids: ["s-unmanaged" as SessionId],
				byId: { "s-unmanaged": sUnmanaged } as Record<
					SessionId,
					SessionSummary
				>,
			},
			[],
			undefined,
			now,
			new Map([["s-unmanaged" as SessionId, now]]),
		);

		expect(board.sidebarSessions.map((session) => session.id)).toEqual([
			"s-unmanaged",
		]);
	});
});

describe("isKanbanTransitionAllowed", () => {
	const allLanes: KanbanLane[] = ["todo", "active", "review", "done"];

	it("allows stopped-state movement and only starts tasks from todo", () => {
		expect(
			allLanes.map((source) =>
				allLanes.map((target) => isKanbanTransitionAllowed(source, target)),
			),
		).toEqual([
			[false, true, true, true],
			[false, false, false, false],
			[true, false, false, true],
			[true, false, true, false],
		]);
	});
});

describe("shouldSeedKanbanDraft", () => {
	const baseRecord: KanbanRecord = {
		links: [],
		sessionId: "s1" as SessionId,
		createdAt: 1000,
		prompt: "Implement user authentication",
	};

	it("seeds when session is unstarted, blank, not running, and has a prompt", () => {
		expect(
			shouldSeedKanbanDraft({ running: false, blank: true }, baseRecord),
		).toBe(true);
	});

	it("does not seed when session is currently running", () => {
		// edge case: DSH keeps blank: true during the first executing turn
		expect(
			shouldSeedKanbanDraft({ running: true, blank: true }, baseRecord),
		).toBe(false);
	});

	it("does not seed when isRunning parameter is true", () => {
		expect(
			shouldSeedKanbanDraft({ running: false, blank: true }, baseRecord, true),
		).toBe(false);
	});

	it("does not seed when session is not blank", () => {
		expect(
			shouldSeedKanbanDraft({ running: false, blank: false }, baseRecord),
		).toBe(false);
	});

	it("does not seed when session is done", () => {
		const doneRecord: KanbanRecord = {
			...baseRecord,
			doneAt: 2000,
		};
		expect(
			shouldSeedKanbanDraft({ running: false, blank: true }, doneRecord),
		).toBe(false);
	});

	it("does not seed when record has no prompt", () => {
		const promptlessRecord: KanbanRecord = {
			links: [],
			sessionId: "s1" as SessionId,
			createdAt: 1000,
		};
		expect(
			shouldSeedKanbanDraft({ running: false, blank: true }, promptlessRecord),
		).toBe(false);
	});

	it("does not seed when session or record is undefined", () => {
		expect(shouldSeedKanbanDraft(undefined, baseRecord)).toBe(false);
		expect(
			shouldSeedKanbanDraft({ running: false, blank: true }, undefined),
		).toBe(false);
	});
});

describe("groupSessionsByWorkspace", () => {
	it("groups sessions by workspace path and includes unclaimed sessions under ungrouped", () => {
		const ws1 = {
			workspaceId: "w1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			title: "Workspace 1",
			path: "/dev/project-1",
			sessionIds: ["s1" as SessionId],
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-02T00:00:00.000Z",
		};
		const ws2 = {
			workspaceId: "w2" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			title: "Workspace 2",
			path: "/dev/project-2",
			sessionIds: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-02T00:00:00.000Z",
		};

		const s1 = {
			...mockSession("s1", false, false, "/dev/project-1"),
			updatedAt: 100,
		};
		const s2 = {
			...mockSession("s2", true, false, "/dev/project-2"),
			updatedAt: 200,
		};
		const s3 = {
			...mockSession("s3", false, false, "/dev/project-1"),
			updatedAt: 300,
		};
		const sUnclaimed = {
			...mockSession("s4", false, false, "/dev/other"),
			updatedAt: 50,
		};

		const groups = groupSessionsByWorkspace(
			[ws1, ws2],
			[s1, s2, s3, sUnclaimed],
		);

		expect(groups).toHaveLength(3);
		// ws1 contains s3 (updatedAt: 300) then s1 (updatedAt: 100)
		expect(groups[0].workspaceId).toBe("w1");
		expect(groups[0].sessions.map((s) => s.id)).toEqual(["s3", "s1"]);

		// ws2 contains s2 via cwd matching
		expect(groups[1].workspaceId).toBe("w2");
		expect(groups[1].sessions.map((s) => s.id)).toEqual(["s2"]);

		// ungrouped contains sUnclaimed
		expect(groups[2].workspaceId).toBe("ungrouped");
		expect(groups[2].sessions.map((s) => s.id)).toEqual(["s4"]);
	});

	it("does not create ungrouped section if all sessions are claimed", () => {
		const ws = {
			workspaceId: "w1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			title: "Project",
			path: "/dev/project",
			sessionIds: ["s1" as SessionId],
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-02T00:00:00.000Z",
		};
		const s1 = mockSession("s1", false, false);
		const groups = groupSessionsByWorkspace([ws], [s1]);
		expect(groups).toHaveLength(1);
		expect(groups[0].workspaceId).toBe("w1");
	});
});

describe("getStoredKanbanWorkspace and setStoredKanbanWorkspace", () => {
	it("reads and writes workspace ID to storage", () => {
		const storage = new Map<string, string>();
		const mockStorage = {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
			removeItem: (key: string) => storage.delete(key),
			clear: () => storage.clear(),
			key: () => null,
			length: 0,
		} as Storage;

		const originalStorage = globalThis.localStorage;
		try {
			globalThis.localStorage = mockStorage;
			expect(getStoredKanbanWorkspace()).toBe(null);
			setStoredKanbanWorkspace("ws-test-123");
			expect(getStoredKanbanWorkspace()).toBe("ws-test-123");
		} finally {
			globalThis.localStorage = originalStorage;
		}
	});
});

describe("getKanbanSessionTitle", () => {
	it("returns explicit session title when present", () => {
		const session = {
			title: "Refactor login workflow",
			blank: false,
			displayTitle: "dsh-plugins",
			cwd: "/Users/dev/dsh-plugins",
		};
		expect(getKanbanSessionTitle(session, "dsh-plugins")).toBe(
			"Refactor login workflow",
		);
	});

	it("returns 'New Session' when session is blank", () => {
		const session = {
			title: undefined,
			blank: true,
			displayTitle: "dsh-plugins",
			cwd: "/Users/dev/dsh-plugins",
		};
		expect(getKanbanSessionTitle(session, "dsh-plugins")).toBe("New Session");
		expect(getKanbanSessionTitle(session)).toBe("New Session");
	});

	it("returns 'Untitled session' when title is unset and displayTitle equals workspace/cwd title", () => {
		const session = {
			title: undefined,
			blank: false,
			displayTitle: "dsh-plugins",
			cwd: "/Users/dev/dsh-plugins",
		};
		expect(getKanbanSessionTitle(session, "dsh-plugins")).toBe(
			"Untitled session",
		);
		expect(getKanbanSessionTitle(session)).toBe("Untitled session");
	});

	it("returns 'Untitled session' when displayTitle is 'Untitled Task' or empty", () => {
		const session1 = {
			title: undefined,
			blank: false,
			displayTitle: "Untitled Task",
		};
		const session2 = {
			title: undefined,
			blank: false,
			displayTitle: "",
		};
		expect(getKanbanSessionTitle(session1)).toBe("Untitled session");
		expect(getKanbanSessionTitle(session2)).toBe("Untitled session");
	});

	it("preserves explicit custom displayTitle when different from workspace fallback", () => {
		const session = {
			title: undefined,
			blank: false,
			displayTitle: "Task active",
			cwd: "/Users/dev/dsh-plugins",
		};
		expect(getKanbanSessionTitle(session, "Repo")).toBe("Task active");
	});
});

describe("resolveKanbanStartSession", () => {
	const ws1 = {
		workspaceId: "ws-1" as WorkspaceId,
		defaultEnvironmentId: "env-local" as WorkspaceView["defaultEnvironmentId"],
		path: "/ws-1",
		sessionIds: ["s-blank", "s-active"] as SessionId[],
		title: "Workspace 1",
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-02T00:00:00Z",
	};
	const ws2 = {
		workspaceId: "ws-2" as WorkspaceId,
		defaultEnvironmentId: "env-local" as WorkspaceView["defaultEnvironmentId"],
		path: "/ws-2",
		sessionIds: ["s-recent"] as SessionId[],
		title: "Workspace 2",
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-03T00:00:00Z",
	};
	const sBlank: SessionSummary = {
		...mockSession("s-blank", false, true, "/ws-1"),
		updatedAt: 1000,
		projectionValues: {
			kanban: { createdAt: 1000, links: [], sessionId: "s-blank" as SessionId },
		},
	};
	const sActive: SessionSummary = {
		...mockSession("s-active", false, false, "/ws-1"),
		updatedAt: 2000,
		projectionValues: {
			kanban: {
				createdAt: 2000,
				links: [],
				sessionId: "s-active" as SessionId,
			},
		},
	};
	const sRecent: SessionSummary = {
		...mockSession("s-recent", false, false, "/ws-2"),
		updatedAt: 5000,
	};
	const sessionsById: Record<SessionId, SessionSummary> = {
		[sBlank.id]: sBlank,
		[sActive.id]: sActive,
		[sRecent.id]: sRecent,
	};

	it("passes through when sidebar mode is workspaces or explicit arguments are given", () => {
		expect(
			resolveKanbanStartSession({
				sidebarMode: "workspaces",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sActive.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "passthrough" });

		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: true,
				activePanelId: "kanban",
				activeSessionId: sActive.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "passthrough" });
	});

	it("uses stored Kanban workspace when board panel is open, and falls back to current or first workspace", () => {
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: "kanban",
				activeSessionId: sActive.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: "ws-2",
			}),
		).toEqual({ action: "start", workspaceId: "ws-2" });

		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: "kanban",
				activeSessionId: sActive.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: "ungrouped",
			}),
		).toEqual({ action: "start", workspaceId: undefined });

		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: "kanban",
				activeSessionId: undefined,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: "missing-ws",
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });
	});

	it("resolves current session workspace over stored workspace when viewing a session", () => {
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sActive.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: "ws-2",
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });
	});

	it("skips creation only when currently viewing an unstarted blank Kanban session", () => {
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sBlank.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "skip" });

		// Board open: still creates/opens instead of silently skipping
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: "kanban",
				activeSessionId: sBlank.id,
				sessionsById,
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });

		// Running first turn (blank still true): does not skip
		const runningStatus: SessionStatusSnapshot = new Map<
			SessionId,
			SessionStatus
		>([
			[
				sBlank.id,
				{
					running: true,
					completionUnread: false,
					completionFailed: false,
					pendingInteraction: undefined,
				},
			],
		]);
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sBlank.id,
				sessionsById,
				workspaces: [ws1, ws2],
				sessionStatus: runningStatus,
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });

		// Unmanaged blank session (no kanban projection): does not skip
		const sUnmanaged = mockSession("s-unmanaged", false, true, "/ws-1");
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sUnmanaged.id,
				sessionsById: { ...sessionsById, [sUnmanaged.id]: sUnmanaged },
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });

		// Prepared task with prompt: does not skip
		const sPrepared: SessionSummary = {
			...sBlank,
			id: "s-prepared" as SessionId,
			projectionValues: {
				kanban: {
					createdAt: 1000,
					links: [],
					prompt: "Do something",
					sessionId: "s-prepared" as SessionId,
				},
			},
		};
		expect(
			resolveKanbanStartSession({
				sidebarMode: "kanban",
				hasArgs: false,
				activePanelId: null,
				activeSessionId: sPrepared.id,
				sessionsById: { ...sessionsById, [sPrepared.id]: sPrepared },
				workspaces: [ws1, ws2],
				storedWorkspaceId: null,
			}),
		).toEqual({ action: "start", workspaceId: "ws-1" });
	});
});

describe("sortKanbanSearchHits", () => {
	it("sorts hits newest-turn-first while preserving host ranking on ties", () => {
		const older = { ...mockSession("older", false, false), updatedAt: 100 };
		const newerByTurn: SessionSummary = {
			...mockSession("newer-turn", false, false),
			updatedAt: 200,
			projectionValues: {
				kanban: {
					sessionId: "newer-turn" as SessionId,
					createdAt: 100,
					links: [],
					lastTurnStartedAt: 900,
					lastTurnEndedAt: 5000,
				},
			},
		};
		const tiedFirst = {
			...mockSession("tied-first", false, false),
			updatedAt: 500,
		};
		const tiedSecond = {
			...mockSession("tied-second", false, false),
			updatedAt: 500,
		};

		const sorted = sortKanbanSearchHits([
			{ session: tiedSecond, snippet: "second" },
			{ session: older, snippet: "old" },
			{ session: newerByTurn, snippet: "newest" },
			{ session: tiedFirst, snippet: "first" },
		]);

		expect(sorted.map((hit) => hit.session.id)).toEqual([
			"newer-turn",
			"tied-second",
			"tied-first",
			"older",
		]);
	});
});
