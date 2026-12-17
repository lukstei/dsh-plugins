/**
 * PURPOSE: Reactive client-side store and synchronization for session workflow states.
 * ALLOWED: Reactive state, useSyncExternalStore, Cordis uiConversation event registration.
 * FORBIDDEN: Direct DOM manipulation, UI rendering.
 */

import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { SessionEventLike } from "@deepseek-ai/dsh-api-session-controller/client";
import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationNodeDefinition } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { useSyncExternalStore } from "react";
import type { DisplayRecord } from "../runner/ports.ts";
import {
	parseRunRecord,
	type QueueRecord,
	RUN_RECORD_NAME,
	type RunRecord,
} from "../runner/records.ts";
import { type RunEvent, type RunState, reduce } from "../state/index.ts";
import { type ClientRun, projectRun } from "./run.ts";
import type { WorkflowPrintChatData } from "./WorkflowPrintStep.tsx";
import type { WorkflowStepChatData } from "./WorkflowStepRow.tsx";

/** A hypothetical event shown before the log confirms it, tied to the run position it was applied to. */
interface Pending {
	readonly event: RunEvent;
	readonly base: RunState;
}

interface Entry {
	readonly confirmed: ClientRun;
	readonly pending: Pending | undefined;
	/** What the UI reads: `confirmed` with `pending` reduced onto it while it still applies. */
	readonly view: ClientRun;
}

const entries = new Map<string, Entry>();
const activeSessionRuns = new Map<SessionId, string>();
const activeSessionSeq = new Map<SessionId, number>();
const listeners = new Set<() => void>();

const positionOf = (state: RunState): number | undefined =>
	state.status === "completed" ? undefined : state.step;

/** A hypothetical event only applies while the run is still where it was when the event was applied. */
const appliesTo = (pending: Pending, state: RunState): boolean =>
	pending.base.status === state.status &&
	positionOf(pending.base) === positionOf(state);

/** Re-folding is the rollback: the view is always `confirmed`, plus `pending` only while it still reduces cleanly. */
function viewOf(confirmed: ClientRun, pending: Pending | undefined): ClientRun {
	if (pending === undefined || !appliesTo(pending, confirmed.state))
		return confirmed;
	const next = reduce(confirmed.state, pending.event);
	return next.ok ? { ...confirmed, state: next.state } : confirmed;
}

function notify(): void {
	for (const listener of listeners) listener();
}

/**
 * Purpose: Retrieves the cached workflow run for a given run ID.
 * Contract:
 * - Inputs: runId string.
 * - Outputs: ClientRun (with any optimistic event applied) if present in store, or undefined.
 * - Throws: None.
 */
export function getWorkflowRunState(runId: string): ClientRun | undefined {
	return entries.get(runId)?.view;
}

/**
 * Purpose: Retrieves the cached active workflow run for a given session.
 * Contract:
 * - Inputs: non-null sessionId of type SessionId.
 * - Outputs: ClientRun if present in store, or undefined.
 * - Throws: None.
 */
export function getWorkflowState(sessionId: SessionId): ClientRun | undefined {
	const activeRunId = activeSessionRuns.get(sessionId);
	return activeRunId === undefined
		? undefined
		: getWorkflowRunState(activeRunId);
}

/**
 * Purpose: Stores the run folded from the log for a session and runId, notifying subscribers.
 * Contract:
 * - Inputs: non-null sessionId of type SessionId, the folded ClientRun, runId string, optional seq.
 * - Outputs: void. A pending optimistic event stays only while it still applies to the new state.
 * - Throws: None.
 */
export function setWorkflowState(
	sessionId: SessionId,
	run: ClientRun,
	runId: string,
	seq?: number,
): void {
	const held = entries.get(runId)?.pending;
	// A hypothesis the log has moved past is dropped for good, so it cannot return when the run reaches that position again.
	const pending =
		held !== undefined && appliesTo(held, run.state) ? held : undefined;
	entries.set(runId, {
		confirmed: run,
		pending,
		view: viewOf(run, pending),
	});

	const lastSeq = activeSessionSeq.get(sessionId);
	if (seq === undefined || lastSeq === undefined || seq >= lastSeq) {
		activeSessionRuns.set(sessionId, runId);
		if (seq !== undefined) {
			activeSessionSeq.set(sessionId, seq);
		}
	}
	notify();
}

/**
 * Purpose: Shows a hypothetical event on a run before the log confirms it.
 * Contract:
 * - Inputs: runId and the event the host is expected to log.
 * - Outputs: void; ignored when the run is unknown or the event is illegal in its current state.
 * - Throws: None.
 */
