/**
 * PURPOSE: Compact chat card for a `/wf` command queued behind the current agent turn.
 * ALLOWED: React rendering of queue record presentation state.
 * FORBIDDEN: Direct agent manipulation, command dispatch, inline filesystem operations.
 */

import type { ChatNodeViewProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type React from "react";
import type { QueueRecord } from "../runner/records.ts";
import { sendDiscardQueuedCommand } from "./actions.ts";
import { useWorkflowClientContext } from "./context.ts";
import { DiscardIcon } from "./icons.tsx";
import { WorkflowStyles } from "./WorkflowStyles.tsx";

export type WorkflowQueueCardProps = Pick<
	ChatNodeViewProps<"wf-queue">,
	"node"
>;

/**
 * Purpose: Renders a queued, failed or cancelled `/wf` presentation record in the chat.
 * Contract:
 * - Inputs: WorkflowQueueCardProps containing a 'wf-queue' chat node.
 * - Outputs: React JSX element naming the submitted command and queue state.
 * - Throws: None.
 */
export function WorkflowQueueCard({
	node,
}: WorkflowQueueCardProps): React.JSX.Element {
	const ctx = useWorkflowClientContext();
	const queue: QueueRecord = node.data;
	const rawInput = queue.rawInput.trim();
	const isQueued = queue.state === "queued";
	const isCancelled = queue.state === "cancelled";
	const cardState = isQueued ? "queued" : isCancelled ? "aborted" : "failed";
	const errorText =
		queue.error !== undefined ? queue.error : "Workflow failed to start";
	const handleDiscard = async () => {
		try {
			await sendDiscardQueuedCommand(ctx, queue.owner as SessionId);
		} catch (err: unknown) {
			console.error("Failed to discard queued workflow:", err);
		}
	};
	return (
		<>
			<WorkflowStyles />
			<div className="dsh-wf-card" data-state={cardState}>
				<div className="dsh-wf-header">
					<div className="dsh-wf-title-group">
						<span className="dsh-wf-command-badge">/wf</span>
						{rawInput.length > 0 && (
							<span className="dsh-wf-args" title={rawInput}>
								{rawInput}
							</span>
						)}
					</div>
					<div className="dsh-wf-status">
						{isQueued && <span className="dsh-wf-badge-queued">◷ Queued</span>}
						{isQueued && (
							<button
								type="button"
								className="dsh-wf-discard-btn"
								onClick={handleDiscard}
								title="Discard queued workflow"
								aria-label="Discard queued workflow"
							>
								<DiscardIcon />
								<span className="dsh-wf-discard-btn-label">Discard</span>
							</button>
						)}
						{isCancelled && (
							<span className="dsh-wf-badge-aborted">✕ Cancelled</span>
						)}
						{!isQueued && !isCancelled && (
							<span className="dsh-wf-badge-failed">✕ Failed</span>
						)}
					</div>
				</div>

				{isQueued && (
					<div className="dsh-wf-body" data-queued="true">
						Queued — starts when the current turn finishes
					</div>
				)}
				{isCancelled && (
					<div className="dsh-wf-body" data-error="true">
						Cancelled before it started
					</div>
				)}
				{!isQueued && !isCancelled && (
					<div className="dsh-wf-body" data-error="true">
						{errorText}
					</div>
				)}
			</div>
		</>
	);
}
