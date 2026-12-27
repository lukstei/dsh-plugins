// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ASSISTANT_STEP_SELECTOR,
	CHAT_FLOW_KEY_ATTRIBUTE,
	CHAT_NODE_KEY_ATTRIBUTE,
	CHAT_TURN_ATTRIBUTE,
	CODE_BLOCK_SELECTOR,
	CODE_GUTTER_WIDTH_VARIABLE,
	CODE_LINE_SELECTOR,
	COLLAPSED_ATTRIBUTE,
	COMPOSER_CARD_SELECTOR,
	COMPOSER_INPUT_SELECTOR,
	CONTROL_SELECTOR,
	CONVERSATION_SCROLL_ATTRIBUTE,
	CONVERSATION_SELECTOR,
	CONVERSATION_SESSION_ATTRIBUTE,
	FILE_LINE_ATTRIBUTE,
	QUOTE_PATH_ATTRIBUTE,
	QUOTE_SOURCE_ATTRIBUTE,
	REASONING_SELECTOR,
	REVEAL_EVENT,
	revealHiddenAncestors,
	scrollIntoTranscript,
	TEXT_INTERACTION_EXCLUDE_ATTRIBUTE,
	TEXT_INTERACTION_SOURCE_ATTRIBUTE,
} from "./chat-dom.ts";

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = "";
});

/**
 * The observed Chat markup the plugins depend on, written as literals so a changed
 * constant fails here instead of passing against its own copy.
 */
function observedChatMarkup(): void {
	document.body.innerHTML = `
		<div data-conversation-content data-conversation-session="session-demo">
			<div data-conversation-scroll>
				<div data-chat-flow-kind="assistant-step" data-chat-flow-key="flow-1" data-chat-node-key="node-1">
					<div data-variant="think"><p>reasoning</p></div>
					<div class="md-code-block" style="--dsl-code-block-line-number-width: 3ch">
						<div data-code-block-banner><button>copy</button></div>
						<pre><code><span class="line">a</span></code></pre>
					</div>
				</div>
				<div data-chat-turn="1"></div>
				<div data-text-interaction-source="assistant">
					<p>selectable</p>
					<span data-text-interaction-exclude="">chrome</span>
				</div>
				<div data-quote="diff" data-quote-path="/repo/a.ts">
					<span data-file-line="4"></span>
				</div>
			</div>
			<div data-composer-card>
				<div data-composer-input></div>
			</div>
		</div>`;
}

describe("private Chat DOM contract", () => {
	it("matches the observed Chat markup", () => {
		observedChatMarkup();
		for (const selector of [
			ASSISTANT_STEP_SELECTOR,
			REASONING_SELECTOR,
			CONTROL_SELECTOR,
			COMPOSER_CARD_SELECTOR,
			COMPOSER_INPUT_SELECTOR,
			CONVERSATION_SELECTOR,
			CODE_LINE_SELECTOR,
			CODE_BLOCK_SELECTOR,
		]) {
			expect(document.querySelector(selector), selector).not.toBeNull();
		}
		const conversation = document.querySelector(CONVERSATION_SELECTOR);
		expect(conversation?.getAttribute(CONVERSATION_SESSION_ATTRIBUTE)).toBe(
			"session-demo",
		);
		expect(document.querySelector(`[${CHAT_TURN_ATTRIBUTE}]`)).not.toBeNull();
		expect(
			document.querySelector(`[${CHAT_FLOW_KEY_ATTRIBUTE}]`),
		).not.toBeNull();
		expect(
			document
				.querySelector(`[${CHAT_FLOW_KEY_ATTRIBUTE}]`)
				?.getAttribute(CHAT_NODE_KEY_ATTRIBUTE),
		).toBe("node-1");
		expect(
			document.querySelector(`[${CONVERSATION_SCROLL_ATTRIBUTE}]`),
		).not.toBeNull();
		expect(
			document.querySelector(`[${TEXT_INTERACTION_SOURCE_ATTRIBUTE}]`),
		).not.toBeNull();
		expect(
			document.querySelector(`[${TEXT_INTERACTION_EXCLUDE_ATTRIBUTE}]`),
		).not.toBeNull();
		expect(document.querySelector(`[${FILE_LINE_ATTRIBUTE}]`)).not.toBeNull();
		const gutter = document.querySelector<HTMLElement>(CODE_BLOCK_SELECTOR);
		expect(gutter?.style.getPropertyValue(CODE_GUTTER_WIDTH_VARIABLE)).toBe(
			"3ch",
		);
		const quote = document.querySelector(`[${QUOTE_SOURCE_ATTRIBUTE}]`);
		expect(quote?.getAttribute(QUOTE_SOURCE_ATTRIBUTE)).toBe("diff");
		expect(quote?.getAttribute(QUOTE_PATH_ATTRIBUTE)).toBe("/repo/a.ts");
	});

	it("names the reveal event and the collapsed attribute Chat listens for", () => {
		expect(REVEAL_EVENT).toBe("beforematch");
		expect(COLLAPSED_ATTRIBUTE).toBe("hidden");
	});
});