export function applyOptimisticEvent(runId: string, event: RunEvent): void {
	const entry = entries.get(runId);
	if (entry === undefined) return;
	const pending: Pending = { event, base: entry.confirmed.state };
	entries.set(runId, {
		confirmed: entry.confirmed,
		pending,
		view: viewOf(entry.confirmed, pending),
	});
	notify();
}

/**
 * Purpose: Drops the hypothetical event of a run, so the view is the logged state again.
 * Contract: Inputs: runId. Outputs: void. Throws: None.
 */
export function rollbackOptimisticEvent(runId: string): void {
	const entry = entries.get(runId);
	if (entry === undefined) return;
	entries.set(runId, {
		confirmed: entry.confirmed,
		pending: undefined,
		view: entry.confirmed,
	});
	notify();
}

/**
 * Purpose: Clears workflow run for a session and notifies subscribers.
 * Contract:
 * - Inputs: non-null sessionId of type SessionId.
 * - Outputs: void.
 * - Throws: None.
 */
export function clearWorkflowState(sessionId: SessionId): void {
	const activeRunId = activeSessionRuns.get(sessionId);
	if (activeRunId) {
		entries.delete(activeRunId);
		activeSessionRuns.delete(sessionId);
	}
	activeSessionSeq.delete(sessionId);
	notify();
}

/**
 * Purpose: Subscribes a listener callback to workflow store modifications.
 * Contract:
 * - Inputs: listener callback function.
 * - Outputs: Cleanup unregister function.
 * - Throws: None.
 */
