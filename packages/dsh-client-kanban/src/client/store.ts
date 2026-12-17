/** Pure business logic, filtering, and classification for DSH Kanban sessions. */
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import {
	SessionId as asSessionId,
	type SessionId,
} from "@deepseek-ai/dsh-session/types";
import { workspaceTitleOf } from "@deepseek-ai/dsh-util-workspace-path";
import {
	classifySessionLane,
	type SessionAlert,
	sessionAlertOf,
} from "@lukstei/dsh-util/client/session-activity.ts";
import {
	activeSubagentParentIds,
	subagentChain,
} from "@lukstei/dsh-util/hack/subagent-hierarchy";
import { type KanbanLane, type KanbanRecord, ONE_WEEK_MS } from "../types.ts";
import type { SidebarViewMode } from "./sidebar-mode.ts";

/**
 * Purpose: Determine whether a session belongs to the Kanban board and has not expired.
 * Contract:
 * - Inputs: KanbanRecord or null/undefined, optional session summary with blank status and origin, and reference timestamp (defaults to Date.now()).
 * - Outputs: True if session is initialized, not expired in Done (> 7 days), and not an unstarted empty session.
 * - Throws / Errors: Never throws.
 */
export function isSessionVisibleInKanban(
	record: KanbanRecord | null | undefined,
	session?: Pick<SessionSummary, "blank" | "origin">,
	now: number = Date.now(),
): boolean {
	if (!record) return false;
	// edge case: a forked subagent inherits its parent's kanban events, but is never a board session
	if (session?.origin === "subagent") return false;
	if (
		record.doneAt !== undefined &&
		record.pinnedAt === undefined &&
		now - record.doneAt > ONE_WEEK_MS
	) {
		return false;
	}
	// edge case: unstarted session from '+' without a prompt or hold state
	if (
		session !== undefined &&
		session.blank &&
		!record.prompt &&
		record.heldAt === undefined &&
		record.reviewAt === undefined &&
		record.doneAt === undefined
	) {
		return false;
	}
	return true;
}

/** When the session was marked Done or put On Hold. */
export function departedAtOf(
	record: KanbanRecord | null | undefined,
): number | undefined {
	return record?.doneAt ?? record?.heldAt;
}

/**
 * Purpose: Determine whether Done or On Hold outranks the user's last open.
 * Contract:
 * - Inputs: KanbanRecord and when the user opened the session, both optional.
 * - Outputs: True if the session was marked Done / On Hold and not opened since.
 * - Throws / Errors: Never throws.
 */
export function isDeparted(
	record: KanbanRecord | null | undefined,
	openedAt: number | undefined,
): boolean {
	const departedAt = departedAtOf(record);
	return (
		departedAt !== undefined &&
		(openedAt === undefined || openedAt <= departedAt)
	);
}

/**
 * Purpose: Determine whether a session belongs to a specified workspace by ID or directory path.
 * Contract:
 * - Inputs: Session summary with id and cwd, and workspace with sessionIds and path.
 * - Outputs: True if session id is in workspace or cwd matches workspace path.
 * - Throws / Errors: Never throws.
 */
export function isSessionInWorkspace(
	session: Pick<SessionSummary, "id" | "cwd">,
	workspace: Pick<WorkspaceView, "sessionIds" | "path">,
): boolean {
	return (
		workspace.sessionIds.includes(session.id) ||
		(session.cwd !== undefined && session.cwd === workspace.path)
	);
}

/**
 * Purpose: Context signals required to evaluate whether a session is relevant to the In-Flight Sidebar.
 * Contract:
 * - Inputs: Optional active session ID, tab session IDs, live session status map, and active subagent parent IDs.
 */
export interface SidebarRelevanceContext {
	readonly activeSessionId?: SessionId;
	/** The session the workspace shows, so a never-managed one still hydrates. */
	readonly shownSessionId?: SessionId;
	readonly sessionStatus?: SessionStatusSnapshot;
	readonly activeSubagentParentIds?: ReadonlySet<SessionId>;
}

/**
 * Purpose: Determine whether a session is relevant to the In-Flight Sidebar without requiring its Kanban projection.
 * Contract:
 * - Inputs: Session ID, summary (running and retainedBy flags), and context containing active ID, split IDs, and session status.
 * - Outputs: True if the session is currently active, running, awaiting user attention, or open as a tab.
 * - Throws / Errors: Never throws.
 */
