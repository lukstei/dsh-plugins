/**
 * PURPOSE: Unit tests for WorkflowStepRow component and step status derivation.
 * ALLOWED: In-memory tests, assertion checks.
 */

import assert from "node:assert/strict";
import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
// @ts-expect-error react-dom lacks bundled type declarations in devDependencies
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, it } from "vitest";
import type { ClientRun } from "./run.ts";
import { clearWorkflowState, setWorkflowState } from "./store.ts";
import { runState } from "./test-support.ts";
import {
	deriveStepStatus,
	type WorkflowStepChatData,
	WorkflowStepRow,
} from "./WorkflowStepRow.tsx";

const testRunId = "run-step-1";

function createMockRun(
	step: number,
	status: "running" | "paused" | "aborted" | "completed",
	/** A failure error; the run is then paused as failed. */
	error?: string,
): ClientRun {
	return {
		workflow: {
			name: "Test Workflow",
			args: {},
			steps: [
				{ kind: "prompt", name: "Step 1", prompt: "first" },
				{ kind: "prompt", name: "Step 2", prompt: "second" },
			],
		},
		invocation: {
			targetPath: "test.yaml",
			resolvedArgs: {},
			runId: testRunId,
		},
		state: error
			? runState({
					runId: testRunId,
					status: "paused",
					step: step,
					reason: "failed",
					error,
				})
			: runState({ runId: testRunId, status, step: step }),
	};
}

function createWaveRun(
	step: number,
	status: "running" | "paused" | "aborted" | "completed",
	wave?: {
		readonly done: Record<string, string>;
		readonly failed: Record<string, string>;
	},
): ClientRun {
	return {
		workflow: {
			name: "Test Wave Workflow",
			args: {},
			steps: [
				{
					kind: "subagent",
					name: "Step 1",
					prompt: "first",
					config: {},
				},
				{
					kind: "subagent",
					name: "Step 2",
					prompt: "second",
					config: {},
				},
			],
		},
		invocation: {
			targetPath: "test.yaml",
			resolvedArgs: {},
			runId: testRunId,
		},
		state: runState({
			runId: testRunId,
			status,
			step,
			stepCount: 2,
			wave,
		}),
	};
}

function createStepNode(
	overrides?: Partial<WorkflowStepChatData>,
	nodeId = "wf-step-sess-1-0",
): ChatNode<"wf-step"> {
	return {
		key: "step-node-1",
		kind: "wf-step",
		id: nodeId,
		target: "chat",
		anchorSeq: 1,
		location: { kind: "unresolved" },
		visibility: "visible",
		data: {
			step: 0,
			label: "Step 1 of 2: Setup",
			runId: testRunId,
			...overrides,
		},
	};
}

