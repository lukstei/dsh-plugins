/**
 * PURPOSE: Admission, resume, discard and repair of workflow runs on top of the effects layer.
 * ALLOWED: the runner and state surfaces, effects, parser and validation helpers.
 * FORBIDDEN: Deciding run state (every change is an appended event).
 */

import type { CommandResult } from "@deepseek-ai/dsh-commands";
import { skillInvoked } from "@lukstei/dsh-util/folds";
import type { WorkflowEffectContext } from "../effects.ts";
import { interpolateTemplate, parseListOutput } from "../parser.ts";
import { DriverRegistry } from "../runner/driver.ts";
import { outcomeToEvents } from "../runner/outcome.ts";
import {
	parseRunRecord,
	type QueueRecord,
	type QueueState,
	RUN_RECORD_NAME,
	readQueueRecords,
	readRunDefinition,
} from "../runner/records.ts";
import { type RunResult, resultFor, runSteps } from "../runner/run.ts";
import { WORKFLOW_SKILL_NAME } from "../skill.ts";
import {
	canDiscard,
	canResume,
	offerSaveOutput,
	type RunEvent,
	type RunState,
} from "../state/index.ts";
import type { WorkflowDocument, WorkflowInvocation } from "../types.ts";
import {
	createPorts,
	currentRunState,
	recordDefinition,
	runStateOfLog,
	writeRunRecord,
} from "./ports.ts";

/** One driver per session in this process (spec section 6, invariant 8). */
const drivers = new DriverRegistry();

export interface NewRunRequest {
	readonly doc: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
}

function message(err: unknown): string {
	return (err instanceof Error ? err.message : String(err)) || "Unknown error";
}

function envelope(state: RunState) {
	return { runId: state.runId, owner: state.owner };
}

/**
 * Purpose: Drive an already-initialised or resumed run to its next resting state.
 * Contract: the caller holds the driver claim, has waited for the agent to be idle, and releases nothing here. Abort signals
 * come from the session's own abort watch. A throw outside any step attempt is recorded as a failed pause so the run never
 * stays `running` without a driver.
 */
async function drive(
	effects: WorkflowEffectContext,
	request: NewRunRequest,
	signal: AbortSignal | undefined,
	action: "execution" | "resume",
): Promise<CommandResult> {
	const controller = new AbortController();
	const combined = signal
		? AbortSignal.any([signal, controller.signal])
		: controller.signal;
	const cleanupAbort = effects.watchAbort(controller);
	try {
		effects.setStatus("running");
		const result: RunResult = await runSteps({
			ports: createPorts(effects),
			doc: request.doc,
			invocation: request.invocation,
			signal: combined,
			action,
		});
		return result;
	} catch (err: unknown) {
		return failRun(effects, err);
	} finally {
		cleanupAbort();
		effects.setStatus("idle");
		await effects.releaseRunResources().catch((error: unknown) => {
			effects.logWarn(`Releasing run resources failed: ${message(error)}`);
		});
	}
}

function failRun(effects: WorkflowEffectContext, err: unknown): CommandResult {
	const state = currentRunState(effects);
	if (state?.status === "running") {
		const events = outcomeToEvents(state, {
			finished: false,
			gated: false,
			signal: "none",
			inactiveContext: false,
			silentStop: false,
			error: message(err),
		});
		for (const event of events)
			writeRunRecord(effects, { kind: "event", event });
	}
	return {
		kind: "error",
		text: `Workflow execution failed: ${message(err)}`,
	};
}

/**
 * Purpose: Reject `/wf` synchronously when a run is live, running or paused, so the user gets an honest error.
 * Outputs: an error result, or undefined when a new run may start.
 */
export function newRunRefusal(
	effects: WorkflowEffectContext,
): CommandResult | undefined {
	if (drivers.isLive(effects.sessionId))
		return {
			kind: "error",
			text: "A workflow is already executing in this session",
		};
	const active = currentRunState(effects);
	if (
		active !== undefined &&
		(active.status === "running" || active.status === "paused")
	)
		return {
			kind: "error",
			text: `Cannot start workflow: a workflow is already ${active.status}`,
		};
	return undefined;
}

