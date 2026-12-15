/**
 * PURPOSE: Pure transition function for run state (spec section 5).
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Imports from legacy files; I/O; reading time or randomness.
 */

import type { PauseReason, RunEvent } from "./events.ts";
import type {
	PausedState,
	RunningState,
	RunState,
	WaveProgress,
} from "./run-state.ts";

export type ReduceResult =
	| { readonly ok: true; readonly state: RunState }
	| { readonly ok: false; readonly reason: string };

const rejected = (reason: string): ReduceResult => ({ ok: false, reason });
const accepted = (state: RunState): ReduceResult => ({ ok: true, state });

function initState(event: Extract<RunEvent, { type: "init" }>): RunState {
	return {
		status: "running",
		runId: event.runId,
		owner: event.owner,
		stepCount: event.stepCount,
		outputs: {},
		step: 0,
		wave: undefined,
		resumedWith: undefined,
		rerun: false,
	};
}

function withWave(
	wave: WaveProgress | undefined,
	kind: "done" | "failed",
	item: string,
	text: string,
): WaveProgress {
	const base = wave ?? { done: {}, failed: {} };
	return kind === "done"
		? { done: { ...base.done, [item]: text }, failed: omit(base.failed, item) }
		: { done: omit(base.done, item), failed: { ...base.failed, [item]: text } };
}

/** Wave items are keyed `<step>:<item>` so the steps of one wave keep their results apart. */
export function waveItemKey(step: number, item: number | undefined): string {
	return `${step}:${item === undefined ? "_" : item}`;
}

/** Forgets the items of one step; the wave disappears with its last item. */
function dropStepWave(
	wave: WaveProgress | undefined,
	step: number,
): WaveProgress | undefined {
	if (wave === undefined) return undefined;
	const keep = (record: Readonly<Record<string, string>>) =>
		Object.fromEntries(
			Object.entries(record).filter(([key]) => !key.startsWith(`${step}:`)),
		);
	const next = { done: keep(wave.done), failed: keep(wave.failed) };
	return Object.keys(next.done).length + Object.keys(next.failed).length === 0
		? undefined
		: next;
}

function omit(
	record: Readonly<Record<string, string>>,
	key: string,
): Record<string, string> {
	const { [key]: _removed, ...rest } = record;
	return rest;
}

function reduceLive(
	state: RunningState | PausedState,
	event: RunEvent,
): ReduceResult {
	switch (event.type) {
		case "init":
			return rejected("init for an existing run");
		case "output":
			return accepted({
				...state,
				outputs: { ...state.outputs, [event.name]: event.value },
			});
		case "wave-item-done":
			return accepted({
				...state,
				wave: withWave(state.wave, "done", event.item, event.value),
			});
		case "wave-item-failed":
			return accepted({
				...state,
				wave: withWave(state.wave, "failed", event.item, event.error),
			});
		case "aborted":
			return accepted({
				status: "aborted",
				runId: state.runId,
				owner: state.owner,
				stepCount: state.stepCount,
				outputs: state.outputs,
				step: state.step,
			});
		default:
			return state.status === "running"
				? reduceRunning(state, event)
				: reducePaused(state, event);
	}
}

/** D5: a gate resumes after the gated step; interrupted and failed pauses re-run the paused step. */
function expectedResumeAt(step: number, kind: PauseReason["kind"]): number {
	return kind === "gate" ? step + 1 : step;
}

function reduceRunning(state: RunningState, event: RunEvent): ReduceResult {
	switch (event.type) {
		case "step-completed": {
			if (event.step !== state.step)
				return rejected(
					`step-completed for step ${event.step} while on ${state.step}`,
				);
			const next = state.step + 1;
			if (next >= state.stepCount) {
				return accepted({
					status: "completed",
					runId: state.runId,
					owner: state.owner,
					stepCount: state.stepCount,
					outputs: state.outputs,
				});
			}
			return accepted({
				...state,
				step: next,
				wave: dropStepWave(state.wave, state.step),
				resumedWith: undefined,
				rerun: false,
			});
		}
		case "paused":
			if (
				event.reason.resumeAt !==
				expectedResumeAt(state.step, event.reason.kind)
			)
				return rejected(
					`resumeAt ${event.reason.resumeAt} contradicts ${event.reason.kind} pause on step ${state.step}`,
				);
			return accepted({
				status: "paused",
				runId: state.runId,
				owner: state.owner,
				stepCount: state.stepCount,
				outputs: state.outputs,
				step: state.step,
				// A gated step has finished, so its wave entries are spent; any other pause re-runs the step with them.
				wave:
					event.reason.kind === "gate"
						? dropStepWave(state.wave, state.step)
						: state.wave,
				reason: event.reason,
			});
		case "resumed":
			return rejected("resumed while running");
		default:
			return rejected(`${event.type} is illegal while running`);
	}
}

function reducePaused(state: PausedState, event: RunEvent): ReduceResult {
	if (event.type !== "resumed")
		return rejected(`${event.type} is illegal while paused`);
	const at = state.reason.resumeAt;
	if (at >= state.stepCount) {
		// A gate on the last step resumes past the end: nothing is left to run.
		return accepted({
			status: "completed",
			runId: state.runId,
			owner: state.owner,
			stepCount: state.stepCount,
			outputs: state.outputs,
		});
	}
	return accepted({
		status: "running",
		runId: state.runId,
		owner: state.owner,
		stepCount: state.stepCount,
		outputs: state.outputs,
		step: at,
		wave: state.wave,
		resumedWith: event.hint,
		rerun: state.reason.kind !== "gate",
	});
}

/**
 * Purpose: Pure transition of a run state by one event (spec section 5).
 * Contract:
 * - Inputs: `state` is undefined before the run's `init`; `event` is a schema-valid event.
 * - Outputs: `{ok: true, state}` for a legal transition; `{ok: false, reason}` for an illegal one (state unchanged).
 *   Terminal states and events of another run or owner are rejected.
 * - Throws: None.
 */
export function reduce(
	state: RunState | undefined,
	event: RunEvent,
): ReduceResult {
	if (state === undefined) {
		return event.type === "init"
			? accepted(initState(event))
			: rejected(`${event.type} before init`);
	}
	if (event.runId !== state.runId || event.owner !== state.owner)
		return rejected("event for another run");
	if (state.status === "completed" || state.status === "aborted")
		return rejected(`${event.type} after terminal ${state.status}`);
	return reduceLive(state, event);
}
