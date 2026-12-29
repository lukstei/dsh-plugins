/**
 * PURPOSE: The RunState union. Invalid combinations (error outside failed, wave on a terminal run) cannot be expressed.
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; I/O.
 */

import type { PauseReason } from "./events.ts";

export interface WaveProgress {
	done: Record<string, string>;
	failed: Record<string, string>;
}

interface RunBase {
	runId: string;
	owner: string;
	stepCount: number;
	outputs: Record<string, string>;
}

export interface RunningState extends RunBase {
	status: "running";
	/** Step being run. */
	step: number;
	wave: WaveProgress | undefined;
	resumedWith: string | undefined;
	/** True while the step is a re-run after an interruption or failure (not after a gate). */
	rerun: boolean;
}

export interface PausedState extends RunBase {
	status: "paused";
	/** Step paused on. */
	step: number;
	wave: WaveProgress | undefined;
	reason: PauseReason;
}

/** Terminal; only reachable via explicit discard. */
export interface AbortedState extends RunBase {
	status: "aborted";
	step: number;
}

/** Terminal. */
export interface CompletedState extends RunBase {
	status: "completed";
}

export type RunState =
	RunningState | PausedState | AbortedState | CompletedState;
