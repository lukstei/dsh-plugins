// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSelectedLineSpan, useSelectionQuote } from "./useSelectionQuote.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("getSelectedLineSpan", () => {
	let container: HTMLDivElement;
	let line1: HTMLSpanElement;
	let line2: HTMLSpanElement;
	let line3: HTMLSpanElement;

	beforeEach(() => {
		container = document.createElement("div");
		line1 = document.createElement("span");
		line1.className = "line";
		line1.textContent = "first line";

		line2 = document.createElement("span");
		line2.className = "line";
		line2.textContent = "second line";

		line3 = document.createElement("span");
		line3.className = "line";
		line3.textContent = "third line";

		container.append(line1, line2, line3);
		document.body.append(container);
	});

	afterEach(() => {
		container.remove();
	});

	it("returns 1-based single line span for selection within one line", () => {
		assert(line2.firstChild);
		const range = document.createRange();
		range.setStart(line2.firstChild, 2);
		range.setEnd(line2.firstChild, 6);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 2, max: 2 });
	});

	it("returns multi-line span for selection across several lines", () => {
		assert(line1.firstChild);
		assert(line3.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, 3);
		range.setEnd(line3.firstChild, 4);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 1, max: 3 });
	});

	it("excludes a boundary line when selection ends at offset 0 of that line", () => {
		assert(line1.firstChild);
		assert(line3.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, 0);
		range.setEnd(line3.firstChild, 0);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 1, max: 2 });
	});

	it("excludes an empty boundary line when selection ends at offset 0 of that line", () => {
		line3.textContent = "";
		assert(line1.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, 0);
		range.setEnd(line3, 0);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 1, max: 2 });
	});

	it("excludes a boundary line when selection starts at text length of that line", () => {
		assert(line1.firstChild);
		assert(line3.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, (line1.textContent ?? "").length);
		range.setEnd(line3.firstChild, 4);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 2, max: 3 });
	});

	it("includes empty lines intersected by range", () => {
		line2.textContent = "";
		assert(line1.firstChild);
		assert(line3.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, 0);
		range.setEnd(line3.firstChild, 4);

		const span = getSelectedLineSpan(container, range);
		expect(span).toEqual({ min: 1, max: 3 });
	});

	it("returns null if container has no .line elements", () => {
		const emptyContainer = document.createElement("div");
		assert(line1.firstChild);
		const range = document.createRange();
		range.setStart(line1.firstChild, 0);
		range.setEnd(line1.firstChild, 2);

		const span = getSelectedLineSpan(emptyContainer, range);
		expect(span).toBeNull();
	});
});

describe("useSelectionQuote", () => {
	let host: HTMLDivElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
	});

	afterEach(() => {
		host.remove();
		window.getSelection()?.removeAllRanges();
		vi.restoreAllMocks();
	});

	function HookTestComponent({
		enabled,
		isEligible,
	}: {
		enabled: boolean;
		isEligible?: (range: Range) => boolean;
	}) {
		const containerRef = useRef<HTMLDivElement>(null);
		const { floatingQuote, clearFloatingQuote } = useSelectionQuote({
			containerRef,
			enabled,
			isEligible,
		});

		return (
			<div ref={containerRef} data-testid="container">
				<span className="line">some sample text</span>
				<span className="line"> </span>
				<div data-testid="quote-state">
					{floatingQuote ? JSON.stringify(floatingQuote) : "null"}
				</div>
				<button
					type="button"
					data-testid="clear-btn"
					onClick={clearFloatingQuote}
				>
					Clear
				</button>
			</div>
		);
	}

	function HookWithoutContainer() {
		const containerRef = useRef<HTMLDivElement>(null);
		const { floatingQuote } = useSelectionQuote({
			containerRef,
			enabled: true,
		});
		return (
			<div data-testid="quote-state">
				{floatingQuote ? JSON.stringify(floatingQuote) : "null"}
			</div>
		);
	}

	it("positions a valid selection quote in viewport coordinates", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const container = host.querySelector<HTMLElement>(
			'[data-testid="container"]',
		);
		assert(container);
		container.scrollTop = 240;
		container.scrollLeft = 80;
		const line = container.querySelector(".line");
		assert(line?.firstChild);

		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 11);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		assert(stateEl.textContent !== "null");
		const parsed = JSON.parse(stateEl.textContent ?? "{}");
		expect(parsed.text).toBe("some sample");
		expect(parsed.top).toBe(0);
		expect(parsed.left).toBe(8);
	});

	it("clears floating quote on selection collapse or clear", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const line = host.querySelector(".line");
		assert(line?.firstChild);

		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 4);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl?.textContent?.includes("some"));

		// Collapse selection
		sel.removeAllRanges();
		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		assert(stateEl);
		expect(stateEl.textContent).toBe("null");
	});

	it("clears floating quote when enabled becomes false", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const line = host.querySelector(".line");
		assert(line?.firstChild);

		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 4);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl?.textContent?.includes("some"));

		// Toggle enabled to false
		await act(async () => {
			root.render(<HookTestComponent enabled={false} />);
		});

		assert(stateEl);
		expect(stateEl.textContent).toBe("null");
	});

	it("follows scroll and resize, and hides once the selection leaves the viewport", async () => {
		const rect = {
			top: 100,
			left: 40,
			width: 60,
			height: 12,
			bottom: 112,
			right: 100,
			x: 40,
			y: 100,
			toJSON: () => ({}),
		};
		vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(
			rect as DOMRect,
		);

		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const line = host.querySelector(".line");
		assert(line?.firstChild);
		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 4);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});
		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		assert.equal(JSON.parse(stateEl.textContent ?? "{}").top, 62);

		rect.top = 200;
		rect.bottom = 212;
		await act(async () => {
			window.dispatchEvent(new Event("scroll"));
		});
		assert.equal(JSON.parse(stateEl.textContent ?? "{}").top, 162);

		rect.top = -80;
		rect.bottom = -68;
		await act(async () => {
			window.dispatchEvent(new Event("resize"));
		});
		assert.equal(stateEl.textContent, "null");
	});

	it("ignores a selection while the container is not mounted", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookWithoutContainer />);
		});

		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.selectNodeContents(host);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		expect(stateEl.textContent).toBe("null");
	});

	it("ignores a selection the caller's filter rejects", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(
				<HookTestComponent enabled={true} isEligible={() => false} />,
			);
		});

		const line = host.querySelector(".line");
		assert(line?.firstChild);
		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 4);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		expect(stateEl.textContent).toBe("null");
	});

	it("ignores a whitespace-only selection", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const lines = host.querySelectorAll(".line");
		const blank = lines[1];
		assert(blank?.firstChild);
		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.selectNodeContents(blank);
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		expect(stateEl.textContent).toBe("null");
	});

	it("clears the popup and the DOM selection through the returned clearer", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<HookTestComponent enabled={true} />);
		});

		const line = host.querySelector(".line");
		assert(line?.firstChild);
		const sel = window.getSelection();
		assert(sel);
		const range = document.createRange();
		range.setStart(line.firstChild, 0);
		range.setEnd(line.firstChild, 4);
		sel.removeAllRanges();
		sel.addRange(range);
		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});

		const stateEl = host.querySelector('[data-testid="quote-state"]');
		assert(stateEl);
		assert(stateEl.textContent?.includes("some"));

		const clear = host.querySelector<HTMLButtonElement>(
			'[data-testid="clear-btn"]',
		);
		assert(clear);
		await act(async () => {
			clear.click();
		});

		expect(stateEl.textContent).toBe("null");
		expect(sel.rangeCount).toBe(0);
	});
});