function activeRunRefusal(
	request: NewRunRequest,
	effects: WorkflowEffectContext,
): Extract<CommandResult, { kind: "error" }> | undefined {
	const active = currentRunState(effects);
	if (
		active !== undefined &&
		(active.status === "running" || active.status === "paused")
	) {
		return {
			kind: "error",
			text: `Cannot start workflow: '${request.doc.name ?? request.invocation.targetPath}' is already ${active.status}`,
		};
	}
	return undefined;
}

async function beginNewRun(
	request: NewRunRequest,
	effects: WorkflowEffectContext,
	signal: AbortSignal | undefined,
	onStarted: (() => void) | undefined,
): Promise<CommandResult> {
	const rawTitle = request.doc.title ?? request.doc.name;
	if (rawTitle && !effects.hasTitle()) {
		const title = interpolateTemplate(
			rawTitle,
			request.invocation.resolvedArgs,
		);
		if (title.trim().length > 0) effects.setTitle(title);
	}
	const { runId } = request.invocation;
	const owner = effects.sessionId;
	recordDefinition(effects, {
		runId,
		owner,
		workflow: request.doc,
		invocation: request.invocation,
	});
	writeRunRecord(effects, {
		kind: "event",
		event: {
			type: "init",
			runId,
			owner,
			stepCount: request.doc.steps.length,
		},
	});
	onStarted?.();
	return await drive(effects, request, signal, "execution");
}

/**
 * Purpose: Start a new run for an already validated workflow.
 * Contract: refuses while a run is running or paused in the session or a driver is live. Outputs: the run's result.
 */
export async function startNewRun(
	request: NewRunRequest,
	effects: WorkflowEffectContext,
	signal?: AbortSignal,
): Promise<CommandResult> {
	const release = drivers.claim(effects.sessionId);
	if (release === undefined)
		return {
			kind: "error",
			text: "A workflow is already executing in this session",
		};
	try {
		const refusal = activeRunRefusal(request, effects);
		if (refusal !== undefined) return refusal;
		// edge case: wait for the agent before logging anything, so a failed wait leaves no run behind.
		await effects.whenIdle();
		return await beginNewRun(request, effects, signal, undefined);
	} catch (err: unknown) {
		return {
			kind: "error",
			text: `Workflow execution failed: ${message(err)}`,
		};
	} finally {
		release();
	}
}

function writeQueueUpdate(
	effects: WorkflowEffectContext,
	queue: QueueRecord,
	state: Exclude<QueueState, "queued">,
	error?: string,
): void {
	writeRunRecord(effects, {
		kind: "queue",
		queue: {
			queueId: queue.queueId,
			runId: queue.runId,
			owner: queue.owner,
			state,
			rawInput: queue.rawInput,
			...(error === undefined ? {} : { error }),
		},
	});
}

function failQueuedStart(
	effects: WorkflowEffectContext,
	queue: QueueRecord,
	text: string,
): CommandResult {
	markQueuedRunFailed(effects, queue, text);
	return { kind: "error", text };
}

/** Purpose: Record that a queued `/wf` failed to start, keeping the error visible on the queue card. */
export function markQueuedRunFailed(
	effects: WorkflowEffectContext,
	queue: QueueRecord,
	error: string,
): void {
	writeQueueUpdate(effects, queue, "failed", error);
}

/**
 * Purpose: Record a `/wf` accepted while the agent is busy and return its presentation record.
 * Contract: `queueId` and `runId` equal the command id so the queue card correlates with the eventual definition.
 */
export function queueNewRun(
	effects: WorkflowEffectContext,
	queueId: string,
	runId: string,
	rawInput: string,
): QueueRecord {
	const queue: QueueRecord = {
		queueId,
		runId,
		owner: effects.sessionId,
		state: "queued",
		rawInput,
	};
	writeRunRecord(effects, { kind: "queue", queue });
	return queue;
}

/**
 * Purpose: Find a queued `/wf` that has not started, from the session log.
 * Contract: Inputs: session log entries and session owner id. Outputs: the latest queued record whose run has no
 * definition in the log, or undefined. A record superseded by a `cancelled`/`failed` update or by its run `def` is ignored.
 */
