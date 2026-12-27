/**
 * Session activity: which lane a session sits in, which alert it raises, and the states the
 * activity dot paints. One derivation for every surface that shows it — the Kanban board and
 * sidebar and the session workspace's subagent pill.
 *
 * The inputs are structural views of the two framework shapes the fold reads (a summary's
 * `running`/`blank`, a status's `pendingInteraction`). Importing the upstream client type
 * modules here would make this shared client module resolve them from util's own
 * `node_modules` copy, and a second physical copy of a module breaks the augmentation the
 * consumer's program relies on. `hack/subagent-hierarchy.ts` takes the same route.
 *
 * The lane needs the board's lifecycle marks (done/hold/review placement); a surface without
 * the Kanban projection passes no marks, which reads as "no placement".
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { isAcpPermissionInteraction } from "../hack/acp-permission.ts";
import {
	type SessionHierarchy,
	subagentChain,
} from "../hack/subagent-hierarchy.ts";

/** Where a session sits on the board: the lane the dot paints when no alert overrides it. */
export type SessionLane = "todo" | "active" | "review" | "done";
/** Why a session needs the user: the alert that overrides its lane. */
export type SessionAlert = "question" | "permission" | "error";
/** What the dot paints: the lane itself, or the alert that overrides it. */
export type SessionActivityState = SessionLane | "alert";

/** The board lifecycle marks a lane classification reads; a board-less surface passes none. */
export interface SessionActivityMarks {
	readonly doneAt?: number | undefined;
	readonly heldAt?: number | undefined;
	readonly reviewAt?: number | undefined;
}

/** The two summary fields activity reads; absent flags mean an unlisted or empty session. */
export interface SessionActivitySummary {
	readonly running?: boolean | undefined;
	readonly blank?: boolean | undefined;
}

/** The pending-interaction fields activity reads; the domain payload beyond them is ignored. */
export interface SessionActivityInteraction {
	readonly kind: string;
	readonly key?: string | undefined;
	readonly questions?:
		| readonly { readonly id?: string | undefined }[]
		| undefined;
}

/** The one status field activity reads. */
export interface SessionActivityStatus {
	readonly pendingInteraction?: SessionActivityInteraction | undefined;
}

/** One session's activity, ready for the dot and its label. */
export interface SessionActivity {
	readonly lane: SessionLane;
	readonly alert: SessionAlert | undefined;
	readonly state: SessionActivityState;
	readonly label: string;
}

/**
 * Purpose: Classify one session into a lane.
 * Contract:
 * - Inputs: Session running/blank state (absent when the summary is not listed yet), the board's lifecycle marks (absent without the board), whether an interaction is pending, and whether a child subagent is running.
 * - Outputs: "review" when an interaction is pending, "active" when running or a subagent runs, "done" when completed, "review" when explicitly placed there, "todo" when blank or held, otherwise "review".
 * - Throws / Errors: Never throws.
 */
export function classifySessionLane(
	session: SessionActivitySummary | undefined,
	marks: SessionActivityMarks | null | undefined,
	hasPendingInteraction = false,
	hasActiveSubagent = false,
): SessionLane {
	if (hasPendingInteraction) {
		return "review";
	}
	if (session?.running === true || hasActiveSubagent) {
		return "active";
	}
	if (marks?.doneAt !== undefined) {
		return "done";
	}
	if (marks?.reviewAt !== undefined) {
		return "review";
	}
	if (session?.blank === true || marks?.heldAt !== undefined) {
		return "todo";
	}
	return "review";
}

/**
 * Purpose: Read the alert a session raises for the user.
 * Contract:
 * - Inputs: The session's UI status, if listed.
 * - Outputs: "permission" for approvals and ACP permission requests disguised as questions, "question" for questions, "error" for any other interaction except a plan review, otherwise undefined.
 * - Throws / Errors: Never throws.
 */
export function sessionAlertOf(
	status: SessionActivityStatus | undefined,
): SessionAlert | undefined {
	// edge case: ACP permission requests are published under kind 'question' with 'acp-permission:' ids
	const interaction = status?.pendingInteraction;
	if (interaction === undefined) return undefined;
	if (
		interaction.kind === "approval" ||
		isAcpPermissionInteraction(interaction)
	) {
		return "permission";
	}
	if (interaction.kind === "question") {
		return "question";
	}
	if (interaction.kind !== "plan-review") {
		return "error";
	}
	return undefined;
}

