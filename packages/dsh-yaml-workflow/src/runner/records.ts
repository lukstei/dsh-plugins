/**
 * PURPOSE: Storage format of new-runner runs inside the session log (one `wf-run` record per fact).
 * ALLOWED: type imports of the state surface and document types, zod-free JSON handling.
 * FORBIDDEN: I/O; reading other record formats.
 */

import type { RunEvent } from "../state/index.ts";
import type { WorkflowDocument, WorkflowInvocation } from "../types.ts";
import type { DisplayRecord } from "./ports.ts";

export const RUN_RECORD_NAME = "wf-run" as const;

/** What a run needs to resume: the document and invocation the legacy `init` payload used to carry. */
export interface RunDefinition {
	readonly runId: string;
	readonly owner: string;
	readonly workflow: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
}

export type QueueState = "queued" | "failed" | "cancelled";

/**
 * Presentation-only record of a `/wf` command accepted while the agent is busy.
 * It does not participate in `fold` or `projectRun`; the run's `def` with the same `runId` supersedes it.
 */
export interface QueueRecord {
	readonly queueId: string;
	readonly runId: string;
	readonly owner: string;
	readonly state: QueueState;
	readonly rawInput: string;
	readonly error?: string;
}

export type RunRecord =
	| { readonly kind: "event"; readonly event: RunEvent }
	| { readonly kind: "def"; readonly def: RunDefinition }
	| { readonly kind: "display"; readonly display: DisplayRecord }
	| { readonly kind: "queue"; readonly queue: QueueRecord };

type LogEntry = { readonly type: string; readonly data?: unknown };

function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null;
}

function isQueueState(value: unknown): value is QueueState {
	return value === "queued" || value === "failed" || value === "cancelled";
}

function isQueueRecord(value: unknown): value is QueueRecord {
	if (!isObject(value)) return false;
	if (
		!("queueId" in value) ||
		typeof value.queueId !== "string" ||
		value.queueId.length === 0
	)
		return false;
	if (
		!("runId" in value) ||
		typeof value.runId !== "string" ||
		value.runId.length === 0
	)
		return false;
	if (
		!("owner" in value) ||
		typeof value.owner !== "string" ||
		value.owner.length === 0
	)
		return false;
	if (!("state" in value) || !isQueueState(value.state)) return false;
	if (!("rawInput" in value) || typeof value.rawInput !== "string")
		return false;
	if (
		"error" in value &&
		value.error !== undefined &&
		typeof value.error !== "string"
	)
		return false;
	return true;
}

/**
 * Shape check of one parsed record. Event payloads stay unchecked on purpose so `fold` reports malformed ones;
 * a definition must carry the owner and run id the lookups read.
 */
function isRunRecord(value: unknown): value is RunRecord {
	if (!isObject(value) || !("kind" in value)) return false;
	switch (value.kind) {
		case "event":
			return "event" in value;
		case "display":
			return "display" in value;
		case "queue":
			return "queue" in value && isQueueRecord(value.queue);
		case "def":
			return (
				"def" in value &&
				isObject(value.def) &&
				"owner" in value.def &&
				typeof value.def.owner === "string" &&
				"runId" in value.def &&
				typeof value.def.runId === "string" &&
				"workflow" in value.def &&
				isObject(value.def.workflow) &&
				"invocation" in value.def &&
				isObject(value.def.invocation)
			);
		default:
			return false;
	}
}

/** Parses the `args` of one `wf-run` command; undefined for a truncated or foreign payload. */
export function parseRunRecord(args: string): RunRecord | undefined {
	try {
		const parsed: unknown = JSON.parse(args);
		return isRunRecord(parsed) ? parsed : undefined;
	} catch {
		// edge case: a truncated record must not hide the rest of the log.
		return undefined;
	}
}

/** Parses every `wf-run` record of a session log; other entries and unparsable args are skipped. */
function readRecords(log: readonly LogEntry[]): RunRecord[] {
	const records: RunRecord[] = [];
	for (const entry of log) {
		if (entry.type !== "command/run") continue;
		const data = entry.data as { name?: unknown; args?: unknown } | undefined;
		if (data?.name !== RUN_RECORD_NAME || typeof data.args !== "string")
			continue;
		const record = parseRunRecord(data.args);
		if (record !== undefined) records.push(record);
	}
	return records;
}

/** Raw events in log order, for `fold`. Malformed ones stay raw so `fold` reports them. */
export function readRunEvents(log: readonly LogEntry[]): unknown[] {
	return readRecords(log).flatMap((record) =>
		record.kind === "event" ? [record.event] : [],
	);
}

/** Queue presentation records in log order; other record kinds are skipped. */
export function readQueueRecords(log: readonly LogEntry[]): QueueRecord[] {
	return readRecords(log).flatMap((record) =>
		record.kind === "queue" ? [record.queue] : [],
	);
}

/** The latest definition recorded for a run of `owner`. */
export function readRunDefinition(
	log: readonly LogEntry[],
	owner: string,
	runId: string,
): RunDefinition | undefined {
	let found: RunDefinition | undefined;
	for (const record of readRecords(log)) {
		if (
			record.kind === "def" &&
			record.def.owner === owner &&
			record.def.runId === runId
		)
			found = record.def;
	}
	return found;
}