export function pendingQueuedRun(
	log: readonly { readonly type: string; readonly data?: unknown }[],
	owner: string,
): QueueRecord | undefined {
	const latest = new Map<string, QueueRecord>();
	for (const queue of readQueueRecords(log)) {
		if (queue.owner === owner) latest.set(queue.queueId, queue);
	}
	for (const queue of latest.values()) {
		if (
			queue.state === "queued" &&
			readRunDefinition(log, queue.owner, queue.runId) === undefined
		)
			return queue;
	}
	return undefined;
}

/** Purpose: Cancel a queued `/wf` before it starts, recording the visible cancelled state. */
export function cancelQueuedRun(
	effects: WorkflowEffectContext,
	queue: QueueRecord,
): CommandResult {
	writeQueueUpdate(effects, queue, "cancelled");
	return { kind: "success", text: "Queued workflow cancelled" };
}

function waitForIdle(
	effects: WorkflowEffectContext,
	signal: AbortSignal,
): Promise<void> {
	if (signal.aborted) return Promise.resolve();
	return new Promise<void>((resolve, reject) => {
		const onAbort = (): void => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		};
		signal.addEventListener("abort", onAbort, { once: true });
		effects.whenIdle().then(
			() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			},
			(err: unknown) => {
				signal.removeEventListener("abort", onAbort);
				reject(err);
			},
		);
	});
}

/**
 * Purpose: Start an accepted queued workflow once the agent is idle, unless Stop or `/wf-abort` cancels it first.
 * Contract: holds the driver claim; a Stop or `/wf-abort` abort of `controller` before the run definition is logged
 * records the queue as `cancelled` instead of starting the run. Pre-start failures record the queue as `failed`.
 * Calls `onStarted` once the definition and `init` are logged, before the first step executes.
 */
export async function startQueuedNewRun(
	request: NewRunRequest,
	effects: WorkflowEffectContext,
	queue: QueueRecord,
	controller: AbortController,
	onStarted: () => void,
): Promise<CommandResult> {
	const release = drivers.claim(effects.sessionId);
	if (release === undefined)
		return failQueuedStart(
			effects,
			queue,
			"A workflow is already executing in this session",
		);
	let started = false;
	try {
		const refusal = activeRunRefusal(request, effects);
		if (refusal !== undefined)
			return failQueuedStart(effects, queue, refusal.text);
		const cleanupAbort = effects.watchAbort(controller);
		try {
			await waitForIdle(effects, controller.signal);
		} finally {
			cleanupAbort();
		}
		if (controller.signal.aborted) {
			writeQueueUpdate(effects, queue, "cancelled");
			return {
				kind: "success",
				text: "Queued workflow was cancelled before it started",
			};
		}
		return await beginNewRun(request, effects, undefined, () => {
			started = true;
			onStarted();
		});
	} catch (err: unknown) {
		if (started)
			return {
				kind: "error",
				text: `Workflow execution failed: ${message(err)}`,
			};
		return failQueuedStart(
			effects,
			queue,
			`Workflow execution failed: ${message(err)}`,
		);
	} finally {
		release();
	}
}

/**
 * Purpose: Mark queued workflows without a live pending start as failed after a restart.
 * Contract: only the latest record per queue id owned by the session is considered; returns whether any record was updated.
 */
export function repairOrphanQueuedRuns(
	effects: WorkflowEffectContext,
	liveRunIds: ReadonlySet<string>,
): boolean {
	const log = effects.snapshotEvents();
	const latest = new Map<string, QueueRecord>();
	for (const queue of readQueueRecords(log)) {
		if (queue.owner === effects.sessionId) latest.set(queue.queueId, queue);
	}
	let repaired = false;
	for (const queue of latest.values()) {
		if (
			queue.state !== "queued" ||
			liveRunIds.has(queue.runId) ||
			readRunDefinition(log, queue.owner, queue.runId) !== undefined
		)
			continue;
		writeQueueUpdate(
			effects,
			queue,
			"failed",
			"Workflow was not started before the harness restarted",
		);
		repaired = true;
	}
	return repaired;
}

