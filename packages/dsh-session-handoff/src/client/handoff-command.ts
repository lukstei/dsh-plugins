import type { CommandRowProps } from "@deepseek-ai/dsh-client-ui-chat/client";
import {
	DisclosureRow,
	IconNewChatOutlineRegular,
	IconRightUpOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { InjectFace } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { createElement, type KeyboardEvent } from "react";
import { launchedSessionIdFromText } from "../launch.ts";

export interface HandoffCommandInjected {
	openSessionWindow: (hostId: SessionId, target: SessionId) => void;
}

export type HandoffCommandProps = CommandRowProps &
	InjectFace<HandoffCommandInjected>;

const SESSION_PREFIX = "session-";
const SHORT_SESSION_ID_LENGTH = 8;

function shortSessionId(id: SessionId): string {
	const text = String(id);
	const withoutPrefix = text.startsWith(SESSION_PREFIX)
		? text.slice(SESSION_PREFIX.length)
		: text;
	return withoutPrefix.slice(0, SHORT_SESSION_ID_LENGTH);
}

function isActivationKey(event: KeyboardEvent): boolean {
	return event.key === "Enter" || event.key === " ";
}

/** Plain command row for running/error results and unparseable success text. */
function CommandRow({
	summary,
	running = false,
	error = false,
}: {
	summary: string;
	running?: boolean;
	error?: boolean;
}) {
	return createElement(
		"div",
		{
			className: "dsh-handoff-command-row",
			"data-state": running ? "running" : error ? "error" : "ok",
		},
		createElement(DisclosureRow, {
			icon: createElement(IconNewChatOutlineRegular, { size: 14 }),
			title: "handoff",
			open: false,
			expandable: false,
			running,
			onToggle: () => {},
			collapsedContent: createElement(
				"span",
				{
					className: "dsh-handoff-command-summary",
					"data-error": error ? "true" : undefined,
					role: running || error ? "status" : undefined,
				},
				summary,
			),
		}),
	);
}

/**
 * Render a successful `/handoff` command as a session card that opens the launched
 * session as a subwindow over the session that ran the command.
 */
export function HandoffCommand({
	node,
	sessionId,
	useSessions,
	openSessionWindow,
}: HandoffCommandProps) {
	const targetId = launchedSessionIdFromText(node.outcome?.text);
	// Select the title string, not the summary object: the list store rebuilds
	// every summary on each publish and would re-render every command card.
	const targetTitle = useSessions((state) =>
		targetId === undefined ? undefined : state.byId[targetId]?.displayTitle,
	);

	if (node.outcome === null) {
		return CommandRow({ summary: "Running…", running: true });
	}
	if (node.outcome.kind === "error") {
		return CommandRow({
			summary: node.outcome.text ?? "Failed",
			error: true,
		});
	}
	if (targetId === undefined) {
		return CommandRow({ summary: node.outcome.text ?? "Done" });
	}

	const title =
		targetTitle === undefined
			? "Handoff launched"
			: targetTitle.trim() === ""
				? "Untitled Task"
				: targetTitle;
	const meta =
		targetTitle === undefined
			? `Session ${shortSessionId(targetId)} unavailable`
			: `Handoff · Session ${shortSessionId(targetId)}`;
	const open =
		targetTitle === undefined
			? undefined
			: () => openSessionWindow(sessionId, targetId);
	const handleKeyDown =
		open === undefined
			? undefined
			: (event: KeyboardEvent<HTMLDivElement>) => {
					if (!isActivationKey(event)) return;
					event.preventDefault();
					open();
				};

	return createElement(
		"div",
		{
			className: "dsh-handoff-card",
			"data-handoff-card": true,
			"data-clickable": open !== undefined ? "true" : undefined,
			"data-session-id": targetId,
			onClick: open,
			onKeyDown: handleKeyDown,
			tabIndex: open !== undefined ? 0 : undefined,
			role: open !== undefined ? "button" : undefined,
			title: open !== undefined ? "Open in a window" : undefined,
		},
		createElement(
			"span",
			{ className: "dsh-handoff-card-icon", "aria-hidden": true },
			createElement(IconRightUpOutlineRegular, { size: 20 }),
		),
		createElement(
			"div",
			{ className: "dsh-handoff-card-details" },
			createElement("span", { className: "dsh-handoff-card-title" }, title),
			createElement("span", { className: "dsh-handoff-card-meta" }, meta),
		),
	);
}
