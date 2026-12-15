/** Styles for handoff bookkeeping rows in the transcript. */
import { installStyles } from "@lukstei/dsh-util/client/styles.ts";

export const HANDOFF_CSS = `
/* The transcript row of the carried approvals record; the chat keeps a row around an empty view. */
[data-chat-flow-kind="command"]:has([data-handoff-record]) {
  display: none;
}
`;

export function registerHandoffStyles(pluginId: string): () => void {
	return installStyles(HANDOFF_CSS, pluginId);
}
