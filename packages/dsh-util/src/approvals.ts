/**
 * Shared session approval contract: the fold over approval audit events plus the
 * `session-tool-approvals` record a handoff writes to carry approved tools into a
 * child session. Pure event folds; no service or session writes.
 */
import type {} from "@deepseek-ai/dsh-commands";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-user-approval";
import { z } from "zod";
import { TOOL_APPROVALS_RECORD } from "./approval-record.ts";
import { isRecord, parseJson } from "./json.ts";

export { TOOL_APPROVALS_RECORD };

/** Payload of a carried approvals record: the source session and its approved tools. */
const carriedApprovalsSchema = z
	.object({
		from: z.string().min(1),
		tools: z.array(z.string().min(1)),
	})
	.strict();

/** Session-scoped once-per-tool approval state, as the gate projects it. */
export const toolApprovalStateSchema = z.object({
	/** Tool each pending ask is about, keyed by approval request id. */
	asked: z.record(z.string(), z.string()),
	/**
	 * Tools granted any `allowed-once` approval, including per-call asks; the gate
	 * reads this set only for its `ask-once` rules.
	 */
	approved: z.record(z.string(), z.literal(true)),
});

/** Parsed once-per-tool approval state. */
export type ToolApprovalState = z.infer<typeof toolApprovalStateSchema>;

/**
 * Fold one session event into the once-per-tool approval state. Pairs
 * `approval/asked` with `approval/decided(allowed-once)` and merges the tools of a
 * `session-tool-approvals` record. Every allowed-once grant is recorded, not only
 * `ask-once` rules (accepted over-broad carry: the gate consults `approved` only
 * for `ask-once`); malformed carry payloads are ignored. Returns `state` itself
 * when the event changes nothing.
 * @param state - approval state before the event.
 * @param event - next committed session event.
 * @returns the next state, or `state` unchanged.
 */
export function foldToolApproval(
	state: ToolApprovalState,
	event: SessionEvent,
): ToolApprovalState {
	if (event.type === "approval/asked") {
		if (state.asked[event.data.id] === event.data.toolName) return state;
		return {
			...state,
			asked: { ...state.asked, [event.data.id]: event.data.toolName },
		};
	}
	if (event.type === "approval/decided") {
		if (
			event.data.outcome !== "allowed-once" ||
			!Object.hasOwn(state.asked, event.data.id)
		) {
			return state;
		}
		const toolName = state.asked[event.data.id];
		if (state.approved[toolName] === true) return state;
		return { ...state, approved: { ...state.approved, [toolName]: true } };
	}
	if (
		event.type !== "command/run" ||
		!isRecord(event.data) ||
		event.data.name !== TOOL_APPROVALS_RECORD ||
		typeof event.data.args !== "string"
	) {
		return state;
	}
	const parsed = carriedApprovalsSchema.safeParse(parseJson(event.data.args));
	if (!parsed.success) return state;
	let approved = state.approved;
	for (const tool of parsed.data.tools) {
		if (approved[tool] === true) continue;
		approved = { ...approved, [tool]: true };
	}
	return approved === state.approved ? state : { ...state, approved };
}

/**
 * Build the `session-tool-approvals` record payload for the tools proved approved
 * by `allowed-once` decisions in `events` (including per-call asks), skipping
 * events below `inheritedEventCount` (a fork prefix).
 * @param events - source session events, oldest first.
 * @param inheritedEventCount - fork-inherited event prefix to ignore.
 * @param fromSession - id of the source session recorded in the payload.
 * @returns JSON args, or `undefined` when no tool is approved.
 */
export function carriedApprovalsArgs(
	events: readonly SessionEvent[],
	inheritedEventCount: number,
	fromSession: string,
): string | undefined {
	let state: ToolApprovalState = { asked: {}, approved: {} };
	for (const event of events) {
		if (event.seq < inheritedEventCount) continue;
		state = foldToolApproval(state, event);
	}
	const tools = Object.keys(state.approved).sort();
	if (tools.length === 0) return undefined;
	return JSON.stringify({ from: fromSession, tools });
}