export function isSessionRelevantToSidebar(
	id: SessionId,
	summary: Pick<SessionSummary, "running" | "retainedBy"> | null | undefined,
	context: SidebarRelevanceContext,
): boolean {
	if (
		id === context.activeSessionId ||
		(summary?.retainedBy?.mainView ?? 0) > 0
	) {
		return true;
	}
	if (
		summary?.running ||
		context.sessionStatus?.get(id)?.running === true ||
		context.activeSubagentParentIds?.has(id) === true
	) {
		return true;
	}
	if (context.sessionStatus?.get(id)?.pendingInteraction !== undefined) {
		return true;
	}
	if (id === context.shownSessionId) {
		return true;
	}
	return false;
}

/** How long a finished turn keeps counting on the app-icon badge; Review rows themselves never expire. */
export const RECENT_REVIEW_WINDOW_MS = 30 * 60 * 1000;

/**
 * Purpose: Read the start time of a session's newest turn, the key every Kanban list sorts by.
 * Contract:
 * - Inputs: SessionSummary or a session subset with updatedAt and optional projectionValues.
 * - Outputs: Highest timestamp among the last turn start and the last user prompt. Stable for the
 *   whole duration of a running turn, so concurrent sessions never trade places.
 * - Throws / Errors: Never throws.
 */
export function getSessionTurnStart(
	session: Pick<SessionSummary, "updatedAt" | "projectionValues">,
): number {
	const record = session.projectionValues?.kanban;
	return Math.max(session.updatedAt, record?.lastTurnStartedAt ?? 0);
}

/**
 * Purpose: Read the time a session's newest turn ended, which bounds the recent-review window.
 * Contract:
 * - Inputs: SessionSummary or a session subset with updatedAt and optional projectionValues.
 * - Outputs: Last turn end, or the turn-start key when no turn has ended yet.
 * - Throws / Errors: Never throws.
 */
export function getSessionTurnEnd(
	session: Pick<SessionSummary, "updatedAt" | "projectionValues">,
): number {
	const record = session.projectionValues?.kanban;
	return Math.max(getSessionTurnStart(session), record?.lastTurnEndedAt ?? 0);
}

/**
 * Purpose: Determine whether a Kanban session draft should be seeded into localStorage.
 * Contract:
 * - Inputs: Session summary (running and blank flags), KanbanRecord, and optional running flag from sessionStatus.
 * - Outputs: True only if the session is unstarted (blank, not running, not done, and has a prompt).
 * - Throws / Errors: Never throws.
 */
export function shouldSeedKanbanDraft(
	session: Pick<SessionSummary, "running" | "blank"> | undefined,
	record: KanbanRecord | null | undefined,
	isRunning = false,
): boolean {
	if (!session || !record?.prompt) return false;
	if (record.doneAt !== undefined) return false;
	// edge case: DSH keeps session.blank true during the first executing turn until entries are committed
	if (session.running || isRunning) return false;
	return session.blank;
}

/**
 * Purpose: Resolve the display title for a session in Kanban views (sidebar and board cards) matching native DSH fallback behavior.
 * Contract:
 * - Inputs: Session summary (title, blank, displayTitle, cwd) and optional workspace/group title.
 * - Outputs: Explicit session title if set; "New Session" for blank sessions; "Untitled session" if displayTitle matches workspace/cwd fallback or is unset; otherwise displayTitle.
 * - Throws / Errors: Never throws.
 */
export function getKanbanSessionTitle(
	session: Pick<SessionSummary, "title" | "blank" | "displayTitle"> & {
		readonly cwd?: string;
	},
	workspaceTitle?: string,
): string {
	if (session.title) {
		return session.title;
	}
	if (session.blank) {
		return "New Session";
	}
	const cwdBase = session.cwd ? workspaceTitleOf(session.cwd) : undefined;
	if (
		!session.displayTitle ||
		session.displayTitle === "Untitled Task" ||
		session.displayTitle === "Untitled session" ||
		(workspaceTitle !== undefined && session.displayTitle === workspaceTitle) ||
		(cwdBase !== undefined && session.displayTitle === cwdBase)
	) {
		return "Untitled session";
	}
	return session.displayTitle;
}

/** Narrow a lane to the sessions whose card title contains `text`, ignoring case; empty text keeps all. */
export function filterKanbanSessionsByTitle<
	T extends Parameters<typeof getKanbanSessionTitle>[0],