const RESUME_CANCELLED: CommandResult = {
	kind: "error",
	text: "Workflow resume was cancelled before it started",
};

/**
 * Purpose: Accept a resume and run it in the background.
 * Contract: errors for a missing, running, completed or aborted run (D1: an aborted run cannot be resumed); a driver-less
 * running run is repaired first through the single repair path. Admission (abort check, idle wait) precedes every append, so
 * a refused resume leaves the log untouched. Outputs: the acknowledgement, or the completion result when the resume only
 * passes a gate on the last step; the run's own result is logged.
 */
export async function requestNewResume(
	effects: WorkflowEffectContext,
	instructions: string,
	signal: AbortSignal,
): Promise<CommandResult> {
	const release = drivers.claim(effects.sessionId);
	if (release === undefined)
		return {
			kind: "error",
			text: "A workflow is already executing in this session",
		};
	try {
		if (signal.aborted) {
			release();
			return RESUME_CANCELLED;
		}
		await effects.whenIdle();
		if (signal.aborted) {
			release();
			return RESUME_CANCELLED;
		}
		const prepared = prepareResume(effects, instructions);
		if (prepared.kind === "error") {
			release();
			return prepared;
		}
		if (prepared.state.status !== "running") {
			// A gate on the last step resumes straight into completion: nothing is left to drive.
			release();
			return resultFor(
				prepared.state,
				prepared.request.doc,
				prepared.request.invocation,
				"resume",
			);
		}
		void drive(effects, prepared.request, undefined, "resume")
			.then((result) => {
				if (result.kind === "error") effects.logInfo(result.text ?? "");
			})
			.catch((err: unknown) => {
				effects.logInfo(`Workflow resume failed: ${message(err)}`);
			})
			.finally(release);
		return { kind: "success", text: "Workflow resume accepted" };
	} catch (err: unknown) {
		release();
		return { kind: "error", text: `Workflow resume failed: ${message(err)}` };
	}
}

function prepareResume(
	effects: WorkflowEffectContext,
	instructions: string,
):
	| {
			readonly kind: "ready";
			readonly request: NewRunRequest;
			readonly state: RunState;
	  }
	| { readonly kind: "error"; readonly text: string } {
	let state = currentRunState(effects);
	if (state === undefined)
		return { kind: "error", text: "No interrupted workflow found to resume" };
	// The caller holds the claim, so a run still `running` lost its driver with a previous process.
	const repair = drivers.repairClaimed(state);
	if (repair !== undefined) {
		writeRunRecord(effects, { kind: "event", event: repair });
		state = currentRunState(effects);
	}
	if (state === undefined || !canResume(state)) {
		const text =
			state?.status === "completed"
				? "Workflow has already completed"
				: state?.status === "aborted"
					? "Workflow was discarded and cannot be resumed"
					: "No interrupted workflow found to resume";
		return { kind: "error", text };
	}
	const def = readRunDefinition(
		effects.snapshotEvents(),
		state.owner,
		state.runId,
	);
	if (def === undefined)
		return {
			kind: "error",
			text: "The workflow definition is missing from the log",
		};
	const hint = instructions.trim();
	const event: RunEvent = {
		type: "resumed",
		...envelope(state),
		...(hint.length > 0 ? { hint } : {}),
	};
	writeRunRecord(effects, { kind: "event", event });
	const resumed = currentRunState(effects);
	if (resumed === undefined) throw new Error("The run vanished from the log");
	return {
		kind: "ready",
		request: { doc: def.workflow, invocation: def.invocation },
		state: resumed,
	};
}

