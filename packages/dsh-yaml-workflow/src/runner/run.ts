/**
 * PURPOSE: The thin step loop of the new runner: performs I/O through ports and records every outcome as events.
 * ALLOWED: ports, the outcome mapping, the state/ surface, parser helpers and document types.
 * FORBIDDEN: Imports from legacy runner/effects/fold/transitions files; deciding state other than by appending events.
 */

import { isInactiveContextError } from "@lukstei/dsh-util/hack/cordis-inactive-context";
import { isRecord } from "@lukstei/dsh-util/json";
import {
	formatOutputRetryPrompt,
	interpolateTemplate,
	type OutputRetryMissingItem,
	parseListOutput,
	reachableStepIndices,
	stepDisplayPosition,
} from "../parser.ts";
import type { RunningState, RunState } from "../state/index.ts";
import type {
	FileSnapshot,
	WorkflowDocument,
	WorkflowInvocation,
	WorkflowStepOutputsMap,
} from "../types.ts";
import {
	outcomeToEvents,
	type StepOutcome,
	type StopSignal,
} from "./outcome.ts";
import { templateOutputs } from "./outputs.ts";
import { type RunPorts, SubagentFailure } from "./ports.ts";
import { planStep } from "./prompt-step.ts";
import {
	collectStepOutputs,
	encodeWaveResult,
	planSubagentStep,
	type SubagentItem,
	type SubagentPlan,
	type SubagentStepDef,
	waveStepIndices,
} from "./subagent.ts";

const MAX_OUTPUT_ATTEMPTS = 3;

export interface RunResult {
	readonly kind: "success" | "error";
	readonly text: string;
}

export interface RunOptions {
	readonly ports: RunPorts;
	readonly doc: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
	readonly signal: AbortSignal;
	/** Selects the wording of failure messages. */
	readonly action: "execution" | "resume";
}

interface AttemptResult {
	readonly finished: boolean;
	readonly gate: string | undefined;
	readonly silentStop: boolean;
}

function extractErrorMessage(err: unknown): string {
	return (err instanceof Error ? err.message : String(err)) || "Unknown error";
}

function isAbortError(err: unknown): boolean {
	if (err instanceof Error && err.name === "AbortError") return true;
	if (isRecord(err)) {
		const code = err.code;
		return (
			code === "ABORTED" ||
			code === "TOOL_ABORTED" ||
			code === "TOOL_ABORTED_BEFORE_DISPATCH"
		);
	}
	return false;
}

function stopSignal(signal: AbortSignal): StopSignal {
	if (!signal.aborted) return "none";
	const reason = signal.reason as { kind?: string } | undefined;
	return reason?.kind === "pause" ? "pause" : "discard";
}

function currentRunning(ports: RunPorts): RunningState {
	const state = ports.state();
	if (state === undefined || state.status !== "running")
		throw new Error(
			`The runner needs a running run, found ${state?.status ?? "none"}`,
		);
	return state;
}

/** The result a final state reports, in the wording of the legacy runner (D8 keeps the result kinds). */
export function resultFor(
	state: RunState,
	doc: WorkflowDocument,
	invocation: WorkflowInvocation,
	action: RunOptions["action"],
): RunResult {
	const reachable = reachableStepIndices(doc, invocation.resolvedArgs);
	const total = reachable.length;
	switch (state.status) {
		case "completed":
			return { kind: "success", text: `Completed workflow (${total} steps)` };
		case "aborted": {
			const pos = stepDisplayPosition(state.step, reachable) ?? {
				index: state.step,
				total: doc.steps.length,
			};
			return {
				kind: "error",
				text: `Workflow aborted at step ${pos.index + 1}/${pos.total}`,
			};
		}
		case "paused": {
			const reason = state.reason;
			if (reason.kind === "gate")
				return {
					kind: "success",
					text: "Workflow paused at a gate. Resume with /wf-resume",
				};
			const pos = stepDisplayPosition(state.step, reachable) ?? {
				index: state.step,
				total: doc.steps.length,
			};
			if (reason.kind === "interrupted")
				return {
					kind: "success",
					text: `Workflow paused at step ${pos.index + 1}/${pos.total}. Resume with /wf-resume`,
				};
			return {
				kind: "error",
				text: `Workflow ${action} failed at step ${pos.index + 1}/${pos.total}: ${reason.error}. Fix the cause, then press Retry or run /wf-resume`,
			};
		}
		case "running":
			throw new Error("A settled run cannot be running");
	}
}

