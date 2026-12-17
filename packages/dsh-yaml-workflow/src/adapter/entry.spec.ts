/**
 * PURPOSE: Scenario tests of the new runner on the in-memory effects harness (admission, gate, resume, discard, repair, save_output).
 * ALLOWED: the e2e test runner, adapter and legacy validation.
 * FORBIDDEN: Real I/O.
 */

import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { WorkflowTestRunner } from "../e2e/test-runner.ts";
import {
	parseRunRecord,
	readQueueRecords,
	readRunEvents,
} from "../runner/records.ts";
import { fold } from "../state/index.ts";
import { validateWorkflowInvocation } from "./commands.ts";
import {
	cancelQueuedRun,
	discardNewRun,
	markQueuedRunFailed,
	type NewRunRequest,
	newRunRefusal,
	pendingQueuedRun,
	queueNewRun,
	repairNewRun,
	repairOrphanQueuedRuns,
	requestNewResume,
	saveNewOutput,
	saveOutputOffered,
	startNewRun,
	startQueuedNewRun,
	workflowContextStarted,
} from "./entry.ts";
import { currentRunState, recordDefinition, writeRunRecord } from "./ports.ts";

async function prepare(
	runner: WorkflowTestRunner,
	yaml: string,
	runId: string,
): Promise<NewRunRequest> {
	runner.registerWorkflow("wf.yaml", yaml);
	const validated = await validateWorkflowInvocation("wf.yaml", runner, runId);
	assert.equal(validated.kind, "valid");
	if (validated.kind !== "valid") throw new Error("invalid workflow");
	return { doc: validated.doc, invocation: validated.invocation };
}

