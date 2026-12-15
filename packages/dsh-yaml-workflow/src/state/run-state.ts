/**
 * PURPOSE: The RunState union. Invalid combinations (error outside failed, wave on a terminal run) cannot be expressed.
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; I/O.
 */

import type { PauseReason } from "./events.ts";

export interface WaveProgress {
	readonly done: Readonly<Record<string, string>>;
	readonly failed: Readonly<Record<string, string>>;
}

interface RunBase {
	readonly runId: string;
	readonly owner: string;
	readonly stepCount: number;
	readonly outputs: Readonly<Record<string, string>>;
}

export interface RunningState extends RunBase {
	readonly status: "running";
	/** Step being run. */
	readonly step: number;
	readonly wave: WaveProgress | undefined;
	readonly resumedWith: string | undefined;
	/** True while the step is a re-run after an interruption or failure (not after a gate). */
	readonly rerun: boolean;
}

export interface PausedState extends RunBase {
	readonly status: "paused";
	/** Step paused on. */
	readonly step: number;
	readonly wave: WaveProgress | undefined;
	readonly reason: PauseReason;
}

/** Terminal; only reachable via explicit discard. */
export interface AbortedState extends RunBase {
	readonly status: "aborted";
	readonly step: number;
}

/** Terminal. */
export interface CompletedState extends RunBase {
	readonly status: "completed";
}

export type RunState =
	| RunningState
	| PausedState
	| AbortedState
	| CompletedState;
