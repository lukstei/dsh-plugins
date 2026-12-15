/**
 * PURPOSE: Progress row component for wf-step chat nodes in chat feed.
 * ALLOWED: React rendering.
 * FORBIDDEN: State, network, direct DOM manipulation.
 */

import type { ChatNodeViewProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import type React from "react";
import { stepDisplay } from "../state/index.ts";
import { CheckIcon } from "./icons.tsx";
import type { ClientRun } from "./run.ts";
import { useWorkflowRunState } from "./store.ts";
import { WorkflowStyles } from "./WorkflowStyles.tsx";

export interface WorkflowStepChatData {
	/** The step this row announces. */
	readonly step: number;
	readonly label: string;
	readonly runId: string;
}

export type StepStatus = "running" | "done" | "paused" | "aborted" | "error";

export type WorkflowStepRowProps = Pick<ChatNodeViewProps<"wf-step">, "node">;

/**
 * Purpose: Derives the row's status from the run's per-step display.
 * Contract:
 * - Inputs: stepData with the step it announces, and the run when the client has it.
 * - Outputs: StepStatus; a row without a known run is done. A step past the run's current step is a dispatched parallel-wave
 *   sibling: it shows its wave item's result when finished, otherwise it follows the run (running, paused or aborted).
 * - Throws: None.
 */
export function deriveStepStatus(
	stepData: WorkflowStepChatData,
	run?: ClientRun,
): StepStatus {
	if (run === undefined) return "done";
	const display = stepDisplay(run.state)[stepData.step];
	switch (display) {
		case "running":
			return waveItemFinished(run, stepData.step) ? "done" : "running";
		case "paused":
			return "paused";
		case "failed":
			return "error";
		case "aborted":
			return "aborted";
		case "done":
			return "done";
		case "pending":
			if (waveItemFinished(run, stepData.step)) return "done";
			switch (run.state.status) {
				case "running":
					return "running";
				case "paused":
					return "paused";
				case "aborted":
					return "aborted";
				case "completed":
					return "done";
			}
	}
}

/** A plain subagent step (no foreach) has one wave item keyed `<step>:_`. */
function waveItemFinished(run: ClientRun, step: number): boolean {
	const definition = run.workflow.steps[step];
	if (
		definition === undefined ||
		definition.kind !== "subagent" ||
		definition.foreach !== undefined
	)
		return false;
	const { state } = run;
	if (state.status !== "running" && state.status !== "paused") return false;
	const wave = state.wave;
	return wave !== undefined && wave.done[`${step}:_`] !== undefined;
}

/** The failure a failed row shows: the pause's error. */
function failureOf(run: ClientRun | undefined): string | undefined {
	return run?.state.status === "paused" && run.state.reason.kind === "failed"
		? run.state.reason.error
		: undefined;
}

/**
 * Step progress row mounted in conversation.chat.node slot.
 * CONTRACT:
 * - Input: ChatNodeViewProps with node containing WorkflowStepChatData.
 * - Output: formatted row with step status icon, label, and lifecycle badge.
 */
export function WorkflowStepRow({
	node,
}: WorkflowStepRowProps): React.JSX.Element {
	const run = useWorkflowRunState(node.data.runId);
	const status = deriveStepStatus(node.data, run);
	const errorMessage = status === "error" ? failureOf(run) : undefined;

	return (
		<>
			<WorkflowStyles />
			<div className="dsh-wf-step-row" data-kind="step" data-status={status}>
				<span
					className="dsh-wf-step-icon"
					data-status={status}
					aria-hidden="true"
				>
					{status === "running" && <span className="dsh-wf-pulse-dot" />}
					{status === "done" && <CheckIcon />}
					{status === "paused" && "\u275a\u275a"}
					{status === "aborted" && "\u2715"}
					{status === "error" && "\u2715"}
				</span>
				<span className="dsh-wf-step-label">{node.data.label}</span>
				{status === "running" && (
					<span className="dsh-wf-badge-running">Running...</span>
				)}
				{status === "paused" && (
					<span className="dsh-wf-badge-paused">Paused</span>
				)}
				{status === "aborted" && (
					<span className="dsh-wf-badge-aborted">Discarded</span>
				)}
				{status === "error" && (
					<span className="dsh-wf-badge-aborted">✕ Failed</span>
				)}
			</div>
			{errorMessage && <div className="dsh-wf-step-error">{errorMessage}</div>}
		</>
	);
}