>(sessions: readonly T[], text: string): readonly T[] {
	const needle = text.toLowerCase();
	// edge case: substring, not the whole-word phrase match of content search, so a half-typed word already matches
	return needle === ""
		? sessions
		: sessions.filter((session) =>
				getKanbanSessionTitle(session).toLowerCase().includes(needle),
			);
}

/** Order two sessions by newest turn start, then by ID so equal timestamps never swap rows. */
function compareKanbanSessionOrder(
	a: SessionSummary,
	b: SessionSummary,
): number {
	const turnDiff = getSessionTurnStart(b) - getSessionTurnStart(a);
	if (turnDiff !== 0) return turnDiff;
	if (a.id < b.id) return -1;
	return a.id > b.id ? 1 : 0;
}

/**
 * Purpose: Compare two session summaries by priority: alerts first, then running, then newest turn start.
 * Contract:
 * - Inputs: Two SessionSummary objects a and b, optional alert map or resolver, and optional running map or resolver.
 * - Outputs: Negative if a outranks b, positive if b outranks a, 0 if equal.
 * - Throws / Errors: Never throws.
 */
export function compareKanbanSessionPriority(
	a: SessionSummary,
	b: SessionSummary,
	alertMap?: ReadonlyMap<SessionId, SessionAlert | undefined>,
	runningMap?: ReadonlyMap<SessionId, boolean>,
): number {
	const alertA = alertMap ? alertMap.get(a.id) : undefined;
	const alertB = alertMap ? alertMap.get(b.id) : undefined;

	if (alertA !== undefined && alertB === undefined) return -1;
	if (alertA === undefined && alertB !== undefined) return 1;

	const runningA = runningMap ? (runningMap.get(a.id) ?? false) : a.running;
	const runningB = runningMap ? (runningMap.get(b.id) ?? false) : b.running;

	if (runningA && !runningB) return -1;
	if (!runningA && runningB) return 1;

	return compareKanbanSessionOrder(a, b);
}

export interface PartitionedKanbanSessions {
	readonly todo: readonly SessionSummary[];
	readonly active: readonly SessionSummary[];
	readonly review: readonly SessionSummary[];
	readonly done: readonly SessionSummary[];
}

export interface WorkspaceSessionCounts {
	readonly running: number;
	readonly inReview: number;
	readonly alerts: number;
}

export interface ActiveAndReviewCounts {
	readonly running: number;
	readonly inReview: number;
	/** In-review sessions whose last turn ended within RECENT_REVIEW_WINDOW_MS. */
	readonly recentInReview: number;
	readonly alerts: number;
}

export interface WorkspaceGroup {
	readonly workspaceId: WorkspaceId | "ungrouped";
	readonly title: string;
	readonly path?: string;
	readonly sessions: readonly SessionSummary[];
}

/**
 * Purpose: Determine whether moving a session between two Kanban lanes is permitted.
 * Contract:
 * - Inputs: Source KanbanLane and target KanbanLane.
 * - Outputs: True for distinct stopped lanes and "todo" -> "active"; false for all other moves.
 * - Throws / Errors: Never throws.
 */
export function isKanbanTransitionAllowed(
	sourceLane: KanbanLane,
	targetLane: KanbanLane,
): boolean {
	return (
		sourceLane !== targetLane &&
		sourceLane !== "active" &&
		(targetLane !== "active" || sourceLane === "todo")
	);
}

/**
 * Purpose: Group session summaries by workspace according to workspace memberships and directory matching.
 * Contract:
 * - Inputs: Readonly array of workspaces, readonly array of session summaries, and optional sort comparator.
 * - Outputs: Readonly array of WorkspaceGroup items with sessions sorted by the comparator (or descending by updatedAt), with loose sessions appended last.
 * - Throws / Errors: Never throws.
 */