const stateOf = (runner: WorkflowTestRunner) =>
	fold(readRunEvents(runner.events), runner.sessionId).state;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("new runner on the effects layer", () => {
	test("runs a print and prompt workflow to completion", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-complete" });
		const request = await prepare(
			runner,
			"steps:\n  - print: hello\n  - prompt: work",
			"r1",
		);
		const result = await startNewRun(request, runner);
		assert.equal(result.kind, "success");
		assert.equal(stateOf(runner)?.status, "completed");
		assert.equal(runner.dispatchedPrompts.length, 1);
	});

	test("pauses at the current step when the prompt turn was stopped", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-stopped",
			behavior: { promptInterruption: { stepIndex: 0, stopped: true } },
		});
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work\n  - print: next",
			"r-stopped",
		);
		const result = await startNewRun(request, runner);
		assert.equal(result.kind, "success");
		const state = stateOf(runner);
		assert.equal(state?.status, "paused");
		assert.equal(
			state?.status === "paused" ? state.reason.kind : undefined,
			"interrupted",
		);
		assert.equal(state?.status === "paused" ? state.step : undefined, 0);
		assert.equal(runner.dispatchedPrompts.length, 1);
	});

	test("pauses at a gate, resumes past it, and refuses a second start while paused", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-gate" });
		const request = await prepare(
			runner,
			"steps:\n  - gate: review\n  - prompt: work",
			"r2",
		);
		await startNewRun(request, runner);
		assert.equal(stateOf(runner)?.status, "paused");
		const second = await startNewRun(request, runner);
		assert.equal(second.kind, "error");
		assert.equal(newRunRefusal(runner)?.kind, "error");
		const ack = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(ack.kind, "success");
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
	});

	test("admits a new run only while none is active", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-admit" });
		assert.equal(newRunRefusal(runner), undefined);
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work",
			"r-admit",
		);
		await startNewRun(request, runner);
		assert.equal(stateOf(runner)?.status, "completed");
		assert.equal(newRunRefusal(runner), undefined);
	});

	test("discard reports a failed idle wait as an error and leaves the log untouched", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-discard-idle",
			behavior: { agent: { whenIdleError: "Agent connection dropped" } },
		});
		const result = await discardNewRun(runner);
		assert.equal(result.kind, "error");
		assert.match(result.text ?? "", /Agent connection dropped/);
		assert.equal(runner.events.length, 0);
	});

	test("rejects resume of a discarded run (D1) and of a missing run", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-discard" });
		const missing = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(missing.kind, "error");
		const request = await prepare(
			runner,
			"steps:\n  - gate: review\n  - prompt: work",
			"r3",
		);
		await startNewRun(request, runner);
		assert.equal((await discardNewRun(runner)).kind, "success");
		assert.equal(stateOf(runner)?.status, "aborted");
		const resumed = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(resumed.kind, "error");
	});

	test("repairs a driver-less running run to paused", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-repair" });
		const request = await prepare(runner, "steps:\n  - prompt: work", "r4");
		runner.onPrompt = () => new Promise(() => {});
		void startNewRun(request, runner);
		await settle();
		assert.equal(stateOf(runner)?.status, "running");
		// the live driver blocks repair
		assert.equal(repairNewRun(runner), false);
	});

	test("repairs an orphaned running run left by a previous process", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-orphan" });
		writeRunRecord(runner, {
			kind: "event",
			event: { type: "init", runId: "r6", owner: "s-orphan", stepCount: 2 },
		});
		assert.equal(stateOf(runner)?.status, "running");
		assert.equal(repairNewRun(runner), true);
		const state = stateOf(runner);
		assert.equal(state?.status, "paused");
		assert.equal(repairNewRun(runner), false);
	});

	test("save_output records a declared output and rejects an undeclared one", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-save" });
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work\n    outputs:\n      tag:\n        type: string\n  - print: '{{outputs.tag}}'",
			"r5",
		);
		runner.onPrompt = () => {
			assert.equal(saveNewOutput(runner, "other", "x").success, false);
			assert.equal(saveNewOutput(runner, "tag", "v1").success, true);
		};
		const result = await startNewRun(request, runner);
		assert.equal(result.kind, "success");
		const state = stateOf(runner);
		assert.equal(state?.status, "completed");
		assert.equal(state?.outputs.tag, "v1");
	});

	test("resumes a run left running by a previous process through the single repair path", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-orphan-resume" });
		const request = await prepare(runner, "steps:\n  - prompt: work", "r7");
		recordDefinition(runner, {
			runId: "r7",
			owner: "s-orphan-resume",
			workflow: request.doc,
			invocation: request.invocation,
		});
		writeRunRecord(runner, {
			kind: "event",
			event: {
				type: "init",
				runId: "r7",
				owner: "s-orphan-resume",
				stepCount: 1,
			},
		});
		assert.equal(stateOf(runner)?.status, "running");
		const ack = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(ack.kind, "success");
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
		assert.equal(runner.dispatchedPrompts.length, 1);
	});

	test("an already aborted resume appends nothing and leaves the run paused", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-abort-resume" });
		const request = await prepare(
			runner,
			"steps:\n  - gate: review\n  - prompt: work",
			"r8",
		);
		await startNewRun(request, runner);
		const before = runner.events.length;
		const aborted = new AbortController();
		aborted.abort();
		const result = await requestNewResume(runner, "", aborted.signal);
		assert.equal(result.kind, "error");
		assert.equal(runner.events.length, before);
		assert.equal(stateOf(runner)?.status, "paused");
	});

	test("a resume whose idle wait fails errors and leaves the run paused", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-idle-resume" });
		const request = await prepare(
			runner,
			"steps:\n  - gate: review\n  - prompt: work",
			"r9",
		);
		await startNewRun(request, runner);
		const before = runner.events.length;
		runner.whenIdle = () =>
			Promise.reject(new Error("Agent connection dropped"));
		const result = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(result.kind, "error");
		assert.equal(runner.events.length, before);
		assert.equal(stateOf(runner)?.status, "paused");
	});

	test("a start whose idle wait fails errors and leaves no run behind", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-idle-start" });
		const request = await prepare(runner, "steps:\n  - prompt: work", "r10");
		runner.whenIdle = () =>
			Promise.reject(new Error("Agent connection dropped"));
		const result = await startNewRun(request, runner);
		assert.equal(result.kind, "error");
		assert.equal(stateOf(runner), undefined);
	});

	test("a setup failure before the first step pauses the run as failed instead of leaving it running", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-scratch" });
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work\n    outputs:\n      report:\n        type: file\n        path: out.md\n        base: scratch\n  - print: '{{outputs.report}}'",
			"r11",
		);
		runner.ensureScratchDirectory = () =>
			Promise.reject(new Error("disk full"));
		const result = await startNewRun(request, runner);
		assert.equal(result.kind, "error");
		const state = stateOf(runner);
		assert.equal(
			state?.status === "paused" &&
				state.reason.kind === "failed" &&
				state.reason.error,
			"disk full",
		);
	});

	test("resuming a gate on the last step completes without driving the runner", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-last-gate" });
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work\n    gate: review",
			"r12",
		);
		await startNewRun(request, runner);
		assert.equal(stateOf(runner)?.status, "paused");
		const logs: string[] = [];
		runner.logInfo = (text: string) => {
			logs.push(text);
		};
		const result = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(result.kind, "success");
		assert.match(result.text ?? "", /Completed workflow/);
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
		assert.deepEqual(logs, []);
	});

	test("save_output is offered exactly while the switched run is running", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-offer" });
		const request = await prepare(
			runner,
			"steps:\n  - prompt: work\n    outputs:\n      tag:\n        type: string\n  - print: '{{outputs.tag}}'",
			"r13",
		);
		assert.equal(saveOutputOffered(runner.events, "s-offer"), false);
		let offeredDuring: boolean | undefined;
		runner.onPrompt = () => {
			offeredDuring = saveOutputOffered(runner.events, "s-offer");
			saveNewOutput(runner, "tag", "v");
		};
		await startNewRun(request, runner);
		assert.equal(offeredDuring, true);
		assert.equal(saveOutputOffered(runner.events, "s-offer"), false);
	});

	test("a malformed wf-run record does not break reading the run", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-malformed" });
		const request = await prepare(
			runner,
			"steps:\n  - gate: review\n  - prompt: work",
			"r14",
		);
		for (const args of [
			"null",
			"42",
			'{"kind":"def","def":null}',
			'{"kind":"nope"}',
		]) {
			runner.appendRecord({
				commandId: `wf-run-bad-${args.length}` as never,
				name: "wf-run",
				args,
				done: { kind: "success", text: "bad" },
			});
		}
		await startNewRun(request, runner);
		assert.equal(currentRunState(runner)?.status, "paused");
		const ack = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(ack.kind, "success");
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
	});
});

