/**
 * PURPOSE: Durable subagent-only output records stored on the parent session log.
 * ALLOWED: Pure Zod parsing/folding and appendPluginRecord delegation.
 * FORBIDDEN: No in-memory state, no parent wf-run mutations, no filesystem I/O.
 */

import type { Session } from "@deepseek-ai/dsh-session";
import { appendPluginRecord } from "@lukstei/dsh-util/hack/plugin-record";
import { z } from "zod";
import type { RunState } from "./state/index.ts";
import type { WorkflowStepOutputsMap } from "./types.ts";

/** Dedicated session record name, distinct from parent `wf-run` records. */
export const SUBAGENT_OUTPUT_RECORD_NAME = "wf-subagent-output" as const;

export const SubagentOutputRecordSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("contract"),
		childId: z.string().min(1),
		runId: z.string().min(1),
		stepKey: z.string().min(1),
		allowedNames: z.array(z.string().min(1)),
		active: z.boolean(),
	}),
	z.object({
		kind: z.literal("value"),
		childId: z.string().min(1),
		runId: z.string().min(1),
		stepKey: z.string().min(1),
		name: z.string().min(1),
		value: z.string().min(1),
	}),
]);

export type SubagentOutputRecord = z.infer<typeof SubagentOutputRecordSchema>;

export interface ActiveSubagentContract {
	readonly childId: string;
	readonly runId: string;
	readonly stepKey: string;
	readonly allowedNames: readonly string[];
}

export interface SessionEventLike {
	readonly type: string;
	readonly data?: unknown;
}

/** Returns the names of declared `type: string` outputs for a step. */
export function declaredStringOutputNames(
	outputs: WorkflowStepOutputsMap | undefined,
): string[] {
	if (outputs === undefined) return [];
	return Object.entries(outputs)
		.filter(([, def]) => def.type === "string")
		.map(([name]) => name);
}

/** Appends one `wf-subagent-output` record to the parent session log. */
export function writeSubagentOutputRecord(
	session: Session,
	record: SubagentOutputRecord,
): void {
	appendPluginRecord(session, {
		name: SUBAGENT_OUTPUT_RECORD_NAME,
		args: JSON.stringify(record),
		done: {
			kind: "success",
			text:
				record.kind === "contract"
					? record.active
						? `Opened subagent output contract for '${record.childId}'`
						: `Closed subagent output contract for '${record.childId}'`
					: `Saved subagent output '${record.name}'`,
		},
	});
}

function parseSubagentOutputRecord(
	event: SessionEventLike,
): SubagentOutputRecord | undefined {
	if (event.type !== "command/run" || event.data === undefined) {
		return undefined;
	}
	const data = event.data as {
		readonly name?: unknown;
		readonly args?: unknown;
	};
	if (
		data.name !== SUBAGENT_OUTPUT_RECORD_NAME ||
		typeof data.args !== "string"
	) {
		return undefined;
	}
	try {
		const parsed = SubagentOutputRecordSchema.safeParse(JSON.parse(data.args));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Finds the active output contract for `childId` in the parent session log.
 * Fails closed when closed or when the parent run is no longer running the same `runId`.
 */
export function activeSubagentContract(
	parentEvents: readonly SessionEventLike[],
	childId: string,
	parentRunState: RunState | undefined,
): ActiveSubagentContract | undefined {
	if (parentRunState === undefined || parentRunState.status !== "running") {
		return undefined;
	}
	let latest: Extract<SubagentOutputRecord, { kind: "contract" }> | undefined;
	for (const event of parentEvents) {
		const record = parseSubagentOutputRecord(event);
		if (record?.kind === "contract" && record.childId === childId) {
			latest = record;
		}
	}
	if (
		latest === undefined ||
		!latest.active ||
		latest.runId !== parentRunState.runId
	) {
		return undefined;
	}
	return {
		childId: latest.childId,
		runId: latest.runId,
		stepKey: latest.stepKey,
		allowedNames: latest.allowedNames,
	};
}

/** Reports whether `childId` has ever had a contract record on `parentEvents`. */
export function hasSubagentContractRecord(
	parentEvents: readonly SessionEventLike[],
	childId: string,
): boolean {
	for (const event of parentEvents) {
		const record = parseSubagentOutputRecord(event);
		if (record?.kind === "contract" && record.childId === childId) {
			return true;
		}
	}
	return false;
}

/** Folds `{ kind: "value" }` records matching `(childId, stepKey)`; last write wins. */
export function readSubagentOutputs(
	parentEvents: readonly SessionEventLike[],
	childId: string,
	stepKey: string,
): Record<string, string> {
	const result: Record<string, string> = {};
	for (const event of parentEvents) {
		const record = parseSubagentOutputRecord(event);
		if (
			record?.kind === "value" &&
			record.childId === childId &&
			record.stepKey === stepKey
		) {
			result[record.name] = record.value;
		}
	}
	return result;
}

/**
 * Validates and persists one `save_output(name, value)` call from a subagent.
 * Returns immediate structured feedback so the child can correct invalid calls in-turn.
 */
export function saveSubagentOutput(input: {
	readonly parentSession: Session;
	readonly parentEvents: readonly SessionEventLike[];
	readonly parentRunState: RunState | undefined;
	readonly childId: string;
	readonly name: string;
	readonly value: string;
}): { readonly success: boolean; readonly message: string } {
	const contract = activeSubagentContract(
		input.parentEvents,
		input.childId,
		input.parentRunState,
	);
	if (contract === undefined) {
		return {
			success: false,
			message: "No active workflow output contract for this subagent step",
		};
	}
	if (!contract.allowedNames.includes(input.name)) {
		const expected = contract.allowedNames.join(", ");
		return {
			success: false,
			message: `Output '${input.name}' is not a declared string output for this subagent step. Expected one of: ${expected}`,
		};
	}
	if (input.value.length === 0) {
		return {
			success: false,
			message: `Output '${input.name}' cannot be empty`,
		};
	}
	writeSubagentOutputRecord(input.parentSession, {
		kind: "value",
		childId: contract.childId,
		runId: contract.runId,
		stepKey: contract.stepKey,
		name: input.name,
		value: input.value,
	});
	return {
		success: true,
		message: `Successfully saved output '${input.name}'`,
	};
}