export function groupSessionsByWorkspace(
	workspaces: readonly WorkspaceView[],
	sessions: readonly SessionSummary[],
	comparator?: (a: SessionSummary, b: SessionSummary) => number,
): readonly WorkspaceGroup[] {
	const claimed = new Set<SessionId>();
	const groups: WorkspaceGroup[] = [];
	const sortFn = comparator ?? compareKanbanSessionOrder;

	for (const ws of workspaces) {
		const wsSessions: SessionSummary[] = [];
		for (const session of sessions) {
			if (isSessionInWorkspace(session, ws)) {
				wsSessions.push(session);
				claimed.add(session.id);
			}
		}
		wsSessions.sort(sortFn);
		groups.push({
			workspaceId: ws.workspaceId,
			title: ws.title || ws.path,
			path: ws.path,
			sessions: wsSessions,
		});
	}

	const unclaimed = sessions.filter((s) => !claimed.has(s.id)).sort(sortFn);

	if (unclaimed.length > 0) {
		groups.push({
			workspaceId: "ungrouped",
			title: "Other Sessions",
			sessions: unclaimed,
		});
	}

	return groups;
}

/** The handoff parent projected onto the summary, or undefined when it has none. */
export function handoffParentOf(
	summary: SessionSummary,
): SessionId | undefined {
	// type-safe: projection values are a merge-extended map; handoffParent is the handoff package's key.
	const values: Readonly<Record<string, unknown>> =
		summary.projectionValues ?? {};
	const parent = values.handoffParent;
	return typeof parent === "string" ? asSessionId(parent) : undefined;
}

/**
 * Purpose: Expand the Done lane's sessions into their complete handoff chains.
 * Contract:
 * - Inputs: The Done lane in display order and every listed session.
 * - Outputs: One entry per chain that has a Done session, in the order of its first Done
 *   session. Each holds every relative that is a session of its own, in any lane or off the board, newest
 *   turn first. A session without relatives is a chain of one.
 * - Throws / Errors: Never throws; cycles are tolerated.
 */
export function groupHandoffChains(
	done: readonly SessionSummary[],
	byId: SessionListState["byId"],
): readonly (readonly SessionSummary[])[] {
	const listed = Object.values(byId).filter((session) => session !== undefined);
	const links = new Map<SessionId, SessionId>();
	const rootOf = (id: SessionId): SessionId => {
		let root = id;
		for (let up = links.get(root); up !== undefined; up = links.get(root))
			root = up;
		return root;
	};
	for (const session of listed) {
		const parent = handoffParentOf(session);
		if (parent === undefined) continue;
		// edge case: a deleted parent is still linked here, so its other children stay together
		const from = rootOf(session.id);
		const to = rootOf(parent);
		if (from !== to) links.set(from, to);
	}
	// edge case: subagents, side conversations and rewinds copy the parent link but are not
	// rows of their own; one already in Done stays
	const members = new Map(
		[...listed.filter((session) => session.origin === undefined), ...done].map(
			(session) => [session.id, session],
		),
	);
	const chains = new Map<SessionId, SessionSummary[]>();
	for (const session of members.values()) {
		const root = rootOf(session.id);
		const chain = chains.get(root);
		if (chain === undefined) chains.set(root, [session]);
		else chain.push(session);
	}
	return done.flatMap((session) => {
		const root = rootOf(session.id);
		const chain = chains.get(root);
		if (chain === undefined) return [];
		chains.delete(root);
		return [chain.sort(compareKanbanSessionOrder)];
	});
}

export interface KanbanBoard {
	readonly activeSessionId: SessionId | undefined;
	/** Registry order, as in the native sidebar; activity never reorders it. */
	readonly workspaces: readonly WorkspaceView[];
	readonly workspaceCounts: ReadonlyMap<WorkspaceId, WorkspaceSessionCounts>;
	readonly totalCounts: ActiveAndReviewCounts;
	readonly sidebarSessions: readonly SessionSummary[];
	/** Sessions in flight (Active or Review); a row outside this set can be closed by hand. */
	readonly liveSessionIds: ReadonlySet<SessionId>;
	readonly workspaceGroups: readonly WorkspaceGroup[];
	readonly getLane: (sessionId: SessionId) => KanbanLane;
	readonly getAlert: (sessionId: SessionId) => SessionAlert | undefined;
	readonly partition: (
		workspaceId?: WorkspaceId | "ungrouped" | null,
	) => PartitionedKanbanSessions;
}

/**
 * A subagent has no row of its own, so its request also counts for every session above it,
 * up to the one that started the delegation. The synthesized status is a board policy: the
 * board reads unread and failed flags off the same map, so the ancestor keeps its own
 * values and only borrows the pending interaction.
 */
