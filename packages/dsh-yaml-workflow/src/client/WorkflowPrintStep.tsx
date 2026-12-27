/**
 * PURPOSE: Output row component for wf-print chat nodes in chat feed.
 * ALLOWED: React rendering, local expand/collapse state, content overflow measurement.
 * FORBIDDEN: Network, store mutations, direct DOM manipulation.
 */

import type { ChatNodeViewProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { PropsRenderFactories } from "@deepseek-ai/dsh-client-ui-slots";
import {
	QUOTE_SOURCE_ATTRIBUTE,
	TEXT_INTERACTION_SOURCE_ATTRIBUTE,
} from "@lukstei/dsh-util/hack/chat-dom";
import type React from "react";
import { type MouseEvent, useEffect, useState } from "react";
import { WorkflowMarkdown } from "./WorkflowMarkdown.tsx";
import { WorkflowStyles } from "./WorkflowStyles.tsx";

export interface WorkflowPrintChatData {
	readonly text: string;
	readonly runId: string;
}

export type WorkflowPrintStepProps = Pick<
	ChatNodeViewProps<"wf-print">,
	"node"
> &
	PropsRenderFactories;

export interface WorkflowPrintStepViewProps extends PropsRenderFactories {
	readonly text: string;
	readonly expanded: boolean;
	readonly overflowing: boolean;
	readonly contentRef: (element: HTMLDivElement | null) => void;
	readonly onToggle: () => void;
}

/** A click that ends a text selection inside the print output must not collapse or expand it. */
function selectionClearOf(element: Element): boolean {
	const selection = document.getSelection();
	if (selection === null || selection.isCollapsed) return true;
	return !selection.containsNode(element, true);
}

/**
 * Purpose: Render the print output row with its collapsed or expanded presentation.
 * Contract:
 * - Inputs: text, expanded and overflowing flags, content ref callback, toggle callback, and factory renderer.
 * - Outputs: Quotable Markdown output clipped to five lines while collapsed; clicking a collapsed overflowing row expands it; an expanded row collapses only through the Show less control.
 * - Throws: None.
 */
export function WorkflowPrintStepView({
	text,
	expanded,
	overflowing,
	contentRef,
	onToggle,
	renderFactorySlot,
}: WorkflowPrintStepViewProps): React.JSX.Element {
	const showToggle = overflowing || expanded;
	const handleStepClick = (event: MouseEvent<HTMLDivElement>): void => {
		// edge case: editing or re-reading expanded output must not collapse it by accident
		if (expanded || !overflowing) return;
		if (
			event.target instanceof Element &&
			event.target.closest("a, button") !== null
		) {
			return;
		}
		if (!selectionClearOf(event.currentTarget)) return;
		onToggle();
	};

	return (
		<>
			<WorkflowStyles />
			<div
				className="dsh-wf-print-step"
				data-expanded={expanded ? "true" : "false"}
				data-collapsible={showToggle ? "true" : "false"}
				onClick={handleStepClick}
			>
				<div
					ref={contentRef}
					className="dsh-wf-print-content"
					{...{
						[QUOTE_SOURCE_ATTRIBUTE]: "markdown",
						[TEXT_INTERACTION_SOURCE_ATTRIBUTE]: "",
					}}
				>
					<WorkflowMarkdown text={text} renderFactorySlot={renderFactorySlot} />
				</div>
				{showToggle && (
					<button
						type="button"
						className="dsh-wf-print-toggle"
						aria-expanded={expanded}
						onClick={onToggle}
					>
						{expanded ? "Show less" : "Show more"}
					</button>
				)}
			</div>
		</>
	);
}

/**
 * Markdown-rendered print output row mounted in conversation.chat.node slot.
 * CONTRACT:
 * - Input: ChatNodeViewProps with node containing WorkflowPrintChatData and factory renderer.
 * - Output: Collapsible Markdown-rendered text block, collapsed to about five lines by default.
 */
export function WorkflowPrintStep({
	node,
	renderFactorySlot,
}: WorkflowPrintStepProps): React.JSX.Element {
	const text = node.data.text;
	const [expanded, setExpanded] = useState(false);
	const [overflowing, setOverflowing] = useState(false);
	const [content, setContent] = useState<HTMLDivElement | null>(null);

	useEffect(() => {
		// While expanded the whole output shows, so there is nothing to measure.
		if (content === null || expanded || text.length === 0) return;
		const measure = (): void => {
			setOverflowing(content.scrollHeight > content.clientHeight + 1);
		};
		measure();
		// A narrower chat column re-decides whether the five-line clamp cuts the output.
		const observer = new ResizeObserver(measure);
		observer.observe(content);
		return () => {
			observer.disconnect();
		};
	}, [content, expanded, text]);

	return (
		<WorkflowPrintStepView
			text={text}
			expanded={expanded}
			overflowing={overflowing}
			contentRef={setContent}
			onToggle={() => setExpanded((value) => !value)}
			renderFactorySlot={renderFactorySlot}
		/>
	);
}
