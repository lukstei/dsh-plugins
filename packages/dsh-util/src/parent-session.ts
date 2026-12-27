/**
 * Reads the handoff parent of a session from its first user message: the
 * `handoff` message source, or the legacy instruction line in older logs. It
 * owns only that fold; walking the parent chain and access policy stay with the
 * caller.
 */
import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import type {} from "@deepseek-ai/dsh-llm/types";
import type { SessionEvent } from "@deepseek-ai/dsh-session";

/** The first line of legacy handoff follow-ups, before sessions carried the parent in their source. */
const LEGACY_INSTRUCTION_LINE =
	/^The handoff brief for session (\S+) is at (.+)\.$/;

/** Producer-owned source of the follow-up that starts a handed-off session. */
export interface HandoffMessageSource {
	readonly kind: "handoff";
	readonly form: "notice";
	readonly summary: string;
	readonly parentSessionId: string;
}

declare module "@deepseek-ai/dsh-llm/types" {
	interface MessageSourceMap {
		handoff: HandoffMessageSource;
	}
}

/** The folded parent state of a session log. */
export interface ParentState {
	/** The first user message has been seen, so the parent is final. */
	readonly settled: boolean;
	readonly parent: string | null;
}

/** The initial state before any user message was folded. */
export const NO_PARENT: ParentState = { settled: false, parent: null };

/**
 * Fold one session event into the handoff parent state.
 * @param state - parent state from the preceding events.
 * @param event - the next session event.
 * @returns the settled parent once the first user message is seen.
 */
export function foldParent(
	state: ParentState,
	event: SessionEvent,
): ParentState {
	if (state.settled || event.type !== "user/message") return state;
	const source = event.data.source;
	if (source.kind === "handoff") {
		const parent = source.parentSessionId;
		return {
			settled: true,
			parent: typeof parent === "string" && parent !== "" ? parent : null,
		};
	}
	if (source.kind !== "user") return state;
	const text = blockText(event.data.content);
	if (text === "") return state;
	const match = LEGACY_INSTRUCTION_LINE.exec(text.split("\n", 1)[0]);
	return { settled: true, parent: match === null ? null : match[1] };
}

/** Whether the first line of a user message is a legacy handoff instruction. */
export function isLegacyHandoffInstruction(text: string): boolean {
	return LEGACY_INSTRUCTION_LINE.test(text.split("\n", 1)[0]);
}

/**
 * Id of the session whose brief this session was started from.
 * @param snapshot - session log whose first user message names the parent.
 * @returns the parent id, or `undefined` for a root or non-handoff session.
 */
export function parentSessionId(snapshot: {
	readonly events: readonly SessionEvent[];
}): string | undefined {
	const { parent } = snapshot.events.reduce(foldParent, NO_PARENT);
	return parent === null ? undefined : parent;
}

function blockText(blocks: readonly ContentBlock[]): string {
	const parts: string[] = [];
	for (const block of blocks) {
		if (block.type === "text") parts.push(block.text);
	}
	return parts.join("\n");
}
