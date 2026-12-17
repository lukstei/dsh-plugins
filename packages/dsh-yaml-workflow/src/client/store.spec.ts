/**
 * PURPOSE: Unit tests for client workflow store, state synchronization, and resume actions.
 * ALLOWED: In-memory tests, assertion checks.
 */

import assert from "node:assert/strict";
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, it } from "vitest";
import {
	type QueueRecord,
	RUN_RECORD_NAME,
	type RunRecord,
} from "../runner/records.ts";
import type { RunEvent } from "../state/index.ts";
import { resolveResumeCommand, sendResumeCommand } from "./actions.ts";
import type { WorkflowClientContext } from "./context.ts";
import type { ClientRun } from "./run.ts";
import {
	applyOptimisticEvent,
	clearWorkflowState,
	getWorkflowRunState,
	getWorkflowState,
	registerWorkflowChatNodes,
	rollbackOptimisticEvent,
	setWorkflowState,
	subscribeWorkflowState,
	workflowErrorDefinition,
	workflowPrintDefinition,
	workflowQueueDefinition,
	workflowStateDefinition,
	workflowStepDefinition,
} from "./store.ts";
import { runState, TEST_OWNER } from "./test-support.ts";

describe("Client Workflow Store", () => {
	it("sets, gets, and clears workflow state", () => {
		const sessionId = "test-session-1" as SessionId;
		assert.equal(getWorkflowState(sessionId), undefined);

		let notified = 0;
		const unsubscribe = subscribeWorkflowState(() => {
			notified++;
		});

		const run1: ClientRun = {
			workflow: {
				args: {},
				steps: [{ kind: "prompt", name: "Step 1", prompt: "step 1" }],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-1",
			},
			state: runState({ step: 0, status: "running" }),
		};
		setWorkflowState(sessionId, run1, "run-1");
		assert.equal(notified, 1);
		assert.equal(getWorkflowState(sessionId)?.state.status, "running");
		assert.equal(getWorkflowRunState("run-1")?.state.status, "running");
		assert.equal(getWorkflowState(sessionId)?.invocation.runId, "run-1");

		const run2: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{
						kind: "prompt",
						name: "Step 1",
						prompt: "step 1",
						gate: "Approval",
					},
				],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-2",
			},
			state: runState({ step: 0, status: "paused" }),
		};
		setWorkflowState(sessionId, run2, "run-2");
		assert.equal(notified, 2);
		assert.equal(getWorkflowState(sessionId)?.state.status, "paused");
		assert.equal(getWorkflowRunState("run-2")?.state.status, "paused");

		clearWorkflowState(sessionId);
		assert.equal(notified, 3);
		assert.equal(getWorkflowState(sessionId), undefined);
		assert.equal(getWorkflowRunState("run-2"), undefined);

		unsubscribe();
	});

	it("isolates workflow states between sessions without fallback leakage", () => {
		const sessionA = "session-a" as SessionId;
		const sessionB = "session-b" as SessionId;
		clearWorkflowState(sessionA);
		clearWorkflowState(sessionB);

		const runA: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{
						kind: "prompt",
						name: "Step 1",
						prompt: "step 1",
						gate: "Waiting",
					},
				],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-a",
			},
			state: runState({ step: 0, status: "paused" }),
		};
		setWorkflowState(sessionA, runA, "run-a");

		assert.equal(getWorkflowState(sessionA)?.state.status, "paused");
		assert.equal(getWorkflowState(sessionB), undefined);

		clearWorkflowState(sessionA);
	});
});

