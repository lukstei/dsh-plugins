/**
 * PURPOSE: The I/O boundary of the new runner: everything the step loop needs from the outside world.
 * ALLOWED: type imports from the state/ surface and the document types.
 * FORBIDDEN: Imports from legacy runner/effects/fold files; implementations.
 */

import type { RunEvent, RunState } from "../state/index.ts";
import type {
	FileOutputBase,
	FileSnapshot,
	ModelShortcutMap,
	SubagentConfig,
	SubagentDispatchResult,
	WorkflowStepOutputsMap,
} from "../types.ts";

/** A display record next to the state events (the step banner, a print step's text); `step` is the step it shows. */
export type DisplayRecord =
	| {
			readonly kind: "step";
			readonly id: string;
			readonly runId: string;
			readonly step: number;
			readonly label: string;
	  }
	| {
			readonly kind: "print";
			readonly id: string;
			readonly runId: string;
			readonly step: number;
			readonly text: string;
	  };

/** One subagent run: a step, or one item of a `foreach` step. */
export interface SubagentRequest {
	readonly stepLabel: string;
	readonly promptText: string;
	readonly config: SubagentConfig;
	readonly outputs: WorkflowStepOutputsMap | undefined;
	readonly output: string | undefined;
	readonly resolvedOutputPaths: Readonly<Record<string, string>>;
	/** The `record` of this item's last failure, so the adapter can continue that child; undefined on a first try. */
	readonly previousFailure: string | undefined;
}

/**
 * A subagent that ended without a result.
 * `message` is shown to the user; `record` is stored in the log as the item's failure and handed back as
 * `previousFailure` on the retry. Only the adapter that throws it reads `record`.
 */
export class SubagentFailure extends Error {
	readonly record: string;
	constructor(message: string, record: string) {
		super(message);
		this.name = "SubagentFailure";
		this.record = record;
	}
}

export interface RunPorts {
	/** Shortcut names a subagent step's `model` may use. */
	readonly modelShortcuts: ModelShortcutMap;
	/** The owner's current run state, folded from the log. Undefined before `init`. */
	state(): RunState | undefined;
	/** Appends one event to the log. The next `state()` reflects it. */
	append(event: RunEvent): void;
	/** Appends a display record. */
	record(record: DisplayRecord): void;
	/**
	 * Sends a prompt to the agent and waits for its turn.
	 * Outputs: `stopped` is true when the turn ended without finishing, with no abort signal (a user stop, D3).
	 */
	dispatchPrompt(
		promptText: string,
		stepLabel: string,
	): Promise<{ readonly stopped: boolean }>;
	/**
	 * Runs one subagent to its result.
	 * Throws: `SubagentFailure` when the child ended without a result; abort and inactive-context errors propagate as they are.
	 */
	dispatchSubagent(
		request: SubagentRequest,
		signal: AbortSignal,
	): Promise<SubagentDispatchResult>;
	/** Captures freshness metadata for a file output before dispatch (undefined if absent or not a regular file). */
	snapshotFile?(resolvedPath: string): Promise<FileSnapshot | undefined>;
	/** Whether a declared file output exists, is non-empty, and (when `since` is provided) changed since that snapshot. */
	checkFileWritten(
		resolvedPath: string,
		since?: FileSnapshot,
	): Promise<boolean>;
	/** Resolves a declared output path against its base. */
	resolveOutputPath(path: string, base: FileOutputBase): string;
	/** Ensures the scratch directory exists. */
	ensureScratchDirectory(): Promise<string>;
}
