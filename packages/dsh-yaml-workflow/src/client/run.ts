/**
 * PURPOSE: The client's view of one workflow run: its definition plus the state folded from the session log.
 * ALLOWED: the state core and record format, pure functions.
 * FORBIDDEN: React, store access, I/O.
 */

import type { RunDefinition, RunRecord } from "../runner/records.ts";
import { fold, type RunState } from "../state/index.ts";
import type { WorkflowDocument, WorkflowInvocation } from "../types.ts";

export interface ClientRun {
	readonly workflow: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
	readonly state: RunState;
}

/**
 * Purpose: Fold the records of one run into its client view.
 * Contract: Inputs: the run's records in log order. Outputs: undefined until the definition and a valid `init` are both
 * present (paged history can deliver them out of order); otherwise the definition with the owner-scoped fold of its events.
 * Throws: None.
 */
export function projectRun(
	records: readonly RunRecord[],
): ClientRun | undefined {
	let def: RunDefinition | undefined;
	const events: unknown[] = [];
	for (const record of records) {
		if (record.kind === "def") def ??= record.def;
		else if (record.kind === "event") events.push(record.event);
	}
	if (def === undefined) return undefined;
	const { state } = fold(events, def.owner);
	if (state === undefined) return undefined;
	return { workflow: def.workflow, invocation: def.invocation, state };
}