/** The concise label of an alert; "Stopped" is the non-finish stop reason. */
export function sessionAlertLabel(alert: SessionAlert): string {
	switch (alert) {
		case "permission":
			return "Permission";
		case "question":
			return "Question";
		case "error":
			return "Stopped";
	}
}

/** The concise label of a lane, as the Kanban sidebar names it. */
export function sessionLaneLabel(lane: SessionLane): string {
	switch (lane) {
		case "active":
			return "In Progress";
		case "review":
			return "In Review";
		case "todo":
			return "On Hold";
		case "done":
			return "Done";
	}
}

/**
 * Purpose: Fold one session's summary, status marks and inherited request into the dot's state.
 * Contract:
 * - Inputs: The summary (absent when not listed), its status, the board marks, whether a child subagent is running, and the pending interaction of a subagent below it when the caller resolved one.
 * - Outputs: The lane, the alert, the dot state (the alert overrides the lane) and its label.
 * - Throws / Errors: Never throws.
 */
export function sessionActivityOf(input: {
	readonly session: SessionActivitySummary | undefined;
	readonly status: SessionActivityStatus | undefined;
	readonly marks: SessionActivityMarks | null | undefined;
	readonly hasActiveSubagent?: boolean | undefined;
	readonly subagentInteraction?: SessionActivityInteraction | undefined;
}): SessionActivity {
	const own = input.status?.pendingInteraction;
	const alert = sessionAlertOf(
		own === undefined ? input.status : { pendingInteraction: own },
	);
	const alertOfSubagent = sessionAlertOf(
		input.subagentInteraction === undefined
			? undefined
			: { pendingInteraction: input.subagentInteraction },
	);
	const resolved = alert === undefined ? alertOfSubagent : alert;
	const lane = classifySessionLane(
		input.session,
		input.marks,
		own !== undefined || input.subagentInteraction !== undefined,
		input.hasActiveSubagent === true,
	);
	if (resolved !== undefined) {
		return {
			lane,
			alert: resolved,
			state: "alert",
			label: sessionAlertLabel(resolved),
		};
	}
	return { lane, alert: undefined, state: lane, label: sessionLaneLabel(lane) };
}

/**
 * Purpose: Find the pending interaction a session inherits from a subagent below it, since a subagent has no row of its own.
 * Contract:
 * - Inputs: The session list rows, the session status map, and the session that would show the request.
 * - Outputs: The first alerting descendant's pending interaction, or undefined; the session's own status is not consulted.
 * - Throws / Errors: Never throws.
 */
export function subagentPendingInteraction(
	sessionsById: Readonly<Record<string, SessionHierarchy | undefined>>,
	statuses: ReadonlyMap<SessionId, SessionActivityStatus>,
	sessionId: SessionId,
): SessionActivityInteraction | undefined {
	for (const [id, status] of statuses) {
		if (id === sessionId) continue;
		const interaction = status.pendingInteraction;
		if (interaction === undefined) continue;
		if (sessionAlertOf(status) === undefined) continue;
		if (subagentChain(sessionsById, id).slice(1).includes(sessionId)) {
			return interaction;
		}
	}
	return undefined;
}

/**
 * The dot's own stylesheet. A consumer appends it to the stylesheet it already installs,
 * so the dot keeps its colours and animation wherever it is painted.
 */
export const SESSION_ACTIVITY_CSS = `
.dsh-activity-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
  transition: background-color 0.1s ease;
}

.dsh-activity-dot.is-active {
  background: var(--dsw-alias-state-success-primary);
  animation: dsh-activity-pulse 1.5s infinite;
}

.dsh-activity-dot.is-review {
  background: var(--dsw-alias-state-warn-primary);
}

.dsh-activity-dot.is-alert {
  background: var(--dsw-alias-state-error-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-error-primary) 20%, transparent);
  animation: dsh-activity-pulse 1.5s infinite;
}

.dsh-activity-dot.is-todo {
  background: var(--dsw-alias-state-idle-primary);
}

.dsh-activity-dot.is-done {
  background: var(--dsw-alias-label-tertiary, #94a3b8);
}

@media (prefers-reduced-motion: reduce) {
  .dsh-activity-dot:is(.is-active, .is-alert) {
    animation: none;
  }
}

@keyframes dsh-activity-pulse {
  0% { opacity: 1; }
  50% { opacity: 0.4; }
  100% { opacity: 1; }
}
`;