describe("Workflow Resume Actions", () => {
	it("resolves resume command with and without instructions", () => {
		assert.equal(resolveResumeCommand(), "/wf-resume");
		assert.equal(resolveResumeCommand(""), "/wf-resume");
		assert.equal(resolveResumeCommand("  "), "/wf-resume");
		assert.equal(
			resolveResumeCommand("approved by secops"),
			"/wf-resume approved by secops",
		);
	});

	it("dispatches resume slash command to host via ctx.sessions.binding", async () => {
		const executed: string[] = [];
		const sessionId = "test-session-resume" as SessionId;
		const mockSession = {
			async command(line: string) {
				executed.push(line);
				return { ok: true, value: { matched: true } };
			},
		};
		const mockCtx = {
			sessions: {
				binding(id: SessionId) {
					return id === sessionId ? { session: mockSession } : undefined;
				},
			},
		};

		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{
						kind: "prompt",
						name: "Step 1",
						prompt: "step 1",
						gate: "Waiting",
					},
				],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-resume",
			},
			state: runState({ step: 0, status: "paused" }),
		};
		setWorkflowState(sessionId, run, "run-resume");

		await sendResumeCommand(
			mockCtx as unknown as WorkflowClientContext,
			sessionId,
			"/wf-resume proceed",
		);

		assert.deepEqual(executed, ["/wf-resume proceed"]);
		assert.equal(getWorkflowState(sessionId)?.state.status, "running");
	});

	it("throws if session binding is not active", async () => {
		const sessionId = "inactive-session" as SessionId;
		const mockCtx = {
			sessions: {
				binding() {
					return undefined;
				},
			},
		};

		await assert.rejects(
			async () => {
				await sendResumeCommand(
					mockCtx as unknown as WorkflowClientContext,
					sessionId,
				);
			},
			{ message: 'Session "inactive-session" is not active' },
		);
	});

	it("rolls back optimistic running state if sending resume command fails", async () => {
		const sessionId = "failing-session-resume" as SessionId;
		const mockSession = {
			async command() {
				return {
					ok: false,
					error: { code: "internal", message: "simulated dispatch failure" },
				};
			},
		};
		const mockCtx = {
			sessions: {
				binding(id: SessionId) {
					return id === sessionId ? { session: mockSession } : undefined;
				},
			},
		};

		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{
						kind: "prompt",
						name: "Step 1",
						prompt: "step 1",
						gate: "Waiting",
					},
				],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-fail",
			},
			state: runState({ step: 0, status: "paused" }),
		};
		setWorkflowState(sessionId, run, "run-fail");

		await assert.rejects(
			async () => {
				await sendResumeCommand(
					mockCtx as unknown as WorkflowClientContext,
					sessionId,
					"/wf-resume",
				);
			},
			{
				message:
					'Command "/wf-resume" failed: internal: simulated dispatch failure',
			},
		);

		assert.equal(getWorkflowState(sessionId)?.state.status, "paused");
	});

	it("rolls back optimistic running state if command is not matched by host", async () => {
		const sessionId = "unmatched-session-resume" as SessionId;
		const mockSession = {
			async command() {
				return {
					ok: true,
					value: { matched: false },
				};
			},
		};
		const mockCtx = {
			sessions: {
				binding(id: SessionId) {
					return id === sessionId ? { session: mockSession } : undefined;
				},
			},
		};

		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{
						kind: "prompt",
						name: "Step 1",
						prompt: "step 1",
						gate: "Waiting",
					},
				],
			},
			invocation: {
				targetPath: "flow.yaml",
				resolvedArgs: {},
				runId: "run-unmatched",
			},
			state: runState({ step: 0, status: "paused" }),
		};
		setWorkflowState(sessionId, run, "run-unmatched");

		await assert.rejects(
			async () => {
				await sendResumeCommand(
					mockCtx as unknown as WorkflowClientContext,
					sessionId,
					"/wf-resume",
				);
			},
			{
				message: "The host offers no /wf-resume command",
			},
		);

		assert.equal(getWorkflowState(sessionId)?.state.status, "paused");
	});
});