function addSubagentRequestsToAncestors(
	sessionsById: SessionListState["byId"],
	statuses: SessionStatusSnapshot,
): SessionStatusSnapshot {
	const result = new Map(statuses);
	for (const [id, status] of statuses) {
		if (sessionAlertOf(status) === undefined) continue;
		for (const ancestorId of subagentChain(sessionsById, id).slice(1)) {
			const own = result.get(ancestorId);
			if (sessionAlertOf(own) === undefined) {
				result.set(ancestorId, {
					running: false,
					completionUnread: false,
					completionFailed: false,
					...own,
					pendingInteraction: status.pendingInteraction,
				});
			}
		}
	}
	return result;
}

/**
 * Purpose: Derive complete reactive Kanban board state from session and workspace snapshots.
 * Contract:
 * - Inputs: Session list snapshot, workspaces list, optional session status snapshot, optional timestamp now, and when the user opened each session.
 * - Outputs: KanbanBoard interface containing active session, workspaces, counts, sidebar groupings, lane classifier, and partitioner. A subagent's pending request also alerts every session above it.
 * - Throws / Errors: Never throws.
 */
export function deriveKanbanBoard(
	sessionList: Pick<SessionListState, "ids" | "byId">,
	workspaces: readonly WorkspaceView[],
	ownStatus: SessionStatusSnapshot = new Map(),
	now: number = Date.now(),
	opened: ReadonlyMap<SessionId, number> = new Map(),
): KanbanBoard {
	const sessionStatus = addSubagentRequestsToAncestors(
		sessionList.byId,
		ownStatus,
	);
	const activeSessionId = sessionList.ids.find((id) => {
		const s = sessionList.byId[id];
		return s !== undefined && (s.retainedBy.mainView ?? 0) > 0;
	});

	const activeSubagentParents = activeSubagentParentIds(sessionList.byId);

	const isPendingInteraction = (id: SessionId): boolean => {
		const status = sessionStatus.get(id);
		return status !== undefined && status.pendingInteraction !== undefined;
	};

	const visibleSummaries: SessionSummary[] = [];
	const laneBySessionId = new Map<SessionId, KanbanLane>();
	const alertBySessionId = new Map<SessionId, SessionAlert | undefined>();
	const runningBySessionId = new Map<SessionId, boolean>();

	for (const id of sessionList.ids) {
		const summary = sessionList.byId[id];
		if (!summary) continue;
		const record = summary.projectionValues?.kanban;
		if (isSessionVisibleInKanban(record, summary, now)) {
			visibleSummaries.push(summary);
			const lane = classifySessionLane(
				summary,
				record,
				isPendingInteraction(id),
				activeSubagentParents.has(id),
			);
			laneBySessionId.set(id, lane);
			const status = sessionStatus.get(id);
			alertBySessionId.set(id, sessionAlertOf(status));
			runningBySessionId.set(
				id,
				Boolean(
					summary.running ||
						status?.running === true ||
						activeSubagentParents.has(id),
				),
			);
		}
	}

	const priorityComparator = (a: SessionSummary, b: SessionSummary): number =>
		compareKanbanSessionPriority(a, b, alertBySessionId, runningBySessionId);

	visibleSummaries.sort(priorityComparator);

	const workspaceCounts = new Map<
		WorkspaceId,
		{ running: number; inReview: number; alerts: number }
	>();
	for (const ws of workspaces) {
		workspaceCounts.set(ws.workspaceId, { running: 0, inReview: 0, alerts: 0 });
	}

	let totalRunning = 0;
	let totalInReview = 0;
	let totalRecentInReview = 0;
	let totalAlerts = 0;

	for (const session of visibleSummaries) {
		const lane = laneBySessionId.get(session.id);
		const alert = alertBySessionId.get(session.id);

		if ((lane === "active" || lane === "review") && alert !== undefined) {
			totalAlerts += 1;
		}
		if (lane === "active") {
			totalRunning += 1;
		} else if (lane === "review" && alert === undefined) {
			totalInReview += 1;
			if (now - getSessionTurnEnd(session) <= RECENT_REVIEW_WINDOW_MS) {
				totalRecentInReview += 1;
			}
		}

		if (lane === "active" || lane === "review") {
			for (const ws of workspaces) {
				if (isSessionInWorkspace(session, ws)) {
					const counts = workspaceCounts.get(ws.workspaceId);
					if (counts !== undefined) {
						if (alert !== undefined) {
							counts.alerts += 1;
						}
						if (lane === "active") {
							counts.running += 1;
						} else if (alert === undefined) {
							counts.inReview += 1;
						}
					}
				}
			}
		}
	}

	const inFlightSessions = visibleSummaries.filter((session) => {
		const lane = laneBySessionId.get(session.id);
		return lane === "active" || lane === "review";
	});

	// edge case: a session can outlive its Kanban lane (done TTL, hold), so opened ones stay listed.
	const inFlightIds = new Set(inFlightSessions.map((session) => session.id));
	const openedSessions: SessionSummary[] = [];
	for (const [id, openedAt] of opened) {
		const summary = sessionList.byId[id];
		if (inFlightIds.has(id) || summary === undefined) continue;
		if (!isDeparted(summary.projectionValues?.kanban, openedAt))
			openedSessions.push(summary);
	}
	const workspaceGroups = groupSessionsByWorkspace(
		workspaces,
		[...inFlightSessions, ...openedSessions],
		priorityComparator,
	).filter((group) => group.sessions.length > 0);
	// edge case: a session matching two workspaces is grouped twice but is one rail dot
	const sidebarSessions = [
		...new Set(workspaceGroups.flatMap((group) => group.sessions)),
	];

	const getLane = (sessionId: SessionId): KanbanLane => {
		const cached = laneBySessionId.get(sessionId);
		if (cached !== undefined) return cached;
		const summary = sessionList.byId[sessionId];
		if (!summary) return "todo";
		const record = summary.projectionValues?.kanban;
		if (!record) {
			if (isPendingInteraction(sessionId)) return "review";
			const status = sessionStatus.get(sessionId);
			return summary.running ||
				(status !== undefined && status.running === true) ||
				activeSubagentParents.has(sessionId)
				? "active"
				: "todo";
		}
		return classifySessionLane(
			summary,
			record,
			isPendingInteraction(sessionId),
			activeSubagentParents.has(sessionId),
		);
	};

	const partition = (
		workspaceId?: WorkspaceId | "ungrouped" | null,
	): PartitionedKanbanSessions => {
		const result: Record<KanbanLane, SessionSummary[]> = {
			todo: [],
			active: [],
			review: [],
			done: [],
		};

		let filtered: readonly SessionSummary[];
		if (workspaceId === "ungrouped") {
			filtered = visibleSummaries.filter(
				(s) => !workspaces.some((ws) => isSessionInWorkspace(s, ws)),
			);
		} else if (workspaceId) {
			const targetWs = workspaces.find((w) => w.workspaceId === workspaceId);
			filtered = targetWs
				? visibleSummaries.filter((s) => isSessionInWorkspace(s, targetWs))
				: [];
		} else {
			filtered = visibleSummaries;
		}

		for (const session of filtered) {
			const lane = laneBySessionId.get(session.id) ?? "todo";
			result[lane].push(session);
		}

		result.done.sort((a, b) => {
			const aRecord = a.projectionValues?.kanban;
			const bRecord = b.projectionValues?.kanban;
			const aPinned = aRecord?.pinnedAt !== undefined;
			const bPinned = bRecord?.pinnedAt !== undefined;
			if (aPinned !== bPinned) return aPinned ? -1 : 1;
			if (aRecord?.pinnedAt !== undefined && bRecord?.pinnedAt !== undefined) {
				const pinDiff = bRecord.pinnedAt - aRecord.pinnedAt;
				if (pinDiff !== 0) return pinDiff;
			}
			return compareKanbanSessionOrder(a, b);
		});

		return result;
	};

	return {
		activeSessionId,
		workspaces,
		workspaceCounts,
		totalCounts: {
			running: totalRunning,
			inReview: totalInReview,
			recentInReview: totalRecentInReview,
			alerts: totalAlerts,
		},
		sidebarSessions,
		liveSessionIds: inFlightIds,
		workspaceGroups,
		getLane,
		getAlert: (sessionId: SessionId) =>
			sessionAlertOf(sessionStatus.get(sessionId)),
		partition,
	};
}

