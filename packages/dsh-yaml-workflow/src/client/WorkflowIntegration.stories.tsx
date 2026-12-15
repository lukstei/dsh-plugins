import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { Story } from "@ladle/react";
import { RUN_RECORD_NAME, type RunRecord } from "../runner/records.ts";
import {
	type DshEvent,
	DshEventReplayer,
} from "./stories/DshEventReplayer.tsx";
import { runState } from "./test-support.ts";
import { WorkflowCommandCard } from "./WorkflowCommandCard.tsx";
import { WorkflowPrintStep } from "./WorkflowPrintStep.tsx";
import { WorkflowStepRow } from "./WorkflowStepRow.tsx";

const SECTION_STYLE = {
	display: "flex",
	flexDirection: "column" as const,
	gap: "10px",
	marginBottom: "32px",
};

const TITLE_STYLE = {
	fontSize: "12px",
	fontWeight: 700,
	letterSpacing: "0.08em",
	textTransform: "uppercase" as const,
	opacity: 0.6,
	borderBottom: "1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.12))",
	paddingBottom: "6px",
	margin: "0 0 4px 0",
};

const record = (value: RunRecord): DshEvent => ({
	type: "command/run",
	data: { name: RUN_RECORD_NAME, args: JSON.stringify(value) },
});

const replayEvents = (
	runId: string,
	targetPath: string,
	...rest: readonly RunRecord[]
): readonly DshEvent[] => [
	record({
		kind: "def",
		def: {
			runId,
			owner: "story-session",
			workflow: {
				steps: [
					{ kind: "prompt", name: "Step 1", prompt: "step 1" },
					{ kind: "prompt", name: "Step 2", prompt: "step 2" },
				],
				args: {},
			},
			invocation: { targetPath, resolvedArgs: {}, runId },
		},
	}),
	record({
		kind: "event",
		event: { type: "init", runId, owner: "story-session", stepCount: 2 },
	}),
	...rest.map(record),
];

const stepDisplay = (
	runId: string,
	step: number,
	label: string,
): RunRecord => ({
	kind: "display",
	display: { kind: "step", id: `${runId}-step-${step}`, runId, step, label },
});

const stepDone = (runId: string, step: number): RunRecord => ({
	kind: "event",
	event: { type: "step-completed", runId, owner: "story-session", step },
});

const SUCCESS_EVENTS = replayEvents(
	"wf-1",
	"deploy.yml --env=production",
	stepDisplay("wf-1", 0, "Validate deployment schema"),
	{
		kind: "display",
		display: {
			kind: "print",
			id: "print-1",
			runId: "wf-1",
			step: 0,
			text: "Target cluster: us-east-1a\nActive pods: 4",
		},
	},
	stepDone("wf-1", 0),
	stepDisplay("wf-1", 1, "Deploy container image v1.4.2"),
	stepDone("wf-1", 1),
);

const FAILURE_EVENTS = replayEvents(
	"wf-2",
	"test-and-publish.yml",
	stepDisplay("wf-2", 0, "Run lint and typecheck"),
	stepDone("wf-2", 0),
	stepDisplay("wf-2", 1, "Run integration tests"),
	{
		kind: "display",
		display: {
			kind: "print",
			id: "print-10",
			runId: "wf-2",
			step: 1,
			text: "FAIL test/e2e/auth.spec.ts\n  ✕ database connection pool exhausted after 5000ms",
		},
	},
	{
		kind: "event",
		event: {
			type: "paused",
			runId: "wf-2",
			owner: "story-session",
			reason: {
				kind: "failed",
				resumeAt: 1,
				error: "integration tests failed",
			},
		},
	},
);

function createMockStateNode(
	status: "running" | "paused" | "aborted" | "completed",
	targetPath = "build.yml --clean",
	gate?: string,
	failure?: string,
): ChatNode<"wf-state"> {
	const steps = gate
		? [{ kind: "prompt" as const, name: "Step 1", prompt: "gate step", gate }]
		: [{ kind: "prompt" as const, name: "Step 1", prompt: "step 1" }];
	return {
		key: "state-demo",
		kind: "wf-state",
		id: "state-demo",
		target: "chat",
		anchorSeq: 0,
		location: { kind: "unresolved" },
		visibility: "visible",
		groupTree: "process",
		data: {
			workflow: { steps, args: {} },
			invocation: { targetPath, resolvedArgs: {}, runId: "demo-run" },
			state:
				failure === undefined
					? runState({ runId: "demo-run", status, step: 0, stepCount: 1 })
					: runState({
							runId: "demo-run",
							status: "paused",
							reason: "failed",
							error: failure,
							step: 0,
							stepCount: 1,
						}),
		},
	};
}

