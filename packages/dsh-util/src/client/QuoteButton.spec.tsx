// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuoteButton } from "./QuoteButton.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("QuoteButton", () => {
	let host: HTMLDivElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
	});

	afterEach(() => {
		host.remove();
		document.body.innerHTML = "";
	});

	it("portals a fixed-position button and calls back on click", async () => {
		const onQuote = vi.fn();
		const root = createRoot(host);
		await act(async () => {
			root.render(<QuoteButton top={40} left={80} onQuote={onQuote} />);
		});

		const button = document.body.querySelector<HTMLButtonElement>(
			"[data-quote-button]",
		);
		assert(button);
		expect(button.parentElement).toBe(document.body);
		expect(button.textContent).toBe("Quote text");
		expect(button.style.position).toBe("fixed");
		expect(button.style.top).toBe("40px");
		expect(button.style.left).toBe("80px");

		await act(async () => {
			button.click();
		});
		expect(onQuote).toHaveBeenCalledTimes(1);
		root.unmount();
	});

	it("cancels pointerdown so the text selection survives the click", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(<QuoteButton top={0} left={0} onQuote={vi.fn()} />);
		});

		const button = document.body.querySelector<HTMLButtonElement>(
			"[data-quote-button]",
		);
		assert(button);
		const pointerDown = new Event("pointerdown", {
			bubbles: true,
			cancelable: true,
		});
		await act(async () => {
			button.dispatchEvent(pointerDown);
		});
		expect(pointerDown.defaultPrevented).toBe(true);
		root.unmount();
	});
});
