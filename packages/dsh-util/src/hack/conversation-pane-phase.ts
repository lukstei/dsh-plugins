/**
 * @dsh-hack H-B2-14-conversation-pane-phase
 * @kind capability-gap
 * @env client
 * @layer core
 * @detect integration-test
 * @gap the conversation phase derivation lives in a non-platform client plugin that a third-party client bundle cannot import
 * @breaks if upstream changes when the conversation counts as active, blank or settling, an embedded pane shows the wrong phase
 * @removal-trigger the harness exports its conversation phase in the platform runtime
 */

/** The facts the phase derives from; read from the session and conversation stores. */
export interface ConversationPaneFacts {
	/** Number of active transcript targets. */
	readonly activeTargets: number;
	readonly blank: boolean;
	readonly awaitingFirstTurn: boolean;
	readonly running: boolean;
	readonly promptAttempted: boolean;
	readonly openState: string;
	/** The `blank` flag of the session's list summary, when listed. */
	readonly summaryBlank: boolean | undefined;
}

/** The phase an embedded conversation pane renders in. */
export interface ConversationPanePhase {
	readonly phase: "settling" | "hero" | "active";
	readonly hero: boolean;
}

/** Derives the pane phase; mirrors the upstream conversation shell. */
export function conversationPanePhase(
	facts: ConversationPaneFacts,
): ConversationPanePhase {
	const active =
		facts.activeTargets > 0 ||
		(!facts.blank && !facts.awaitingFirstTurn) ||
		facts.running;
	const blank = !active && !facts.promptAttempted;
	const hero =
		blank && (facts.openState === "open" || facts.summaryBlank === true);
	const settling =
		blank && facts.openState === "loading" && facts.summaryBlank !== true;
	return { phase: settling ? "settling" : hero ? "hero" : "active", hero };
}
