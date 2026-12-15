import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type React from "react";
import { useEffect, useState } from "react";
import {
	parseRunRecord,
	RUN_RECORD_NAME,
	type RunRecord,
} from "../../runner/records.ts";
import { projectRun } from "../run.ts";
import { setWorkflowState } from "../store.ts";
import { WorkflowCommandCard } from "../WorkflowCommandCard.tsx";
import { WorkflowPrintStep } from "../WorkflowPrintStep.tsx";
import { WorkflowStepRow } from "../WorkflowStepRow.tsx";

export type DshEvent = {
	readonly type: "command/run";
	readonly data: {
		readonly name?: string;
		readonly args: string;
	};
};

export interface DshEventReplayerProps {
	readonly events: readonly DshEvent[];
	readonly autoPlay?: boolean;
	readonly intervalMs?: number;
}

interface ReplayerState {
	card: ChatNode<"wf-state"> | undefined;
	entries: Array<
		| { kind: "step"; node: ChatNode<"wf-step">; id: string }
		| { kind: "print"; node: ChatNode<"wf-print">; id: string }
	>;
}

function node<K extends "wf-step" | "wf-print">(
	kind: K,
	id: string,
	data: ChatNode<K>["data"],
): ChatNode<K> {
	return {
		key: id,
		kind,
		id,
		target: "chat",
		anchorSeq: 0,
		location: { kind: "unresolved" },
		visibility: "visible",
		groupTree: "process",
		data,
	} as ChatNode<K>;
}

function reduceDshEvents(events: readonly DshEvent[]): ReplayerState {
	const records: RunRecord[] = [];
	const entries: ReplayerState["entries"] = [];

	for (const event of events) {
		if (event.data.name !== RUN_RECORD_NAME) continue;
		const record = parseRunRecord(event.data.args);
		if (record === undefined)
			throw new Error(`Invalid ${RUN_RECORD_NAME} fixture: ${event.data.args}`);
		records.push(record);
		if (record.kind !== "display") continue;
		const { display } = record;
		if (display.kind === "step")
			entries.push({
				kind: "step",
				id: display.id,
				node: node("wf-step", display.id, {
					step: display.step,
					label: display.label,
					runId: display.runId,
				}),
			});
		else
			entries.push({
				kind: "print",
				id: display.id,
				node: node("wf-print", display.id, {
					text: display.text,
					runId: display.runId,
				}),
			});
	}

	const run = projectRun(records);
	const card: ChatNode<"wf-state"> | undefined =
		run === undefined
			? undefined
			: {
					key: run.state.runId,
					kind: "wf-state",
					id: run.state.runId,
					target: "chat",
					anchorSeq: 0,
					location: { kind: "unresolved" },
					visibility: "visible",
					groupTree: "process",
					data: run,
				};
	// The rows read the run from the store, so replaying publishes it there.
	if (run !== undefined)
		setWorkflowState(SessionId(run.state.owner), run, run.state.runId);
	return { card, entries };
}

const mockRenderFactorySlot = (_name: string, props: object) => (
	<div data-markdown="">{(props as { text?: string }).text}</div>
);

export function DshEventReplayer({
	events,
	autoPlay = true,
	intervalMs = 400,
}: DshEventReplayerProps): React.JSX.Element {
	const [index, setIndex] = useState(autoPlay ? 1 : events.length);

	useEffect(() => {
		if (!autoPlay || index >= events.length) return;
		const timer = setTimeout(() => {
			setIndex((prev) => Math.min(prev + 1, events.length));
		}, intervalMs);
		return () => clearTimeout(timer);
	}, [autoPlay, index, events.length, intervalMs]);

	const { card, entries } = reduceDshEvents(events.slice(0, index));

	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "8px",
				padding: "16px",
				maxWidth: "700px",
				margin: "0 auto",
			}}
		>
			{card && <WorkflowCommandCard node={card} />}
			{entries.map((entry) =>
				entry.kind === "step" ? (
					<WorkflowStepRow key={entry.id} node={entry.node} />
				) : (
					<WorkflowPrintStep
						key={entry.id}
						node={entry.node}
						renderFactorySlot={mockRenderFactorySlot}
					/>
				),
			)}
		</div>
	);
}
