/**
 * @dsh-hack H-B1-6-chat-dom
 * @kind private-surface
 * @env client
 * @layer core
 * @detect integration-test
 * @gap Chat publishes no target, row or reveal contract, so plugins match its markup and their own cross-bundle markers by literal
 * @breaks if Chat renames a flow kind, a row class or a data attribute, or stops revealing collapsed content on `beforematch`
 * @removal-trigger upstream exposes a transcript target/reveal API instead of markup markers
 *
 * The markup facts these plugins depend on, named once: Chat's flow, composer and
 * conversation markers, the code-row and quote-source markers shared across plugin
 * bundles, and the two DOM steps that reveal a row through Chat's browser-find contract.
 * It deliberately owns no target selection, ranking or quote formatting; those stay with
 * the consuming plugin.
 */

/** Chat's assistant-step container: one agent response, final or streaming. */
export const ASSISTANT_STEP_SELECTOR = '[data-chat-flow-kind="assistant-step"]';

/** The flow key Chat puts on a message row; target identity uses it so relabels do not collide. */
export const CHAT_FLOW_KEY_ATTRIBUTE = "data-chat-flow-key";

/** The stable Chat Node key a message row carries; links map it to their message seq. */
export const CHAT_NODE_KEY_ATTRIBUTE = "data-chat-node-key";

/** A reasoning row nested in a step; its text is not quotable prose. */
export const REASONING_SELECTOR = "[data-variant]";

/** Chrome inside a code block (its banner and controls), not part of the prose. */
export const CONTROL_SELECTOR = "[data-code-block-banner]";

/** The composer card; one per conversation, and a session window nests one inside another. */
export const COMPOSER_CARD_SELECTOR = "[data-composer-card]";

/** The composer input Chat focuses after a draft change. */
export const COMPOSER_INPUT_SELECTOR = "[data-composer-input]";

/** The conversation container; a session window nests one inside another. */
export const CONVERSATION_SELECTOR = "[data-conversation-content]";

/** The transcript scrollport; Chat stops its tail-follow on a `beforematch` here. */
export const CONVERSATION_SCROLL_ATTRIBUTE = "data-conversation-scroll";

/** The session id a mounted transcript belongs to; a tool panel can mount another session. */
export const CONVERSATION_SESSION_ATTRIBUTE = "data-conversation-session";

/** One turn row inside a transcript. */
export const CHAT_TURN_ATTRIBUTE = "data-chat-turn";

/** One code-block line row. */
export const CODE_LINE_SELECTOR = ".line";

/** The code-block wrapper whose gutter width Chat sizes. */
export const CODE_BLOCK_SELECTOR = ".md-code-block";

/** The CSS variable Chat reads to size a code block's line-number gutter. */
export const CODE_GUTTER_WIDTH_VARIABLE = "--dsl-code-block-line-number-width";

/** A quotable view's kind marker, shared across separately bundled plugins. */
export const QUOTE_SOURCE_ATTRIBUTE = "data-quote";

/** A quotable view's absolute source path, shared across separately bundled plugins. */
export const QUOTE_PATH_ATTRIBUTE = "data-quote-path";

/** The file line a numbered diff row stands for; the gutter reads it. */
export const FILE_LINE_ATTRIBUTE = "data-file-line";

/** The attribute Chat uses for collapsed, browser-find-revealable content. */
export const COLLAPSED_ATTRIBUTE = "hidden";

/** The event Chat listens for to reveal collapsed ancestors and to stop its tail-follow. */
export const REVEAL_EVENT = "beforematch";

/** A node Chat's own selection handling leaves alone. */
export const TEXT_INTERACTION_EXCLUDE_ATTRIBUTE =
	"data-text-interaction-exclude";

/** A node Chat detects selection gestures on; our hint mode must not double-handle it. */
export const TEXT_INTERACTION_SOURCE_ATTRIBUTE = "data-text-interaction-source";

/**
 * Opens collapsed ancestors the way browser find does, so a revealed row becomes visible.
 *
 * Chat marks collapsed groups `hidden="until-found"` and listens for `beforematch` (its
 * own browser-find integration); the same event also registers as a reading intent,
 * which stops the viewport's tail-follow before the caller scrolls.
 * @param element - the row to reveal.
 * @returns whether nothing hides the element now; `false` means "call again".
 */
export function revealHiddenAncestors(element: Element): boolean {
	let visible = true;
	for (
		let current: Element | null = element;
		current !== null;
		current = current.parentElement
	) {
		if (!current.hasAttribute(COLLAPSED_ATTRIBUTE)) continue;
		visible = false;
		// smell: relies on Chat's browser-find listener; replace with a reveal API once one exists
		current.dispatchEvent(new Event(REVEAL_EVENT, { bubbles: true }));
	}
	return visible;
}

/**
 * Scrolls the nearest transcript scrollport so `anchor` sits centered, without moving
 * outer containers (`scrollIntoView` would also move a host page or board around the pane).
 *
 * A row that is mounted but off-screen has no hidden ancestor, so the scrollport is told
 * about the reader taking over before anything moves; otherwise Chat keeps following the
 * tail and the next streaming commit pulls the view back.
 * @param anchor - the row, or a text range inside it to center instead.
 */
export function scrollIntoTranscript(anchor: Element | Range): void {
	const scroller = transcriptScrollport(anchor);
	if (scroller !== undefined) announceReading(scroller, anchor);
	let current = parentOf(anchor);
	while (current !== null) {
		const outer = current.hasAttribute(CONVERSATION_SCROLL_ATTRIBUTE);
		if (
			outer ||
			(current.scrollHeight > current.clientHeight &&
				/auto|scroll/.test(getComputedStyle(current).overflowY))
		) {
			// edge case: an inner scrollport moved the row, so the outer one needs the new rect.
			const box = anchor.getBoundingClientRect();
			current.scrollTop +=
				box.top -
				current.getBoundingClientRect().top -
				Math.max(0, (current.clientHeight - box.height) / 2);
		}
		if (outer) return;
		current = current.parentElement;
	}
}

/** The element whose children to walk when both rows and text ranges are accepted. */
function parentOf(anchor: Element | Range): Element | null {
	return (anchor instanceof Range ? anchor.startContainer : anchor)
		.parentElement;
}

/** The transcript scrollport around `anchor`, or undefined on markup that has none. */
function transcriptScrollport(anchor: Element | Range): Element | undefined {
	for (
		let current = parentOf(anchor);
		current !== null;
		current = current.parentElement
	) {
		if (current.hasAttribute(CONVERSATION_SCROLL_ATTRIBUTE)) return current;
	}
	return undefined;
}

/** Chat stops its tail-follow on a reading intent; give it one when the row is out of view. */
function announceReading(scroller: Element, anchor: Element | Range): void {
	const box = anchor.getBoundingClientRect();
	const port = scroller.getBoundingClientRect();
	const above = box.top < port.top;
	const below = box.top + box.height > port.top + port.height;
	if (!above && !below) return;
	scroller.dispatchEvent(new Event(REVEAL_EVENT));
}