describe("Workflow Chat Nodes Synchronization", () => {
	it("registers wf/state, wf/step, and wf/print event handlers", () => {
		const registeredDefs: unknown[] = [];
		const mockCtx = {
			uiConversation: {
				events: {
					register(def: unknown) {
						registeredDefs.push(def);
						return () => {};
					},
				},
			},
		};

		const cleanup = registerWorkflowChatNodes(
			mockCtx as unknown as ClientContext,
		);
		assert.equal(registeredDefs.length, 6);
		cleanup();
	});

	const SESSION = TEST_OWNER;
	const RUN = "sync-test-run";
	const wfRun = (record: RunRecord, seq: number) => ({
		type: "command/run",
		seq,
		data: { name: RUN_RECORD_NAME, args: JSON.stringify(record) },
	});
	const defRecord: RunRecord = {
		kind: "def",
		def: {
			runId: RUN,
			owner: SESSION,
			workflow: {
				steps: [
					{ kind: "prompt", name: "One", prompt: "step 1", gate: "Hold" },
					{ kind: "prompt", name: "Two", prompt: "step 2" },
				],
				args: {},
			},
			invocation: {
				targetPath: "build.yaml",
				resolvedArgs: {},
				runId: RUN,
			},
		},
	};
	const eventRecord = (event: RunEvent): RunRecord => ({
		kind: "event",
		event,
	});
	const env = { runId: RUN, owner: SESSION };

	it("matches, starts, updates, and builds view nodes for wf/state", () => {
		const sessionId = SESSION as SessionId;
		clearWorkflowState(sessionId);

		const defEvent = wfRun(defRecord, 1);
		const initEvent = wfRun(
			eventRecord({ ...env, type: "init", stepCount: 2 }),
			2,
		);
		assert.deepEqual(workflowStateDefinition.match(defEvent as never), {
			id: RUN,
			role: "start",
		});
		assert.deepEqual(workflowStateDefinition.match(initEvent as never), {
			id: RUN,
			role: "update",
		});
		assert.equal(
			workflowStateDefinition.match({ type: "other" } as never),
			null,
		);
		assert.equal(
			workflowStateDefinition.match({
				type: "command/run",
				data: { name: RUN_RECORD_NAME, args: "{" },
			} as never),
			null,
		);

		// The definition alone has no run to show yet.
		const startState = workflowStateDefinition.start(
			{ id: RUN } as never,
			{ event: defEvent } as never,
			null as never,
		);
		assert.equal(startState.run, undefined);
		assert.equal(getWorkflowState(sessionId), undefined);
		assert.equal(
			workflowStateDefinition.buildViewNode?.({
				state: startState,
			} as never),
			null,
		);

		const initialised = workflowStateDefinition.update(
			{
				id: RUN,
				state: startState,
				matches: [{ event: defEvent }, { event: initEvent }],
			} as never,
			{ event: initEvent } as never,
		);
		assert.equal(initialised.run?.state.status, "running");
		assert.equal(getWorkflowState(sessionId)?.state.status, "running");
		assert.equal(getWorkflowRunState(RUN)?.state.status, "running");

		const pausedEvent = wfRun(
			eventRecord({
				...env,
				type: "paused",
				reason: { kind: "gate", resumeAt: 1 },
			}),
			3,
		);
		const updated = workflowStateDefinition.update(
			{
				id: RUN,
				state: initialised,
				matches: [
					{ event: defEvent },
					{ event: initEvent },
					{ event: pausedEvent },
				],
			} as never,
			{ event: pausedEvent } as never,
		);
		assert.equal(updated.run?.state.status, "paused");
		assert.equal(getWorkflowState(sessionId)?.state.status, "paused");

		const viewNode = workflowStateDefinition.buildViewNode?.({
			key: "state-key",
			id: RUN,
			kind: "wf-state",
			state: updated,
			start: {
				event: { seq: 1 },
				location: { kind: "session" },
			},
		} as never);
		assert.deepEqual(viewNode, {
			key: "state-key",
			kind: "wf-state",
			id: RUN,
			target: "chat",
			anchorSeq: 1,
			location: { kind: "session" },
			visibility: "visible",
			groupTree: "process",
			data: updated.run,
		});

		clearWorkflowState(sessionId);
	});

	it("ignores events of another owner when folding a run", () => {
		const sessionId = SESSION as SessionId;
		clearWorkflowState(sessionId);
		const defEvent = wfRun(defRecord, 1);
		const initEvent = wfRun(
			eventRecord({ ...env, type: "init", stepCount: 2 }),
			2,
		);
		const foreign = wfRun(
			eventRecord({ runId: RUN, owner: "other", type: "aborted" }),
			3,
		);
		const state = workflowStateDefinition.update(
			{
				id: RUN,
				state: { run: undefined },
				matches: [
					{ event: defEvent },
					{ event: initEvent },
					{ event: foreign },
				],
			} as never,
			{ event: foreign } as never,
		);
		assert.equal(state.run?.state.status, "running");
		clearWorkflowState(sessionId);
	});

	it("matches, updates, and hides wf-queue nodes once the run definition arrives", () => {
		const queuedRecord: QueueRecord = {
			queueId: "cmd-queue-1",
			runId: "cmd-queue-1",
			owner: SESSION,
			state: "queued",
			rawInput: "deploy.yaml env=staging",
		};
		const queueRecord: RunRecord = {
			kind: "queue",
			queue: queuedRecord,
		};
		const queueEvent = wfRun(queueRecord, 30);
		const cancelledEvent = wfRun(
			{
				kind: "queue",
				queue: { ...queuedRecord, state: "cancelled" },
			},
			31,
		);
		const defEvent = wfRun(
			{
				kind: "def",
				def: {
					runId: "cmd-queue-1",
					owner: SESSION,
					workflow: { steps: [], args: {} },
					invocation: {
						targetPath: "deploy.yaml",
						resolvedArgs: { env: "staging" },
						runId: "cmd-queue-1",
					},
				},
			},
			32,
		);

		assert.deepEqual(workflowQueueDefinition.match(queueEvent as never), {
			id: "cmd-queue-1",
			role: "start",
		});
		assert.deepEqual(workflowQueueDefinition.match(defEvent as never), {
			id: "cmd-queue-1",
			role: "start",
		});
		assert.equal(
			workflowQueueDefinition.match({
				type: "command/run",
				seq: 33,
				data: { name: RUN_RECORD_NAME, args: "{" },
			} as never),
			null,
		);

		const started = workflowQueueDefinition.start(
			{ id: "cmd-queue-1" } as never,
			{ event: queueEvent } as never,
			null as never,
		);
		assert.equal(started.hasDefinition, false);
		assert.equal(started.queue?.state, "queued");
		const queuedView = workflowQueueDefinition.buildViewNode?.({
			key: "queue-key",
			id: "cmd-queue-1",
			kind: "wf-queue",
			state: started,
			start: {
				event: { seq: 30 },
				location: { kind: "session" },
			},
		} as never);
		assert.deepEqual(queuedView, {
			key: "queue-key",
			kind: "wf-queue",
			id: "cmd-queue-1",
			target: "chat",
			anchorSeq: 30,
			location: { kind: "session" },
			visibility: "visible",
			groupTree: "process",
			data: queuedRecord,
		});

		const updated = workflowQueueDefinition.update(
			{
				id: "cmd-queue-1",
				state: started,
				matches: [{ event: queueEvent }],
			} as never,
			{ event: cancelledEvent } as never,
		);
		assert.equal(updated.queue?.state, "cancelled");
		assert.equal(
			workflowQueueDefinition.buildViewNode?.({
				key: "queue-key",
				id: "cmd-queue-1",
				kind: "wf-queue",
				state: updated,
				start: { event: { seq: 30 }, location: { kind: "session" } },
			} as never)?.data,
			updated.queue,
		);

		const superseded = workflowQueueDefinition.update(
			{
				id: "cmd-queue-1",
				state: updated,
				matches: [{ event: queueEvent }, { event: cancelledEvent }],
			} as never,
			{ event: defEvent } as never,
		);
		assert.equal(superseded.hasDefinition, true);
		assert.deepEqual(
			workflowQueueDefinition.buildViewNode?.({
				key: "queue-key",
				id: "cmd-queue-1",
				kind: "wf-queue",
				state: superseded,
				start: { event: { seq: 30 }, location: { kind: "session" } },
			} as never),
			{
				key: "queue-key",
				kind: "wf-queue",
				id: "cmd-queue-1",
				target: "chat",
				anchorSeq: 30,
				location: { kind: "session" },
				visibility: "hidden",
				groupTree: "process",
				data: updated.queue,
			},
		);
	});

	it("shows an optimistic event until the log confirms or the dispatch rolls back", () => {
		const sessionId = SESSION as SessionId;
		clearWorkflowState(sessionId);
		const paused: ClientRun = {
			workflow: { steps: [], args: {} },
			invocation: {
				targetPath: "build.yaml",
				resolvedArgs: {},
				runId: RUN,
			},
			state: runState({ runId: RUN, status: "paused", step: 0 }),
		};
		setWorkflowState(sessionId, paused, RUN);

		applyOptimisticEvent(RUN, { ...env, type: "resumed" });
		assert.equal(getWorkflowRunState(RUN)?.state.status, "running");
		assert.equal(
			getWorkflowRunState(RUN),
			getWorkflowRunState(RUN),
			"the view is stable between reads",
		);

		rollbackOptimisticEvent(RUN);
		assert.equal(getWorkflowRunState(RUN)?.state.status, "paused");

		// An illegal hypothetical event leaves the view untouched.
		applyOptimisticEvent(RUN, { ...env, type: "step-completed", step: 0 });
		assert.equal(getWorkflowRunState(RUN)?.state.status, "paused");
		rollbackOptimisticEvent(RUN);

		// The log catches up: the confirmed state moves on and the stale hypothesis no longer applies.
		applyOptimisticEvent(RUN, { ...env, type: "resumed" });
		setWorkflowState(
			sessionId,
			{
				...paused,
				state: runState({ runId: RUN, status: "running", step: 1 }),
			},
			RUN,
		);
		assert.equal(getWorkflowRunState(RUN)?.state.status, "running");
		setWorkflowState(sessionId, paused, RUN);
		assert.equal(
			getWorkflowRunState(RUN)?.state.status,
			"paused",
			"a later pause is not overridden by an old resume",
		);
		clearWorkflowState(sessionId);
	});

	it("matches, starts, and builds view nodes for wf/step", () => {
		const stepEvent = wfRun(
			{
				kind: "display",
				display: {
					kind: "step",
					id: "step-1",
					runId: RUN,
					step: 1,
					label: "Test Step",
				},
			},
			12,
		);

		assert.deepEqual(workflowStepDefinition.match(stepEvent as never), {
			id: "step-1",
			role: "start",
		});
		assert.equal(
			workflowStepDefinition.match({ type: "other" } as never),
			null,
		);
		assert.equal(
			workflowStepDefinition.match(wfRun(defRecord, 1) as never),
			null,
		);

		const startState = workflowStepDefinition.start(
			null as never,
			{ event: stepEvent } as never,
			null as never,
		);
		assert.deepEqual(startState, { step: 1, label: "Test Step", runId: RUN });

		const viewNode = workflowStepDefinition.buildViewNode?.({
			key: "node-key",
			id: "step-1",
			kind: "wf-step",
			state: startState,
			start: {
				event: { seq: 12 },
				location: { kind: "session" },
			},
		} as never);
		assert.deepEqual(viewNode, {
			key: "node-key",
			kind: "wf-step",
			id: "step-1",
			target: "chat",
			anchorSeq: 12,
			location: { kind: "session" },
			visibility: "visible",
			groupTree: "process",
			data: startState,
		});
	});

	it("matches, starts, and builds view nodes for wf/print", () => {
		const printEvent = wfRun(
			{
				kind: "display",
				display: {
					kind: "print",
					id: "print-1",
					runId: RUN,
					step: 0,
					text: "hello world",
				},
			},
			15,
		);

		assert.deepEqual(workflowPrintDefinition.match(printEvent as never), {
			id: "print-1",
			role: "start",
		});
		assert.equal(
			workflowPrintDefinition.match({ type: "other" } as never),
			null,
		);

		const startState = workflowPrintDefinition.start(
			null as never,
			{ event: printEvent } as never,
			null as never,
		);
		assert.deepEqual(startState, { text: "hello world", runId: RUN });

		const viewNode = workflowPrintDefinition.buildViewNode?.({
			key: "node-key-print",
			id: "print-1",
			kind: "wf-print",
			state: startState,
			start: {
				event: { seq: 15 },
				location: { kind: "session" },
			},
		} as never);
		assert.deepEqual(viewNode, {
			key: "node-key-print",
			kind: "wf-print",
			id: "print-1",
			target: "chat",
			anchorSeq: 15,
			location: { kind: "session" },
			visibility: "visible",
			groupTree: "process",
			data: startState,
		});
	});

	it("matches, starts, updates, and builds view nodes for wf-error on failure", () => {
		const cmdId = "cmd-error-123";
		const runEvent = {
			type: "command/run",
			data: {
				commandId: cmdId,
				name: "wf",
				args: " impl test",
			},
		};

		assert.deepEqual(workflowErrorDefinition.match(runEvent as never), {
			id: cmdId,
			role: "start",
		});
		assert.equal(
			workflowErrorDefinition.match({
				type: "command/run",
				data: { commandId: "other-cmd", name: "other" },
			} as never),
			null,
		);

		const startState = workflowErrorDefinition.start(
			null as never,
			{ event: runEvent } as never,
			null as never,
		);
		assert.deepEqual(startState, {
			commandId: cmdId,
			name: "wf",
			args: " impl test",
			outcome: null,
		});

		// While running, buildViewNode returns null
		const runningView = workflowErrorDefinition.buildViewNode?.({
			state: startState,
		} as never);
		assert.equal(runningView, null);

		// If settled with success, buildViewNode returns null
		const successDoneEvent = {
			type: "command/done",
			data: {
				commandId: cmdId,
				kind: "success",
				text: "Workflow completed",
			},
		};
		const successState = workflowErrorDefinition.update(
			{ state: startState } as never,
			{ event: successDoneEvent } as never,
		);
		assert.equal(
			workflowErrorDefinition.buildViewNode?.({ state: successState } as never),
			null,
		);

		// If settled with error, buildViewNode returns wf-error node
		const errorDoneEvent = {
			type: "command/done",
			data: {
				commandId: cmdId,
				kind: "error",
				text: "Failed to load workflow 'impl': file not found",
			},
		};
		const errorState = workflowErrorDefinition.update(
			{ state: startState } as never,
			{ event: errorDoneEvent } as never,
		);
		assert.deepEqual(errorState, {
			commandId: cmdId,
			name: "wf",
			args: " impl test",
			outcome: {
				kind: "error",
				text: "Failed to load workflow 'impl': file not found",
			},
		});

		const viewNode = workflowErrorDefinition.buildViewNode?.({
			key: "error-view-key",
			id: cmdId,
			kind: "wf-error",
			state: errorState,
			start: {
				event: { seq: 42 },
				location: { kind: "session" },
			},
		} as never);
		assert.deepEqual(viewNode, {
			key: "error-view-key",
			kind: "wf-error",
			id: cmdId,
			target: "chat",
			anchorSeq: 42,
			location: { kind: "session" },
			visibility: "visible",
			groupTree: "process",
			data: {
				name: "wf",
				args: " impl test",
				text: "Failed to load workflow 'impl': file not found",
			},
		});
	});
});