describe("queued new runs on the effects layer", () => {
	const queuedRecord = (
		queueId: string,
		runId = queueId,
		rawInput = "wf.yaml",
	) => ({
		queueId,
		runId,
		owner: "s-queue",
		state: "queued",
		rawInput,
	});

	test("queue records are presentation-only and settle to cancelled or failed", () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-queue" });
		const queue = queueNewRun(runner, "cmd-1", "cmd-1", "wf.yaml");
		assert.equal(queue.state, "queued");
		assert.equal(queue.owner, "s-queue");
		assert.equal(pendingQueuedRun(runner.events, "s-queue")?.queueId, "cmd-1");
		assert.equal(stateOf(runner), undefined);
		assert.equal(readQueueRecords(runner.events).length, 1);
		assert.equal(
			parseRunRecord(JSON.stringify({ kind: "queue", queue }))?.kind,
			"queue",
		);

		const cancelled = cancelQueuedRun(runner, queue);
		assert.equal(cancelled.kind, "success");
		assert.equal(pendingQueuedRun(runner.events, "s-queue"), undefined);
		assert.equal(readQueueRecords(runner.events).at(-1)?.state, "cancelled");
		assert.equal(stateOf(runner), undefined);

		const second = queueNewRun(runner, "cmd-2", "cmd-2", "wf.yaml");
		markQueuedRunFailed(runner, second, "start refused");
		const latest = readQueueRecords(runner.events).at(-1);
		assert.equal(latest?.state, "failed");
		assert.equal(latest?.error, "start refused");
		assert.equal(pendingQueuedRun(runner.events, "s-queue"), undefined);
	});

	test("a queued run waits for idle, then records its definition and starts", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-queued",
			behavior: { agent: { initiallyBusy: true } },
		});
		const request = await prepare(runner, "steps:\n  - print: hello", "q-run");
		const queue = queueNewRun(runner, "q-run", "q-run", "wf.yaml");
		let started = 0;
		const running = startQueuedNewRun(
			request,
			runner,
			queue,
			new AbortController(),
			() => {
				started++;
			},
		);
		await settle();
		assert.equal(started, 0);
		assert.equal(stateOf(runner), undefined);
		assert.equal(pendingQueuedRun(runner.events, "s-queued")?.queueId, "q-run");

		runner.resolveIdle();
		const result = await running;
		assert.equal(result.kind, "success");
		assert.equal(started, 1);
		assert.equal(stateOf(runner)?.status, "completed");
		assert.ok(
			runner.events.some(
				(event) =>
					event.type === "command/run" &&
					(event.data as { readonly args?: string }).args?.includes(
						'"kind":"def"',
					) === true,
			),
		);
		assert.equal(pendingQueuedRun(runner.events, "s-queued"), undefined);
	});

	test("Stop during queued startup cancels the request instead of starting the run", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-queue-stop",
			behavior: {
				agent: { initiallyBusy: true, abortWhileBusy: true },
			},
		});
		const request = await prepare(runner, "steps:\n  - print: hello", "q-stop");
		const queue = queueNewRun(runner, "q-stop", "q-stop", "wf.yaml");
		let started = 0;
		const result = await startQueuedNewRun(
			request,
			runner,
			queue,
			new AbortController(),
			() => {
				started++;
			},
		);
		assert.equal(result.kind, "success");
		assert.equal(started, 0);
		assert.equal(stateOf(runner), undefined);
		assert.equal(readQueueRecords(runner.events).at(-1)?.state, "cancelled");
	});

	test("an aborted queue controller cancels a waiting queued run", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-queue-abort",
			behavior: { agent: { initiallyBusy: true } },
		});
		const request = await prepare(
			runner,
			"steps:\n  - print: hello",
			"q-abort",
		);
		const queue = queueNewRun(runner, "q-abort", "q-abort", "wf.yaml");
		const controller = new AbortController();
		const running = startQueuedNewRun(
			request,
			runner,
			queue,
			controller,
			() => {
				throw new Error("must not start");
			},
		);
		await settle();
		controller.abort({ kind: "cancel" });
		const result = await running;
		assert.equal(result.kind, "success");
		assert.equal(stateOf(runner), undefined);
		assert.equal(readQueueRecords(runner.events).at(-1)?.state, "cancelled");
		runner.resolveIdle();
	});

	test("a failed idle wait records a failed queue card and starts no run", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-queue-fail" });
		const request = await prepare(runner, "steps:\n  - print: hello", "q-fail");
		const queue = queueNewRun(runner, "q-fail", "q-fail", "wf.yaml");
		runner.whenIdle = () =>
			Promise.reject(new Error("Agent connection dropped"));
		const result = await startQueuedNewRun(
			request,
			runner,
			queue,
			new AbortController(),
			() => {
				throw new Error("must not start");
			},
		);
		assert.equal(result.kind, "error");
		assert.match(result.text ?? "", /Agent connection dropped/);
		assert.equal(stateOf(runner), undefined);
		const failed = readQueueRecords(runner.events).at(-1);
		assert.equal(failed?.state, "failed");
		assert.equal(
			failed?.error,
			"Workflow execution failed: Agent connection dropped",
		);
	});

	test("restart repair fails orphan queued records without a live start or definition", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "s-queue-repair" });
		queueNewRun(runner, "q-live", "q-live", "wf.yaml");
		assert.equal(repairOrphanQueuedRuns(runner, new Set(["q-live"])), false);
		assert.equal(
			pendingQueuedRun(runner.events, "s-queue-repair")?.queueId,
			"q-live",
		);
		assert.equal(repairOrphanQueuedRuns(runner, new Set()), true);
		const failed = readQueueRecords(runner.events).at(-1);
		assert.equal(failed?.state, "failed");
		assert.match(failed?.error ?? "", /harness restarted/);
		assert.equal(pendingQueuedRun(runner.events, "s-queue-repair"), undefined);
		assert.equal(repairOrphanQueuedRuns(runner, new Set()), false);

		const defined = new WorkflowTestRunner({ sessionId: "s-queue-def" });
		const request = await prepare(defined, "steps:\n  - print: hello", "q-def");
		queueNewRun(defined, "q-def", "q-def", "wf.yaml");
		recordDefinition(defined, {
			runId: "q-def",
			owner: "s-queue-def",
			workflow: request.doc,
			invocation: request.invocation,
		});
		assert.equal(repairOrphanQueuedRuns(defined, new Set()), false);
	});

	test("workflowContextStarted ignores commands and queue records, but reads real run records", () => {
		const command = (name: string, args?: string) => ({
			type: "command/run",
			data: args === undefined ? { name } : { name, args },
		});
		const queue = queuedRecord("q", "q", "deploy.yaml");
		assert.equal(
			workflowContextStarted([
				command("wf", "deploy.yaml"),
				command("wf-abort"),
				command("wf-resume"),
				command("wf-validate", "deploy.yaml"),
				command("wf-run", JSON.stringify({ kind: "queue", queue })),
				command("wf-run", "{"),
			]),
			false,
		);
		const def = {
			kind: "def",
			def: {
				runId: "q",
				owner: "s-queue",
				workflow: { args: {}, steps: [] },
				invocation: { targetPath: "wf.yaml", resolvedArgs: {}, runId: "q" },
			},
		};
		assert.equal(
			workflowContextStarted([command("wf-run", JSON.stringify(def))]),
			true,
		);
		const display = {
			kind: "display",
			display: {
				kind: "print",
				id: "p",
				runId: "q",
				step: 0,
				text: "hi",
			},
		};
		assert.equal(
			workflowContextStarted([command("wf-run", JSON.stringify(display))]),
			true,
		);
	});
});