/** Purpose: Discard a running or paused run (D1: terminal). Outputs: success or an error for an ineligible run. */
export async function discardNewRun(
	effects: WorkflowEffectContext,
): Promise<CommandResult> {
	const release = drivers.claim(effects.sessionId);
	if (release === undefined)
		return {
			kind: "error",
			text: "A workflow is already executing in this session",
		};
	try {
		await effects.whenIdle();
		const state = currentRunState(effects);
		if (state === undefined)
			return { kind: "error", text: "No active workflow to discard" };
		if (!canDiscard(state))
			return {
				kind: "error",
				text: "Workflow is not active or has already ended",
			};
		writeRunRecord(effects, {
			kind: "event",
			event: { type: "aborted", ...envelope(state) },
		});
		return { kind: "success", text: "Workflow discarded" };
	} catch (err: unknown) {
		// edge case: `whenIdle` rejects when the agent connection drops; the log stays untouched.
		return { kind: "error", text: `Workflow discard failed: ${message(err)}` };
	} finally {
		release();
	}
}

/** Purpose: The attach-time repair of a run whose driver is gone. Outputs: true when a repair event was appended. */
export function repairNewRun(effects: WorkflowEffectContext): boolean {
	const state = currentRunState(effects);
	if (state === undefined) return false;
	const repair = drivers.repair(effects.sessionId, state);
	if (repair === undefined) return false;
	writeRunRecord(effects, { kind: "event", event: repair });
	effects.logInfo(
		"Workflow was interrupted by a harness restart; paused. Resume with /wf-resume",
	);
	return true;
}

/**
 * Purpose: Whether `save_output` is offered to the agent of a session.
 * Contract: derived from the session log's `wf-run` records, the only place a run's state lives. Outputs: true only
 * while the run is running.
 */
export function saveOutputOffered(
	log: readonly { readonly type: string; readonly data?: unknown }[],
	sessionId: string,
): boolean {
	const state = runStateOfLog(log, sessionId);
	return state !== undefined && offerSaveOutput(state);
}

/**
 * Purpose: Whether `wf_validate` is offered to the agent, i.e. a workflow has started or the skill was invoked.
 * Contract: Inputs: the session log in append order. Outputs: true once a non-queue `wf-run` record (a run's
 * definition, event or display) or the yaml-workflow skill call appears. Queue records and workflow command
 * invocations alone do not offer the tool. Throws: None.
 */
export function workflowContextStarted(
	log: readonly { readonly type: string; readonly data?: unknown }[],
): boolean {
	for (const entry of log) {
		if (entry.type === "tool/call") {
			const data = entry.data as
				| { readonly name?: unknown; readonly arguments?: unknown }
				| undefined;
			if (
				data?.name === "skill" &&
				skillInvoked(data.arguments, WORKFLOW_SKILL_NAME)
			)
				return true;
		}
		if (entry.type === "command/run") {
			const data = entry.data as
				| { readonly name?: unknown; readonly args?: unknown }
				| undefined;
			if (data?.name === RUN_RECORD_NAME && typeof data.args === "string") {
				const record = parseRunRecord(data.args);
				if (record !== undefined && record.kind !== "queue") return true;
			}
		}
	}
	return false;
}

/** Purpose: The `save_output` tool for a run. Outputs: a tool result; appends an `output` event on success. */
export function saveNewOutput(
	effects: WorkflowEffectContext,
	name: string,
	value: string,
): { readonly success: boolean; readonly message: string } {
	const state = currentRunState(effects);
	if (state === undefined)
		return { success: false, message: "No active workflow run found" };
	if (state.status !== "running")
		return { success: false, message: "Workflow is not currently running" };
	const def = readRunDefinition(
		effects.snapshotEvents(),
		state.owner,
		state.runId,
	);
	const step = def?.workflow.steps[state.step];
	if (step === undefined || step.kind === "print" || !step.outputs)
		return {
			success: false,
			message: `Current step ${state.step + 1} does not declare any outputs`,
		};
	const target = step.outputs[name];
	if (!target || (target.type !== "string" && target.type !== "list"))
		return {
			success: false,
			message: `Current step does not declare a string or list output named '${name}'`,
		};
	let stored = value;
	if (target.type === "list") {
		const parsed = parseListOutput(name, value, target);
		if (parsed.kind === "error")
			return { success: false, message: parsed.message };
		stored = JSON.stringify(parsed.value);
	}
	writeRunRecord(effects, {
		kind: "event",
		event: { type: "output", ...envelope(state), name, value: stored },
	});
	return { success: true, message: `Successfully saved output '${name}'` };
}