describe("revealHiddenAncestors", () => {
	it("dispatches browser find's reveal on every hidden ancestor", () => {
		document.body.innerHTML =
			'<div id="outer" hidden="until-found"><div id="inner" hidden="until-found"><p id="row"></p></div></div>';
		const row = document.getElementById("row") as Element;
		const outer = document.getElementById("outer") as Element;
		const inner = document.getElementById("inner") as Element;
		const seen: string[] = [];
		for (const element of [outer, inner]) {
			element.addEventListener(REVEAL_EVENT, () => seen.push(element.id));
		}

		expect(revealHiddenAncestors(row)).toBe(false);
		// The event bubbles, so a nested hidden ancestor can hear it twice; both still get it.
		expect(seen[0]).toBe("inner");
		expect(new Set(seen)).toEqual(new Set(["inner", "outer"]));
	});

	it("reports a visible row without dispatching", () => {
		document.body.innerHTML = '<div><p id="row"></p></div>';
		const row = document.getElementById("row") as Element;
		const listener = vi.fn();
		row.addEventListener(REVEAL_EVENT, listener);
		row.parentElement?.addEventListener(REVEAL_EVENT, listener);

		expect(revealHiddenAncestors(row)).toBe(true);
		expect(listener).not.toHaveBeenCalled();
	});
});

describe("scrollIntoTranscript", () => {
	it("centers the row in the transcript scrollport and stops there", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroll style="overflow-y: auto">
				<div id="inner"><p id="row"></p></div>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const inner = document.getElementById("inner") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		Object.defineProperty(outer, "clientHeight", { value: 200 });
		outer.scrollTop = 100;
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		row.getBoundingClientRect = () => ({ top: 500, height: 40 }) as DOMRect;
		const innerRect = vi.fn(() => ({ top: 0, height: 0 }) as DOMRect);
		inner.getBoundingClientRect = innerRect;

		scrollIntoTranscript(row);

		// 100 + (500 - 0) - (200 - 40) / 2
		expect(outer.scrollTop).toBe(520);
		// The outer scrollport ends the walk.
		expect(innerRect).not.toHaveBeenCalled();
	});

	it("leaves a transcript with no scrollport alone", () => {
		document.body.innerHTML = '<div><p id="row"></p></div>';
		const row = document.getElementById("row") as HTMLElement;
		row.getBoundingClientRect = () => ({ top: 10, height: 10 }) as DOMRect;

		expect(() => scrollIntoTranscript(row)).not.toThrow();
	});

	it("announces the reader's takeover when the row is mounted but off-screen", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroll>
				<p id="row"></p>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		row.getBoundingClientRect = () => ({ top: 500, height: 40 }) as DOMRect;
		const intent = vi.fn();
		outer.addEventListener(REVEAL_EVENT, intent);

		scrollIntoTranscript(row);

		expect(intent).toHaveBeenCalledOnce();
	});

	it("keeps the tail-follow alone when the row is already inside the scrollport", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroll>
				<p id="row"></p>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		row.getBoundingClientRect = () => ({ top: 80, height: 40 }) as DOMRect;
		const intent = vi.fn();
		outer.addEventListener(REVEAL_EVENT, intent);

		scrollIntoTranscript(row);

		expect(intent).not.toHaveBeenCalled();
	});

	it("re-reads the anchor after an inner scrollport moved it", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroll>
				<div id="inner" style="overflow-y: auto"><p id="row"></p></div>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const inner = document.getElementById("inner") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		Object.defineProperty(outer, "clientHeight", { value: 200 });
		Object.defineProperty(inner, "clientHeight", { value: 200 });
		Object.defineProperty(inner, "scrollHeight", { value: 400 });
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		inner.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		// The row moves up with the inner scrollport, so a stale rect double-counts it.
		row.getBoundingClientRect = () =>
			({ top: 500 - inner.scrollTop, height: 40 }) as DOMRect;

		scrollIntoTranscript(row);

		// Inner: 500 - 0 - 80 = 420. Outer uses the post-inner rect: 80 - 0 - 80 = 0.
		expect(inner.scrollTop).toBe(420);
		expect(outer.scrollTop).toBe(0);
	});

	it("does not scroll when the scrollport attribute is renamed", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroller>
				<p id="row"></p>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		row.getBoundingClientRect = () => ({ top: 500, height: 40 }) as DOMRect;

		scrollIntoTranscript(row);

		expect(outer.scrollTop).toBe(0);
	});

	it("accepts a text range anchored inside the row", () => {
		document.body.innerHTML = `
			<div id="outer" data-conversation-scroll>
				<p id="row">quoted text</p>
			</div>`;
		const outer = document.getElementById("outer") as HTMLElement;
		const row = document.getElementById("row") as HTMLElement;
		Object.defineProperty(outer, "clientHeight", { value: 200 });
		outer.getBoundingClientRect = () => ({ top: 0, height: 200 }) as DOMRect;
		row.getBoundingClientRect = () => ({ top: 500, height: 40 }) as DOMRect;
		const range = document.createRange();
		range.selectNodeContents(row);
		range.getBoundingClientRect = () => ({ top: 500, height: 40 }) as DOMRect;

		scrollIntoTranscript(range);

		expect(outer.scrollTop).toBe(420);
	});
});
