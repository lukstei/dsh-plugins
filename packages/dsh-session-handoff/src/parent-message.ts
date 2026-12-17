import type { CommandId } from "@deepseek-ai/dsh-commands";
import { z } from "zod";

/** Session record name of the run that carries the parent session's last agent message. */
export const PARENT_MESSAGE_RECORD = "handoff-parent-message";

/**
 * Fixed command id of the record, so the client pairs its run and done without
 * relying on a name on `command/done`.
 */
export const PARENT_MESSAGE_COMMAND_ID = "handoff-parent-message" as CommandId;

/** Stored args of a parent message record: the exact last text-bearing assistant message. */
export const parentMessageArgsSchema = z.object({
	text: z.string().refine((text) => text.trim() !== ""),
});

/** Parsed args of one parent message record. */
export type ParentMessageArgs = Readonly<
	z.infer<typeof parentMessageArgsSchema>
>;

/**
 * JSON args stored on the parent message run.
 * @param text - exact last text-bearing assistant message of the parent session.
 * @returns JSON text carrying the message.
 */
export function parentMessageArgs(text: string): string {
	const args: ParentMessageArgs = { text };
	return JSON.stringify(args);
}
