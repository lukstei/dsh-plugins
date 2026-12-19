/**
 * PURPOSE: Unit tests for WorkflowQueueCard component rendering queue, failed and cancelled records.
 * ALLOWED: In-memory renderToStaticMarkup assertions.
 */

import assert from "node:assert/strict";
import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
// @ts-expect-error react-dom lacks bundled type declarations in devDependencies
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "vitest";
import type { QueueRecord } from "../runner/records.ts";
import { WorkflowClientContext } from "./context.ts";
import { WorkflowQueueCard as Card } from "./WorkflowQueueCard.tsx";

function createQueueNode(queue: QueueRecord): ChatNode<"wf-queue"> {
	return {
		key: `queue-node-${queue.queueId}`,
		kind: "wf-queue",
		id: queue.queueId,
		target: "chat",
		anchorSeq: 1,
		location: { kind: "session" },
		visibility: "visible",
		groupTree: "process",
		data: queue,
	};
}

const baseQueue: QueueRecord = {
	queueId: "cmd-queue",
	runId: "cmd-queue",
	owner: "session-1",
	state: "queued",
	rawInput: " deploy.yaml env=staging ",
};

const stubCtx = {} as unknown as WorkflowClientContext;
function WorkflowQueueCard(props: Parameters<typeof Card>[0]) {
	return (
		<WorkflowClientContext.Provider value={stubCtx}>
			<Card {...props} />
		</WorkflowClientContext.Provider>
	);
}

describe("WorkflowQueueCard", () => {
	it("renders the queued command and wait message", () => {
		const html = renderToStaticMarkup(
			<WorkflowQueueCard node={createQueueNode(baseQueue)} />,
		);
		assert.ok(html.includes("dsh-wf-card"));
		assert.ok(html.includes('data-state="queued"'));
		assert.ok(html.includes("/wf"));
		assert.ok(html.includes("deploy.yaml env=staging"));
		assert.ok(html.includes("Queued"));
		assert.ok(html.includes("starts when the current turn finishes"));
		assert.ok(html.includes("Discard queued workflow"));
	});

	it("renders the failed error text", () => {
		const html = renderToStaticMarkup(
			<WorkflowQueueCard
				node={createQueueNode({
					...baseQueue,
					state: "failed",
					error: "Workflow execution failed: agent dropped",
				})}
			/>,
		);
		assert.ok(html.includes('data-state="failed"'));
		assert.ok(html.includes("Failed"));
		assert.ok(!html.includes("Discard"));
		assert.ok(html.includes("Workflow execution failed: agent dropped"));
	});

	it("renders cancelled without an error body", () => {
		const html = renderToStaticMarkup(
			<WorkflowQueueCard
				node={createQueueNode({ ...baseQueue, state: "cancelled" })}
			/>,
		);
		assert.ok(html.includes('data-state="aborted"'));
		assert.ok(html.includes("Cancelled"));
		assert.ok(html.includes("Cancelled before it started"));
	});
});
