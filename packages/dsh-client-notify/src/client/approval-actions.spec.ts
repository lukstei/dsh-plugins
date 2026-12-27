import type { SessionPendingInteraction } from "@deepseek-ai/dsh-client-ui-session/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import {
	approvalOutcome,
	isAnswerableApproval,
	isApprovalActionMessage,
	isFocusSessionMessage,
} from "./approval-actions.ts";

const sid = "session-1" as SessionId;

function approval(
	overrides: Partial<SessionPendingInteraction> & {
		answer?: unknown;
		answerable?: boolean;
	} = {},
): SessionPendingInteraction {
	return {
		key: "approval:1",
		kind: "approval",
		sessionId: sid,
		answer: async () => {},
		...overrides,
	} as unknown as SessionPendingInteraction;
}

describe("approval action mapping", () => {
	it("accepts an answerable typed approval", () => {
		expect(isAnswerableApproval(approval())).toBe(true);
		expect(isAnswerableApproval(approval({ answerable: true }))).toBe(true);
	});

	it("rejects settled approvals and non-approval interactions", () => {
		expect(isAnswerableApproval(approval({ answerable: false }))).toBe(false);
		expect(
			isAnswerableApproval(approval({ kind: "question", answer: undefined })),
		).toBe(false);
		expect(isAnswerableApproval(approval({ answer: undefined }))).toBe(false);
		expect(
			isAnswerableApproval({
				key: "acp-permission:1",
				kind: "question",
				sessionId: sid,
			}),
		).toBe(false);
	});

	it("maps approve and reject to Host outcomes", () => {
		expect(approvalOutcome("approve")).toBe("allowed-once");
		expect(approvalOutcome("reject")).toBe("rejected");
	});
});

describe("approval action message validation", () => {
	it("accepts the service worker payload", () => {
		expect(
			isApprovalActionMessage({
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: sid,
				decision: "approve",
			}),
		).toBe(true);
	});

	it("rejects malformed messages", () => {
		expect(isApprovalActionMessage(null)).toBe(false);
		expect(isApprovalActionMessage("approve")).toBe(false);
		expect(
			isApprovalActionMessage({
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: sid,
				decision: "allow",
			}),
		).toBe(false);
		expect(
			isApprovalActionMessage({
				type: "dsh-notify:action",
				interactionKey: "",
				sessionId: sid,
				decision: "approve",
			}),
		).toBe(false);
		expect(
			isApprovalActionMessage({
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "",
				decision: "reject",
			}),
		).toBe(false);
	});
});

describe("focus session message validation", () => {
	it("accepts a valid focus message", () => {
		expect(
			isFocusSessionMessage({
				type: "dsh-notify:focus",
				sessionId: sid,
			}),
		).toBe(true);
	});

	it("rejects malformed focus messages", () => {
		expect(isFocusSessionMessage(null)).toBe(false);
		expect(isFocusSessionMessage({ type: "dsh-notify:focus" })).toBe(false);
		expect(
			isFocusSessionMessage({ type: "dsh-notify:focus", sessionId: "" }),
		).toBe(false);
		expect(
			isFocusSessionMessage({ type: "dsh-notify:action", sessionId: sid }),
		).toBe(false);
	});
});