export const KANBAN_SELECTED_WORKSPACE_KEY = "dsh-kanban-selected-workspace";

/**
 * Purpose: Retrieve the user's selected workspace ID for Kanban filtering from local storage.
 * Contract:
 * - Inputs: None.
 * - Outputs: Workspace ID string if stored, otherwise null.
 * - Throws / Errors: Never throws.
 */
export function getStoredKanbanWorkspace(): string | null {
	if (typeof localStorage === "undefined") return null;
	try {
		return localStorage.getItem(KANBAN_SELECTED_WORKSPACE_KEY);
	} catch {
		return null;
	}
}

/**
 * Purpose: Persist the user's selected workspace ID for Kanban filtering and notify active views.
 * Contract:
 * - Inputs: Workspace ID string.
 * - Outputs: void.
 * - Throws / Errors: Never throws.
 */
export function setStoredKanbanWorkspace(workspaceId: string): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(KANBAN_SELECTED_WORKSPACE_KEY, workspaceId);
		if (typeof window !== "undefined") {
			window.dispatchEvent(new CustomEvent("dsh-kanban-workspace-change"));
		}
	} catch {
		// ignore
	}
}

export type KanbanStartSessionDecision =
	| { readonly action: "passthrough" }
	| { readonly action: "skip" }
	| { readonly action: "start"; readonly workspaceId: WorkspaceId | undefined };