describe("new runner subagent retry on the effects layer", () => {
	const yaml =
		"name: S\nsteps:\n  - name: a\n    subagent: true\n    prompt: research it\n    output: found\n  - print: '{{outputs.found}}'";

	test("a retry continues the failed child with the continuation prompt", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-sub-continue",
			behavior: {
				subagent: {
					failures: {
						"0": { stopReason: "max-tokens", diagnostic: "cut off" },
					},
				},
			},
		});
		const request = await prepare(runner, yaml, "r15");
		const first = await startNewRun(request, runner);
		assert.equal(first.kind, "error");
		assert.equal(stateOf(runner)?.status, "paused");
		const ack = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(ack.kind, "success");
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
		const retry = runner.dispatchedSubagents[1].effect;
		assert.equal(retry.resumeChildId, "mock-child-0");
		assert.match(retry.promptText, /<workflow-continuation>/);
		assert.match(retry.promptText, /max-tokens/);
		assert.match(retry.promptText, /cut off/);
	});

	test("a child that cannot be resumed falls back to a fresh subagent with the original prompt", async () => {
		const runner = new WorkflowTestRunner({
			sessionId: "s-sub-fallback",
			behavior: {
				subagent: {
					failures: { "0": { stopReason: "error", diagnostic: "boom" } },
					continuationFailure: { kind: "resumability", code: "NOT_RESUMABLE" },
				},
			},
		});
		const request = await prepare(runner, yaml, "r16");
		await startNewRun(request, runner);
		const ack = await requestNewResume(
			runner,
			"",
			new AbortController().signal,
		);
		assert.equal(ack.kind, "success");
		await settle();
		assert.equal(stateOf(runner)?.status, "completed");
		const efforts = runner.dispatchedSubagents.map((d) => d.effect);
		assert.equal(efforts.length, 3);
		assert.equal(efforts[2].resumeChildId, undefined);
		assert.match(efforts[2].promptText, /research it/);
	});
});
