// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuoteSource } from "./QuoteSource.tsx";
import type { QuoteActions } from "./quote.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function quoteActions(): QuoteActions {
	return {
		insertQuote: vi.fn().mockReturnValue(true),
		insertText: vi.fn().mockReturnValue(true),
		captureInsertion: vi
			.fn()
			.mockReturnValue({ start: 0, end: 0, draftRev: 0 }),
		persistDraft: vi.fn(),
	};
}

function pick(row: Element, end: number): void {
	assert(row.firstChild);
	const range = document.createRange();
	range.setStart(row.firstChild, 0);
	range.setEnd(row.firstChild, end);
	const selection = window.getSelection();
	assert(selection);
	selection.removeAllRanges();
	selection.addRange(range);
}

describe("QuoteSource", () => {
	let host: HTMLDivElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
	});

	afterEach(() => {
		host.remove();
		document.body.innerHTML = "";
		window.getSelection()?.removeAllRanges();
		vi.restoreAllMocks();
	});

	it("marks the area and quotes the selected rows into the composer", async () => {
		const inputActions = quoteActions();
		const root = createRoot(host);
		await act(async () => {
			root.render(
				<QuoteSource
					kind="code"
					path="/w/src/a.ts"
					cwd="/w"
					inputActions={inputActions}
					className="pane"
				>
					<span className="line">const a = 1;</span>
				</QuoteSource>,
			);
		});

		const area = host.querySelector<HTMLElement>("[data-quote]");
		assert(area);
		expect(area.dataset.quote).toBe("code");
		expect(area.dataset.quotePath).toBe("/w/src/a.ts");
		const row = area.querySelector(".line");
		assert(row);
		pick(row, 5);

		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});
		const button = document.body.querySelector<HTMLButtonElement>(
			"[data-quote-button]",
		);
		assert(button);
		await act(async () => {
			button.click();
		});

		expect(inputActions.insertQuote).toHaveBeenCalledWith(
			"**src/a.ts:1**\nconst",
		);
		expect(inputActions.persistDraft).toHaveBeenCalledTimes(1);
		expect(document.body.querySelector("[data-quote-button]")).toBeNull();
		root.unmount();
	});

	it("numbers diff rows on mount", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(
				<QuoteSource kind="diff" path="/w/src/a.ts" cwd="/w" className="pane">
					<span className="line">@@ -1,1 +1,1 @@</span>
					<span className="line">-old</span>
					<span className="line">+new</span>
				</QuoteSource>,
			);
		});

		const rows = [...host.querySelectorAll(".line")];
		expect(rows.map((row) => row.getAttribute("data-file-line"))).toEqual([
			null,
			"1",
			"1",
		]);
		root.unmount();
	});

	it("does not number rows of a non-diff source and offers no quote without actions", async () => {
		const root = createRoot(host);
		await act(async () => {
			root.render(
				<QuoteSource
					kind="markdown"
					path="/w/src/a.ts"
					cwd="/w"
					className="pane"
				>
					<span className="line"># Title</span>
				</QuoteSource>,
			);
		});

		expect(host.querySelector(".line")?.hasAttribute("data-file-line")).toBe(
			false,
		);
		const row = host.querySelector(".line");
		assert(row);
		pick(row, 1);
		await act(async () => {
			document.dispatchEvent(new Event("selectionchange"));
		});
		expect(document.body.querySelector("[data-quote-button]")).toBeNull();
		root.unmount();
	});
});