export interface ResolveKanbanStartSessionInput {
	readonly sidebarMode: SidebarViewMode;
	readonly hasArgs: boolean;
	readonly activePanelId: string | null;
	readonly activeSessionId: SessionId | undefined;
	readonly sessionsById: SessionListState["byId"];
	readonly workspaces: readonly WorkspaceView[];
	readonly sessionStatus?: SessionStatusSnapshot;
	readonly storedWorkspaceId: string | null;
}

/**
 * Purpose: Decide how a native uiWorkspace.startSession call should behave when Kanban is active.
 * Contract:
 * - Inputs: Sidebar mode, whether explicit arguments were passed, active panel/session, session/workspace maps, and stored Kanban workspace.
 * - Outputs: "passthrough" for workspaces mode or calls with explicit args; "skip" when already viewing an unstarted blank Kanban session; otherwise "start" with the resolved workspaceId.
 * - Throws / Errors: Never throws.
 */
export function resolveKanbanStartSession(
	input: ResolveKanbanStartSessionInput,
): KanbanStartSessionDecision {
	if (input.sidebarMode !== "kanban" || input.hasArgs) {
		return { action: "passthrough" };
	}

	const sessionSummary = input.activeSessionId
		? input.sessionsById[input.activeSessionId]
		: undefined;
	const sessionWorkspaceId = sessionSummary
		? input.workspaces.find((ws) => isSessionInWorkspace(sessionSummary, ws))
				?.workspaceId
		: undefined;
	const firstWorkspaceId = input.workspaces[0]?.workspaceId;

	let targetWorkspaceId: WorkspaceId | undefined;
	if (input.activePanelId === "kanban") {
		if (input.storedWorkspaceId === "ungrouped") {
			targetWorkspaceId = undefined;
		} else if (
			input.storedWorkspaceId !== null &&
			input.workspaces.some((ws) => ws.workspaceId === input.storedWorkspaceId)
		) {
			targetWorkspaceId = input.storedWorkspaceId as WorkspaceId;
		} else {
			targetWorkspaceId = sessionWorkspaceId ?? firstWorkspaceId;
		}
	} else {
		targetWorkspaceId = sessionWorkspaceId ?? firstWorkspaceId;
	}

	if (input.activePanelId !== "kanban" && sessionSummary !== undefined) {
		const record = sessionSummary.projectionValues?.kanban;
		const isRunning = Boolean(
			sessionSummary.running ||
				input.sessionStatus?.get(sessionSummary.id)?.running,
		);
		if (
			sessionSummary.blank &&
			!isRunning &&
			record !== null &&
			record !== undefined &&
			!record.prompt &&
			record.heldAt === undefined &&
			record.reviewAt === undefined &&
			record.doneAt === undefined
		) {
			return { action: "skip" };
		}
	}

	return { action: "start", workspaceId: targetWorkspaceId };
}

/**
 * Purpose: Sort Kanban search hits newest-first by session recency, preserving input order on ties.
 * Contract:
 * - Inputs: Readonly array of search hit entries carrying a SessionSummary.
 * - Outputs: New array sorted descending by getSessionTurnStart(hit.session), preserving host ranking on ties.
 * - Throws / Errors: Never throws.
 */
export function sortKanbanSearchHits<
	T extends { readonly session: SessionSummary },
>(hits: readonly T[]): T[] {
	return [...hits].sort(
		(a, b) => getSessionTurnStart(b.session) - getSessionTurnStart(a.session),
	);
}
