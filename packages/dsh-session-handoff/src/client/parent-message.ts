import type {
	ChatNode,
	ChatNodeViewProps,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationNodeDefinition } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { PropsRenderFactories } from "@deepseek-ai/dsh-client-ui-slots";
import {
	QUOTE_SOURCE_ATTRIBUTE,
	TEXT_INTERACTION_SOURCE_ATTRIBUTE,
} from "@lukstei/dsh-util/hack/chat-dom";
import { parseJson } from "@lukstei/dsh-util/json";
import { createElement } from "react";
import {
	PARENT_MESSAGE_COMMAND_ID,
	PARENT_MESSAGE_RECORD,
	parentMessageArgsSchema,
} from "../parent-message.ts";

/** Display data of the parent session's last agent message. */
export interface ParentMessageChatData {
	readonly text: string;
}

declare module "@deepseek-ai/dsh-client-ui-chat/client" {
	interface ChatNodeDataMap {
		"parent-message": ParentMessageChatData;
	}
}

interface ParentMessageState {
	/** The parsed message text, or `undefined` when the record payload is malformed. */
	readonly text: string | undefined;
}

const COMMAND_ID = String(PARENT_MESSAGE_COMMAND_ID);

/**
 * Claim the parent message record's run and done exclusively, so the built-in
 * command Definition renders no generic command row beside the card.
 */
export const parentMessageDefinition: ConversationNodeDefinition<ParentMessageState> =
	{
		kind: "parent-message",
		target: "chat",
		match(event) {
			if (
				event.type === "command/run" &&
				event.data.name === PARENT_MESSAGE_RECORD
			) {
				return {
					id: String(event.data.commandId),
					role: "start",
					exclusive: true,
				};
			}
			if (
				event.type === "command/done" &&
				event.data.commandId === PARENT_MESSAGE_COMMAND_ID
			) {
				return { id: COMMAND_ID, role: "update", exclusive: true };
			}
			return null;
		},
		start(_context, match) {
			if (match.event.type !== "command/run") {
				throw new Error("parent-message requires command/run to start");
			}
			const parsed = parentMessageArgsSchema.safeParse(
				parseJson(match.event.data.args ?? ""),
			);
			return { text: parsed.success ? parsed.data.text : undefined };
		},
		update(context) {
			return context.state;
		},
		buildViewNode(context) {
			const start = context.start;
			if (
				start === undefined ||
				context.state === undefined ||
				context.state.text === undefined
			) {
				return null;
			}
			return {
				key: context.key,
				kind: "parent-message",
				id: context.id,
				target: "chat",
				anchorSeq: start.event.seq,
				location: start.location,
				visibility: "visible",
				data: { text: context.state.text },
			} satisfies ChatNode<"parent-message">;
		},
	};

/** Props of the parent message card: its node and the Chat Markdown factory. */
export type ParentMessageCardProps = Pick<
	ChatNodeViewProps<"parent-message">,
	"node"
> &
	PropsRenderFactories;

/** Labeled Markdown card showing the parent session's last agent message. */
export function ParentMessageCard({
	node,
	renderFactorySlot,
}: ParentMessageCardProps) {
	return createElement(
		"div",
		{
			className: "dsh-handoff-parent-message",
			"data-handoff-parent-message": true,
			role: "note",
			"aria-label": "Last message from parent session",
		},
		createElement(
			"div",
			{ className: "dsh-handoff-parent-message-label" },
			"Last message from parent session",
		),
		createElement(
			"div",
			{
				className: "dsh-handoff-parent-message-body",
				...{
					[QUOTE_SOURCE_ATTRIBUTE]: "markdown",
					[TEXT_INTERACTION_SOURCE_ATTRIBUTE]: "",
				},
			},
			renderFactorySlot("conversation.chat.reasoning.content", {
				text: node.data.text,
				running: false,
			}),
		),
	);
}
