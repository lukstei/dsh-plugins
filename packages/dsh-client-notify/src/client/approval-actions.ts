import type { SessionPendingInteraction } from "@deepseek-ai/dsh-client-ui-session/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";

/** Decision carried by a notification action button. */
export type ApprovalActionDecision = "approve" | "reject";

/** Outcome expected by the Host approval waterfall. */
export type ApprovalOutcome = "allowed-once" | "rejected";

/** Pending approval payload that can be settled from the notification action. */
export type AnswerableApproval = SessionPendingInteraction & {
	readonly kind: "approval";
	answer(outcome: ApprovalOutcome): Promise<void>;
	readonly answerable?: boolean;
};

/** Message posted by the Service Worker when an approval action is clicked. */
export interface ApprovalActionMessage {
	readonly type: "dsh-notify:action";
	readonly interactionKey: string;
	readonly sessionId: SessionId;
	readonly decision: ApprovalActionDecision;
}

/** Message posted by the Service Worker when a notification body is clicked. */
export interface FocusSessionMessage {
	readonly type: "dsh-notify:focus";
	readonly sessionId: SessionId;
}

export const APPROVAL_ACTIONS = [
	{ action: "approve", title: "Allow" },
	{ action: "reject", title: "Reject" },
] as const;

/** Whether an interaction is a live typed approval that can answer a notification action. */
export function isAnswerableApproval(
	interaction: SessionPendingInteraction,
): interaction is AnswerableApproval {
	if (interaction.kind !== "approval") return false;
	if (!("answer" in interaction) || typeof interaction.answer !== "function")
		return false;
	return !("answerable" in interaction) || interaction.answerable !== false;
}

/** Map the notification action id to the Host approval outcome. */
export function approvalOutcome(
	decision: ApprovalActionDecision,
): ApprovalOutcome {
	return decision === "approve" ? "allowed-once" : "rejected";
}

/** Validate a Service Worker action message before answering an interaction. */
export function isApprovalActionMessage(
	value: unknown,
): value is ApprovalActionMessage {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	return (
		record.type === "dsh-notify:action" &&
		(record.decision === "approve" || record.decision === "reject") &&
		typeof record.interactionKey === "string" &&
		record.interactionKey !== "" &&
		typeof record.sessionId === "string" &&
		record.sessionId !== ""
	);
}

/** Validate a Service Worker focus message before switching sessions. */
export function isFocusSessionMessage(
	value: unknown,
): value is FocusSessionMessage {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	return (
		record.type === "dsh-notify:focus" &&
		typeof record.sessionId === "string" &&
		record.sessionId !== ""
	);
}