describe("deriveStepStatus", () => {
	it("derives running status when step matches active step and workflow is running", () => {
		const run = createMockRun(0, "running");
		const status = deriveStepStatus(
			{
				step: 0,
				label: "Step 1",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "running");
	});

	it("derives done status when step is prior to active step", () => {
		const run = createMockRun(1, "running");
		const status = deriveStepStatus(
			{
				step: 0,
				label: "Step 1",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "done");
	});

	it("derives done status when workflow is completed", () => {
		const run = createMockRun(2, "completed");
		const status = deriveStepStatus(
			{
				step: 1,
				label: "Step 2",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "done");
	});

	it("derives paused status when step matches active index and workflow is paused", () => {
		const run = createMockRun(0, "paused");
		const status = deriveStepStatus(
			{
				step: 0,
				label: "Step 1",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "paused");
	});

	it("derives aborted status when step matches active index and workflow is aborted", () => {
		const run = createMockRun(1, "aborted");
		const status = deriveStepStatus(
			{
				step: 1,
				label: "Step 2",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "aborted");
	});

	it("derives done status for prior steps even when workflow is aborted", () => {
		const run = createMockRun(1, "aborted", "Step 2 failed");
		const status = deriveStepStatus(
			{
				step: 0,
				label: "Step 1",
				runId: testRunId,
			},
			run,
		);
		assert.equal(status, "done");
	});

	it("derives error status for the failed step of a failed pause", () => {
		const run = createMockRun(0, "paused", "Step 1 failed");
		const status = deriveStepStatus(
			{ step: 0, label: "Step 1", runId: testRunId },
			run,
		);
		assert.equal(status, "error");
	});

	it("defaults to done when no active workflow run is present in store", () => {
		const status = deriveStepStatus({
			step: 0,
			label: "Step 1",
			runId: testRunId,
		});
		assert.equal(status, "done");
	});

	it("derives running status for a dispatched parallel-wave sibling not yet reached", () => {
		const run = createWaveRun(0, "running");
		const status = deriveStepStatus(
			{ step: 1, label: "Step 2", runId: testRunId },
			run,
		);
		assert.equal(status, "running");
	});

	it("derives done status when a parallel-wave step's item already finished", () => {
		const run = createWaveRun(0, "running", {
			done: { "1:_": "result" },
			failed: {},
		});
		const status = deriveStepStatus(
			{ step: 1, label: "Step 2", runId: testRunId },
			run,
		);
		assert.equal(status, "done");
	});

	it("derives done status for the active wave step once its item finished", () => {
		const run = createWaveRun(0, "running", {
			done: { "0:_": "result" },
			failed: {},
		});
		const status = deriveStepStatus(
			{ step: 0, label: "Step 1", runId: testRunId },
			run,
		);
		assert.equal(status, "done");
	});

	it("derives paused and aborted status for unfinished wave siblings", () => {
		const pausedRun = createWaveRun(0, "paused");
		assert.equal(
			deriveStepStatus(
				{ step: 1, label: "Step 2", runId: testRunId },
				pausedRun,
			),
			"paused",
		);
		const abortedRun = createWaveRun(0, "aborted");
		assert.equal(
			deriveStepStatus(
				{ step: 1, label: "Step 2", runId: testRunId },
				abortedRun,
			),
			"aborted",
		);
	});
});

describe("WorkflowStepRow", () => {
	const sessionId = "sess-1" as SessionId;

	afterEach(() => {
		clearWorkflowState(sessionId);
	});

	it("renders running state with pulse dot and Running badge", () => {
		setWorkflowState(sessionId, createMockRun(0, "running"), testRunId);
		const node = createStepNode({ step: 0 });
		const html = renderToStaticMarkup(<WorkflowStepRow node={node} />);

		assert.match(html, /class="dsh-wf-step-row"/);
		assert.match(html, /data-status="running"/);
		assert.match(html, /class="dsh-wf-pulse-dot"/);
		assert.match(html, /Running\.\.\./);
	});

	it("renders done state with CheckIcon when step is finished", () => {
		setWorkflowState(sessionId, createMockRun(1, "running"), testRunId);
		const node = createStepNode({ step: 0 });
		const html = renderToStaticMarkup(<WorkflowStepRow node={node} />);

		assert.match(html, /class="dsh-wf-step-row"/);
		assert.match(html, /data-status="done"/);
		assert.match(html, /<svg/);
	});

	it("renders discarded/aborted state with Discarded badge", () => {
		setWorkflowState(sessionId, createMockRun(0, "aborted"), testRunId);
		const node = createStepNode({ step: 0 });
		const html = renderToStaticMarkup(<WorkflowStepRow node={node} />);

		assert.match(html, /class="dsh-wf-step-row"/);
		assert.match(html, /data-status="aborted"/);
		assert.match(html, /class="dsh-wf-badge-aborted"/);
		assert.match(html, /Discarded/);
	});

	it("renders discarded error node with Discarded badge", () => {
		setWorkflowState(sessionId, createMockRun(0, "aborted"), testRunId);
		const node = createStepNode({
			step: 0,
			label: "Workflow discarded at step 1 of 2: Setup",
		});
		const html = renderToStaticMarkup(<WorkflowStepRow node={node} />);

		assert.match(html, /class="dsh-wf-step-row"/);
		assert.match(html, /data-status="aborted"/);
		assert.match(html, /class="dsh-wf-badge-aborted"/);
		assert.match(html, /Discarded/);
		assert.match(html, /Workflow discarded at step 1 of 2: Setup/);
	});

	it("renders error state with Failed badge and error message", () => {
		setWorkflowState(
			sessionId,
			createMockRun(0, "paused", "Execution exploded"),
			testRunId,
		);
		const node = createStepNode({
			step: 0,
			label: "Workflow execution failed at step 1 of 2: Execution exploded",
		});
		const html = renderToStaticMarkup(<WorkflowStepRow node={node} />);

		assert.match(html, /class="dsh-wf-step-row"/);
		assert.match(html, /data-status="error"/);
		assert.match(html, /class="dsh-wf-badge-aborted"/);
		assert.match(html, /Failed/);
		assert.match(html, /Execution exploded/);
	});
});