export function subscribeWorkflowState(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * Purpose: React hook subscribing to reactive workflow run for a specific run ID.
 * Contract:
 * - Inputs: runId string.
 * - Outputs: ClientRun or undefined.
 * - Throws: None.
 */
export function useWorkflowRunState(runId: string): ClientRun | undefined {
	return useSyncExternalStore(
		subscribeWorkflowState,
		() => getWorkflowRunState(runId),
		() => getWorkflowRunState(runId),
	);
}

/**
 * Purpose: React hook subscribing to reactive workflow run for a given session.
 * Contract:
 * - Inputs: non-null sessionId of type SessionId.
 * - Outputs: ClientRun or undefined.
 * - Throws: None.
 */
export function useWorkflowState(sessionId: SessionId): ClientRun | undefined {
	return useSyncExternalStore(
		subscribeWorkflowState,
		() => getWorkflowState(sessionId),
		() => getWorkflowState(sessionId),
	);
}

/** The `wf-run` record a conversation event carries, or undefined for any other event. */
function runRecordOf(event: SessionEventLike): RunRecord | undefined {
	if (event.type !== "command/run" || event.data.name !== RUN_RECORD_NAME)
		return undefined;
	const { args } = event.data;
	return typeof args === "string" ? parseRunRecord(args) : undefined;
}

/** What the wf-state node keeps: the folded run, absent until the definition and `init` have both arrived. */
interface RunNodeState {
	readonly run: ClientRun | undefined;
}

function projectMatches(
	matches: readonly { readonly event: SessionEventLike }[],
): ClientRun | undefined {
	const records: RunRecord[] = [];
	for (const { event } of matches) {
		const record = runRecordOf(event);
		if (record !== undefined) records.push(record);
	}
	return projectRun(records);
}

function syncStore(
	matches: readonly { readonly event: SessionEventLike }[],
	runId: string,
	seq: number,
): RunNodeState {
	const run = projectMatches(matches);
	if (run !== undefined)
		setWorkflowState(SessionId(run.state.owner), run, runId, seq);
	return { run };
}

export const workflowStateDefinition: ConversationNodeDefinition<RunNodeState> =
	{
		kind: "wf-state",
		target: "chat",
		match(event) {
			const record = runRecordOf(event);
			if (record === undefined) return null;
			if (record.kind === "def") return { id: record.def.runId, role: "start" };
			if (record.kind === "event")
				return { id: record.event.runId, role: "update" };
			return null;
		},
		start(context, match) {
			return syncStore([match], context.id, match.event.seq);
		},
		update(context, match) {
			return syncStore(context.matches, context.id, match.event.seq);
		},
		buildViewNode(context) {
			const run = context.state?.run;
			if (run === undefined) return null;
			const startMatch = context.start;
			return {
				key: context.key,
				kind: "wf-state",
				id: context.id,
				target: "chat",
				anchorSeq: startMatch ? startMatch.event.seq : 0,
				location: startMatch ? startMatch.location : { kind: "unresolved" },
				visibility: "visible",
				groupTree: "process",
				data: run,
			};
		},
	};

interface QueueNodeState {
	readonly queue: QueueRecord | undefined;
	readonly hasDefinition: boolean;
}

export const workflowQueueDefinition: ConversationNodeDefinition<QueueNodeState> =
	{
		kind: "wf-queue",
		target: "chat",
		match(event) {
			const record = runRecordOf(event);
			if (record === undefined) return null;
			if (record.kind === "queue")
				return { id: record.queue.queueId, role: "start" };
			if (record.kind === "def") return { id: record.def.runId, role: "start" };
			return null;
		},
		start(_context, match) {
			const record = runRecordOf(match.event);
			if (record?.kind === "queue")
				return { queue: record.queue, hasDefinition: false };
			if (record?.kind === "def")
				return { queue: undefined, hasDefinition: true };
			throw new Error(
				"wf-queue requires a queue or definition record to start",
			);
		},
		update(context, match) {
			const record = runRecordOf(match.event);
			if (record?.kind === "def")
				return { ...context.state, hasDefinition: true };
			if (record?.kind === "queue")
				return { ...context.state, queue: record.queue };
			return context.state;
		},
		buildViewNode(context) {
			const state = context.state;
			if (state === undefined) return null;
			const queue = state.queue;
			if (queue === undefined) return null;
			const startMatch = context.start;
			return {
				key: context.key,
				kind: "wf-queue",
				id: context.id,
				target: "chat",
				anchorSeq: startMatch ? startMatch.event.seq : 0,
				location: startMatch ? startMatch.location : { kind: "unresolved" },
				// edge case: a materialized node must hide with hidden visibility, never be withdrawn with null.
				visibility: state.hasDefinition ? "hidden" : "visible",
				groupTree: "process",
				data: queue,
			};
		},
	};

/** The display record of one kind a conversation event carries. */
function displayOf<K extends "step" | "print">(
	event: SessionEventLike,
	kind: K,
): Extract<DisplayRecord, { kind: K }> | undefined {
	const record = runRecordOf(event);
	if (record === undefined || record.kind !== "display") return undefined;
	return record.display.kind === kind
		? (record.display as Extract<DisplayRecord, { kind: K }>)
		: undefined;
}

function displayNode<K extends "wf-step" | "wf-print">(
	kind: K,
	context: {
		readonly key: string;
		readonly id: string;
		readonly start?: {
			readonly event: { readonly seq: number };
			readonly location: ChatNode<K>["location"];
		};
	},
	data: ChatNode<K>["data"],
): ChatNode<K> {
	const startMatch = context.start;
	return {
		key: context.key,
		kind,
		id: context.id,
		target: "chat",
		anchorSeq: startMatch ? startMatch.event.seq : 0,
		location: startMatch ? startMatch.location : { kind: "unresolved" },
		visibility: "visible",
		groupTree: "process",
		data,
	} as ChatNode<K>;
}

export const workflowStepDefinition: ConversationNodeDefinition<WorkflowStepChatData> =
	{
		kind: "wf-step",
		target: "chat",
		match(event) {
			const display = displayOf(event, "step");
			return display === undefined ? null : { id: display.id, role: "start" };
		},
		start(_context, match) {
			const display = displayOf(match.event, "step");
			if (display === undefined)
				throw new Error("wf-step requires a step display record to start");
			return { runId: display.runId, step: display.step, label: display.label };
		},
		update(context) {
			return context.state;
		},
		buildViewNode(context) {
			if (context.state === undefined) return null;
			return displayNode("wf-step", context, context.state);
		},
	};

export const workflowPrintDefinition: ConversationNodeDefinition<WorkflowPrintChatData> =
	{
		kind: "wf-print",
		target: "chat",
		match(event) {
			const display = displayOf(event, "print");
			return display === undefined ? null : { id: display.id, role: "start" };
		},
		start(_context, match) {
			const display = displayOf(match.event, "print");
			if (display === undefined)
				throw new Error("wf-print requires a print display record to start");
			return { runId: display.runId, text: display.text };
		},
		update(context) {
			return context.state;
		},
		buildViewNode(context) {
			if (context.state === undefined) return null;
			return displayNode("wf-print", context, context.state);
		},
	};

export interface WorkflowErrorState {
	readonly commandId: string;
	readonly name: string;
	readonly args?: string | null;
	readonly outcome?: { readonly kind: string; readonly text?: string } | null;
}

const trackedWfCommandIds = new Set<string>();

export const workflowErrorDefinition: ConversationNodeDefinition<WorkflowErrorState> =
	{
		kind: "wf-error",
		target: "chat",
		match(event) {
			if (event.type === "command/run") {
				const data = event.data as
					| {
							readonly name?: string;
							readonly commandId?: string;
							readonly args?: string;
					  }
					| undefined;
				if (
					(data?.name === "wf" ||
						data?.name === "wf-resume" ||
						data?.name === "wf-abort") &&
					data.commandId
				) {
					const id = String(data.commandId);
					trackedWfCommandIds.add(id);
					return { id, role: "start" };
				}
			}
			if (event.type === "command/done") {
				const data = event.data as { readonly commandId?: string } | undefined;
				if (
					data?.commandId &&
					trackedWfCommandIds.has(String(data.commandId))
				) {
					const id = String(data.commandId);
					trackedWfCommandIds.delete(id);
					return { id, role: "update" };
				}
			}
			return null;
		},
		start(_context, match) {
			const data = match.event.data as {
				readonly commandId: string;
				readonly name: string;
				readonly args?: string;
			};
			return {
				commandId: String(data.commandId),
				name: data.name,
				args: data.args,
				outcome: null,
			};
		},
		update(context, match) {
			const data = match.event.data as {
				readonly kind: string;
				readonly text?: string;
			};
			return {
				...context.state,
				outcome: {
					kind: data.kind,
					text: data.text,
				},
			};
		},
		buildViewNode(context) {
			if (context.state?.outcome?.kind !== "error") return null;
			const startMatch = context.start;
			return {
				key: context.key,
				kind: "wf-error",
				id: context.id,
				target: "chat",
				anchorSeq: startMatch ? startMatch.event.seq : 0,
				location: startMatch ? startMatch.location : { kind: "unresolved" },
				visibility: "visible",
				groupTree: "process",
				data: {
					name: context.state.name,
					args: context.state.args,
					text: context.state.outcome.text ?? "Command failed",
				},
			};
		},
	};

const workflowListDefinition: ConversationNodeDefinition<
	ChatNode<"wf-list">["data"]
> = {
	kind: "wf-list",
	target: "chat",
	match(event) {
		if (event.type === "command/run" && event.data.name === "wf-list") {
			return { id: event.data.commandId, role: "start" };
		}
		// edge case: command/done has no name; the assembler pairs it with a matching start by commandId.
		if (event.type === "command/done") {
			return { id: event.data.commandId, role: "update" };
		}
		return null;
	},
	start(_context, { event }) {
		if (event.type !== "command/run") {
			throw new Error("wf-list requires command/run to start");
		}
		return {
			name: event.data.name,
			args: event.data.args === undefined ? null : event.data.args,
			outcome: null,
		};
	},
	update(context, { event }) {
		if (event.type !== "command/done") return context.state;
		return {
			...context.state,
			outcome: { kind: event.data.kind, text: event.data.text },
		};
	},
	buildViewNode(context) {
		// edge case: Paged history can load settlement before command/run; no result exists until its start loads.
		if (context.state === undefined) return null;
		const first = context.matches[0];
		return {
			key: context.key,
			kind: "wf-list",
			id: context.id,
			target: "chat",
			anchorSeq: first.event.seq,
			location: first.location,
			visibility: "visible",
			groupTree: "process",
			data: context.state,
		} satisfies ChatNode<"wf-list">;
	},
};

/**
 * Purpose: Registers workflow state, step, print, error, and list conversation nodes on Cordis uiConversation service.
 * Contract:
 * - Inputs: ClientContext with uiConversation service.
 * - Outputs: Cleanup unregister function.
 * - Throws: None.
 */
export function registerWorkflowChatNodes(ctx: ClientContext): () => void {
	const unregisterState = ctx.uiConversation.events.register(
		workflowStateDefinition,
	);
	const unregisterQueue = ctx.uiConversation.events.register(
		workflowQueueDefinition,
	);
	const unregisterStep = ctx.uiConversation.events.register(
		workflowStepDefinition,
	);
	const unregisterPrint = ctx.uiConversation.events.register(
		workflowPrintDefinition,
	);
	const unregisterError = ctx.uiConversation.events.register(
		workflowErrorDefinition,
	);
	const unregisterList = ctx.uiConversation.events.register(
		workflowListDefinition,
	);
	return () => {
		unregisterState();
		unregisterQueue();
		unregisterStep();
		unregisterPrint();
		unregisterError();
		unregisterList();
	};
}