function createMockStepNode(
	id: string,
	label: string,
	step = 0,
	runId = "demo-run",
): ChatNode<"wf-step"> {
	return {
		key: id,
		kind: "wf-step",
		id,
		target: "chat",
		anchorSeq: 0,
		location: { kind: "unresolved" },
		visibility: "visible",
		groupTree: "process",
		data: {
			step,
			label,
			runId,
		},
	};
}

function createMockPrintNode(
	id: string,
	text: string,
	runId = "demo-run",
): ChatNode<"wf-print"> {
	return {
		key: id,
		kind: "wf-print",
		id,
		target: "chat",
		anchorSeq: 0,
		location: { kind: "unresolved" },
		visibility: "visible",
		groupTree: "process",
		data: {
			text,
			runId,
		},
	};
}

export const AllVariants: Story = () => (
	<div style={{ display: "flex", flexDirection: "column" }}>
		{/* Static States */}
		<section style={SECTION_STYLE}>
			<h3 style={TITLE_STYLE}>1. Command Card States</h3>
			<div>
				<div style={{ fontSize: "11px", opacity: 0.5, marginBottom: "4px" }}>
					Running
				</div>
				<WorkflowCommandCard node={createMockStateNode("running")} />
			</div>

			<div>
				<div style={{ fontSize: "11px", opacity: 0.5, marginBottom: "4px" }}>
					Success
				</div>
				<WorkflowCommandCard
					node={createMockStateNode("completed", "build.yml --clean")}
				/>
			</div>

			<div>
				<div style={{ fontSize: "11px", opacity: 0.5, marginBottom: "4px" }}>
					Paused at Gate
				</div>
				<WorkflowCommandCard
					node={createMockStateNode(
						"paused",
						"deploy.yml --env=production",
						"Approval required before rollout",
					)}
				/>
			</div>

			<div>
				<div style={{ fontSize: "11px", opacity: 0.5, marginBottom: "4px" }}>
					Failed
				</div>
				<WorkflowCommandCard
					node={createMockStateNode(
						"paused",
						"deploy.yml --env=production",
						undefined,
						"provider returned 500 after 3 attempts",
					)}
				/>
			</div>

			<div>
				<div style={{ fontSize: "11px", opacity: 0.5, marginBottom: "4px" }}>
					Aborted
				</div>
				<WorkflowCommandCard
					node={createMockStateNode("aborted", "deploy.yml --env=production")}
				/>
			</div>
		</section>

		{/* Step and Print Rows */}
		<section style={SECTION_STYLE}>
			<h3 style={TITLE_STYLE}>2. Step Rows & Print Logs</h3>
			<WorkflowStepRow
				node={createMockStepNode("step-demo-1", "Execute database migrations")}
			/>
			<WorkflowStepRow
				node={createMockStepNode(
					"step-demo-2",
					"Pull container image registry.internal/app:latest",
					1,
				)}
			/>
			<WorkflowPrintStep
				node={createMockPrintNode(
					"print-demo-1",
					"Single-line info log: 4 nodes ready, 0 cordoned",
				)}
				renderFactorySlot={(_name, props) => (
					<div data-markdown="">{(props as { text?: string }).text}</div>
				)}
			/>
			<WorkflowPrintStep
				node={createMockPrintNode(
					"print-demo-2",
					`[INFO] Connecting to cluster us-central1...\n[INFO] Cluster state: OK\n[SUCCESS] Pipeline checks completed`,
				)}
				renderFactorySlot={(_name, props) => (
					<div data-markdown="">{(props as { text?: string }).text}</div>
				)}
			/>
		</section>

		{/* Live DSH Event Replay: Success */}
		<section style={SECTION_STYLE}>
			<h3 style={TITLE_STYLE}>3. DSH Event Replay (Success Run)</h3>
			<DshEventReplayer events={SUCCESS_EVENTS} autoPlay={false} />
		</section>

		{/* Live DSH Event Replay: Failure */}
		<section style={SECTION_STYLE}>
			<h3 style={TITLE_STYLE}>4. DSH Event Replay (Failure Run)</h3>
			<DshEventReplayer events={FAILURE_EVENTS} autoPlay={false} />
		</section>
	</div>
);