/**
 * Purpose: Drive a running run to its next resting state (completed, paused or aborted).
 * Contract:
 * - Inputs: ports whose state is `running` (after `init` or `resumed`), the document, its invocation and the abort signal.
 *   A signal reason of `{kind: "pause"}` pauses; any other abort discards.
 * - Outputs: the result of the final state. Every state change is an appended event; the loop keeps no state of its own.
 * - Throws: Programming errors only (a run that is not running). Step failures become `paused/failed` events.
 *   Consecutive subagent steps (up to the first gated one) dispatch together as a wave; each item's result is logged as it
 *   finishes, so a pause or failure keeps the finished siblings. The loop remembers only which items it already
 *   dispatched in this call, so a failed item is retried by the next call (a resume), never by the same one.
 */
export async function runSteps(options: RunOptions): Promise<RunResult> {
	const { ports, doc, invocation, signal, action } = options;
	const hasScratchOutput = doc.steps.some(
		(step) =>
			step.kind !== "print" &&
			step.outputs !== undefined &&
			Object.values(step.outputs).some(
				(o) => o.type === "file" && o.base === "scratch",
			),
	);
	if (hasScratchOutput) await ports.ensureScratchDirectory();

	let hint = currentRunning(ports).resumedWith;
	/** Items dispatched by this call: the failure message of the attempt, or undefined when it did not fail. */
	const attempted = new Map<string, string | undefined>();
	while (true) {
		const state = currentRunning(ports);
		const outcome = await attempt(state, signal);
		for (const event of outcomeToEvents(state, outcome)) ports.append(event);
		const next = ports.state();
		if (next === undefined) throw new Error("The run vanished from the log");
		if (outcome.gated && outcome.finished)
			ports.record({
				kind: "step",
				id: `wf-step-${invocation.runId}-${state.step}-gate`,
				runId: invocation.runId,
				step: state.step,
				label: `Paused at gate: ${outcome.gateText}`,
			});
		if (next.status !== "running")
			return resultFor(next, doc, invocation, action);
	}

	async function attempt(
		state: RunningState,
		stepSignal: AbortSignal,
	): Promise<StepOutcome & { readonly gateText: string | undefined }> {
		const base = {
			gated: false,
			inactiveContext: false,
			silentStop: false,
			error: undefined,
			gateText: undefined,
		};
		if (stepSignal.aborted)
			return {
				...base,
				finished: false,
				signal: stopSignal(stepSignal),
			};
		try {
			const result = await runStep(state, stepSignal);
			return {
				...base,
				finished: result.finished,
				gated: result.finished && result.gate !== undefined,
				gateText: result.gate,
				silentStop: result.silentStop,
				signal: stopSignal(stepSignal),
			};
		} catch (err: unknown) {
			const inactive = isInactiveContextError(err);
			const aborted = isAbortError(err);
			return {
				...base,
				finished: false,
				signal: stopSignal(stepSignal),
				inactiveContext: inactive,
				silentStop: aborted && !stepSignal.aborted,
				error: inactive || aborted ? undefined : extractErrorMessage(err),
			};
		}
	}

	async function runStep(
		state: RunningState,
		stepSignal: AbortSignal,
	): Promise<AttemptResult> {
		const stepIndex = state.step;
		const step = doc.steps[stepIndex];
		if (step.kind === "subagent")
			return runSubagentStep(state, step, stepSignal);
		const outputs = templateOutputs(doc, state.outputs);
		const resolvedOutputPaths = resolveFilePaths(
			step.kind === "prompt" ? step.outputs : undefined,
			invocation.resolvedArgs,
			outputs,
		);
		const plan = planStep({
			doc,
			invocation,
			stepIndex,
			step,
			outputs,
			resolvedOutputPaths,
			rerun: state.rerun,
			instructions: hint,
		});
		if (plan.kind === "skip")
			return { finished: true, gate: undefined, silentStop: false };
		if (plan.kind === "print") {
			ports.record({
				kind: "print",
				id: `wf-print-${invocation.runId}-${stepIndex}`,
				runId: invocation.runId,
				step: stepIndex,
				text: plan.text,
			});
			return { finished: true, gate: undefined, silentStop: false };
		}
		ports.record({
			kind: "step",
			id: `wf-step-${invocation.runId}-${stepIndex}`,
			runId: invocation.runId,
			step: stepIndex,
			label: plan.stepLabel,
		});
		// The resume hint belongs to the first prompt this invocation dispatches, not to a skipped step.
		hint = undefined;
		const turn = await ports.dispatchPrompt(plan.promptText, plan.stepLabel);
		if (stepSignal.aborted || turn.stopped)
			return { finished: false, gate: undefined, silentStop: turn.stopped };
		if (step.kind === "prompt" && step.outputs !== undefined) {
			const verified = await verifyOutputs({
				stepIndex,
				stepName: step.name,
				stepLabel: plan.stepLabel,
				declared: step.outputs,
				resolvedOutputPaths,
				signal: stepSignal,
			});
			if (verified !== "verified")
				return {
					finished: false,
					gate: undefined,
					silentStop: verified === "silent-stop",
				};
		}
		return { finished: true, gate: plan.gate, silentStop: false };
	}

	function planSubagent(
		stepIndex: number,
		step: SubagentStepDef,
		raw: Readonly<Record<string, string>>,
	): SubagentPlan {
		const outputs = templateOutputs(doc, raw);
		return planSubagentStep({
			doc,
			invocation,
			stepIndex,
			step,
			outputs,
			resolvedOutputPaths: resolveFilePaths(
				step.outputs,
				invocation.resolvedArgs,
				outputs,
			),
			modelShortcuts: ports.modelShortcuts,
		});
	}

	function appendWaveEvent(
		event:
			| { readonly type: "wave-item-done"; readonly value: string }
			| { readonly type: "wave-item-failed"; readonly error: string },
		item: string,
	): void {
		const state = currentRunning(ports);
		ports.append({ ...event, item, runId: state.runId, owner: state.owner });
	}

	/** Dispatches every undone item of the wave that starts at the current step, in parallel, logging each result. */
	async function dispatchWave(
		state: RunningState,
		stepSignal: AbortSignal,
	): Promise<void> {
		const outputs = templateOutputs(doc, state.outputs);
		const pending: {
			item: SubagentItem;
			step: SubagentStepDef;
			index: number;
		}[] = [];
		for (const index of waveStepIndices(doc, state.step, invocation, outputs)) {
			const step = doc.steps[index] as SubagentStepDef;
			const plan = planSubagent(index, step, state.outputs);
			if (plan.kind === "skip") continue;
			for (const item of plan.items)
				if (
					state.wave?.done[item.key] === undefined &&
					!attempted.has(item.key)
				)
					pending.push({ item, step, index });
		}
		for (const { item, index } of pending) {
			attempted.set(item.key, undefined);
			ports.record({
				kind: "step",
				id: `wf-step-${invocation.runId}-${item.key.replace(":_", "").replace(":", "-")}`,
				runId: invocation.runId,
				step: index,
				label: item.request.stepLabel,
			});
		}
		let terminal: { readonly error: unknown } | undefined;
		await Promise.all(
			pending.map(async ({ item, step }) => {
				try {
					const result = await ports.dispatchSubagent(
						{
							...item.request,
							previousFailure: currentRunning(ports).wave?.failed[item.key],
						},
						stepSignal,
					);
					// The run is pausing: the result is not trusted, so the item stays pending for the retry.
					if (stepSignal.aborted) return;
					appendWaveEvent(
						{ type: "wave-item-done", value: encodeWaveResult(step, result) },
						item.key,
					);
				} catch (err: unknown) {
					if (isAbortError(err) || isInactiveContextError(err)) {
						terminal ??= { error: err };
						return;
					}
					if (stepSignal.aborted) return;
					const message = extractErrorMessage(err);
					attempted.set(item.key, `${item.request.stepLabel}: ${message}`);
					appendWaveEvent(
						{
							type: "wave-item-failed",
							error: err instanceof SubagentFailure ? err.record : message,
						},
						item.key,
					);
				}
			}),
		);
		// A cancellation or an unloaded context is not a step failure: the attempt reports it as an interruption.
		if (terminal !== undefined) throw terminal.error;
	}

	async function runSubagentStep(
		state: RunningState,
		step: SubagentStepDef,
		stepSignal: AbortSignal,
	): Promise<AttemptResult> {
		const stepIndex = state.step;
		const plan = planSubagent(stepIndex, step, state.outputs);
		if (plan.kind === "skip")
			return { finished: true, gate: undefined, silentStop: false };
		// R10a: snapshot pre-existing file outputs before initial dispatch so stale artifacts cannot satisfy the check.
		// On retry (item previously failed), leave baseline unset so a file written by an earlier attempt is accepted.
		const baselines = new Map<string, FileSnapshot | undefined>();
		if (
			ports.snapshotFile !== undefined &&
			plan.items.length === 1 &&
			state.wave?.failed[plan.items[0].key] === undefined
		) {
			for (const resolved of Object.values(plan.resolvedOutputPaths)) {
				baselines.set(resolved, await ports.snapshotFile(resolved));
			}
		}
		await dispatchWave(state, stepSignal);
		if (stepSignal.aborted)
			return { finished: false, gate: undefined, silentStop: false };
		const done = currentRunning(ports).wave?.done ?? {};
		if (plan.items.some((item) => done[item.key] === undefined)) {
			const failures = [...attempted.values()].filter(
				(message): message is string => message !== undefined,
			);
			throw new Error(
				failures.length > 0
					? `${failures.length} of ${attempted.size} subagent step(s) failed: ${failures.join("; ")}`
					: `Subagent step ${stepIndex + 1} did not produce a result`,
			);
		}
		const collected = collectStepOutputs({
			step,
			stepIndex,
			items: plan.items.map((item) => ({
				key: item.key,
				stored: done[item.key],
			})),
			resolvedOutputPaths: plan.resolvedOutputPaths,
		});
		if (collected.kind === "invalid") {
			appendWaveEvent(
				{ type: "wave-item-failed", error: collected.message },
				collected.itemKey,
			);
			throw new Error(collected.message);
		}
		for (const file of collected.files)
			if (
				!(await ports.checkFileWritten(file.path, baselines.get(file.path)))
			) {
				const message = `Step ${stepIndex + 1} subagent output verification failed: declared outputs were missing or unwritten`;
				// edge case: single-item step owns file outputs; mark it failed so /wf-resume re-dispatches the producer.
				if (plan.items.length === 1) {
					appendWaveEvent(
						{ type: "wave-item-failed", error: message },
						plan.items[0].key,
					);
				}
				throw new Error(message);
			}
		const { runId, owner } = currentRunning(ports);
		for (const { name, value } of [
			...collected.values,
			...collected.files.map((file) => ({ name: file.name, value: file.path })),
		])
			ports.append({ type: "output", runId, owner, name, value });
		return { finished: true, gate: plan.gate, silentStop: false };
	}

	function resolveFilePaths(
		defs: WorkflowStepOutputsMap | undefined,
		args: Record<string, string>,
		outputs: ReturnType<typeof templateOutputs>,
	): Record<string, string> {
		const resolved: Record<string, string> = {};
		if (defs === undefined) return resolved;
		for (const [name, def] of Object.entries(defs)) {
			if (def.type === "file")
				resolved[name] = ports.resolveOutputPath(
					interpolateTemplate(def.path, args, outputs),
					def.base,
				);
		}
		return resolved;
	}

	/** Checks every declared output, re-prompting up to the attempt limit; throws when outputs stay missing. */
	async function verifyOutputs(input: {
		readonly stepIndex: number;
		readonly stepName: string;
		readonly stepLabel: string;
		readonly declared: WorkflowStepOutputsMap;
		readonly resolvedOutputPaths: Readonly<Record<string, string>>;
		readonly signal: AbortSignal;
	}): Promise<"verified" | "aborted" | "silent-stop"> {
		const verified = new Set<string>();
		for (let attempt = 1; attempt <= MAX_OUTPUT_ATTEMPTS; attempt++) {
			const raw = currentRunning(ports).outputs;
			const missing: OutputRetryMissingItem[] = [];
			for (const [name, def] of Object.entries(input.declared)) {
				if (verified.has(name)) continue;
				if (def.type === "file") {
					const resolved = input.resolvedOutputPaths[name];
					if (await ports.checkFileWritten(resolved)) {
						verified.add(name);
						const state = currentRunning(ports);
						ports.append({
							type: "output",
							runId: state.runId,
							owner: state.owner,
							name,
							value: resolved,
						});
					} else missing.push({ name, type: "file", resolvedPath: resolved });
				} else if (def.type === "list") {
					const captured = raw[name];
					if (
						captured !== undefined &&
						parseListOutput(name, captured, def).kind === "success"
					)
						verified.add(name);
					else missing.push({ name, type: "list" });
				} else if (raw[name] !== undefined) verified.add(name);
				else missing.push({ name, type: "string" });
			}
			if (missing.length === 0) return "verified";
			if (attempt < MAX_OUTPUT_ATTEMPTS) {
				const pos = stepDisplayPosition(
					input.stepIndex,
					reachableStepIndices(doc, invocation.resolvedArgs),
				) ?? { index: input.stepIndex, total: doc.steps.length };
				const turn = await ports.dispatchPrompt(
					formatOutputRetryPrompt({
						stepIndex: pos.index,
						totalSteps: pos.total,
						stepName: interpolateTemplate(
							input.stepName,
							invocation.resolvedArgs,
							templateOutputs(doc, currentRunning(ports).outputs),
						),
						missingOutputs: missing,
						attempt,
					}),
					`${input.stepLabel} (Output Retry ${attempt}/${MAX_OUTPUT_ATTEMPTS})`,
				);
				if (input.signal.aborted) return "aborted";
				if (turn.stopped) return "silent-stop";
			}
		}
		throw new Error(
			`Step ${input.stepIndex + 1} output verification failed after ${MAX_OUTPUT_ATTEMPTS} attempts`,
		);
	}
}
