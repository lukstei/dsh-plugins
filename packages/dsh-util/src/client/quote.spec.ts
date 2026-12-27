// @vitest-environment happy-dom
import { writeClipboard } from "@deepseek-ai/dsh-client-ui-primitives";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	diffRowLines,
	displayQuotePath,
	formatQuoteContent,
	numberDiffRows,
	quoteOf,
	quoteToComposer,
} from "./quote.ts";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	writeClipboard: vi.fn().mockResolvedValue(true),
}));

beforeEach(() => {
	vi.clearAllMocks();
});

describe("formatQuoteContent", () => {
	it("includes explicit lines and path in header and chip text", () => {
		const formatted = formatQuoteContent({
			text: "const a = 1;\nconst b = 2;",
			source: { path: "src/utils.ts", lines: "14–20" },
		});

		expect(formatted.chipText).toBe(
			"**src/utils.ts:14–20**\nconst a = 1;\nconst b = 2;",
		);
		expect(formatted.markdownText).toBe(
			"> **src/utils.ts:14–20**\n> const a = 1;\n> const b = 2;\n\n",
		);
	});

	it("omits line label when lines is undefined without inventing lines", () => {
		const formatted = formatQuoteContent({
			text: "preventDefault();",
			source: { path: "src/main.ts" },
		});

		expect(formatted.chipText).toBe("**src/main.ts**\npreventDefault();");
		expect(formatted.markdownText).toBe(
			"> **src/main.ts**\n> preventDefault();\n\n",
		);
	});

	it("trims trailing newline from text to avoid trailing empty quote line", () => {
		const formatted = formatQuoteContent({
			text: '{\n  "key": "value"\n}\n',
			source: { path: "src/config.json" },
		});

		expect(formatted.markdownText).toBe(
			'> **src/config.json**\n> {\n>   "key": "value"\n> }\n\n',
		);
	});
});

describe("quoteToComposer", () => {
	it("inserts formatted quote containing path and lines via insertQuote at start", () => {
		const insertQuote = vi.fn().mockReturnValue(true);
		const insertText = vi.fn();
		const persistDraft = vi.fn();
		const inputActions = {
			insertQuote,
			persistDraft,
			insertText,
			captureInsertion: vi
				.fn()
				.mockReturnValue({ start: 0, end: 0, draftRev: 0 }),
		};

		quoteToComposer(
			{
				text: 'console.log("hello");',
				source: { path: "packages/app/index.ts", lines: "42" },
			},
			inputActions,
		);

		expect(insertText).not.toHaveBeenCalled();
		expect(insertQuote).toHaveBeenCalledWith(
			'**packages/app/index.ts:42**\nconsole.log("hello");',
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("prepends a newline before insertQuote when span.end > 0", () => {
		const insertText = vi.fn().mockReturnValue(true);
		const insertQuote = vi.fn().mockReturnValue(true);
		const persistDraft = vi.fn();
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion: vi
				.fn()
				.mockReturnValue({ start: 2, end: 5, draftRev: 3 }),
			persistDraft,
		};

		quoteToComposer(
			{
				text: 'console.log("hello");',
				source: { path: "packages/app/index.ts", lines: "42" },
			},
			inputActions,
		);

		expect(insertText).toHaveBeenCalledWith("\n", {
			start: 5,
			end: 5,
			draftRev: 3,
		});
		expect(insertText.mock.invocationCallOrder[0]).toBeLessThan(
			insertQuote.mock.invocationCallOrder[0],
		);
		expect(insertQuote).toHaveBeenCalledWith(
			'**packages/app/index.ts:42**\nconsole.log("hello");',
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("falls back to insertText when insertQuote returns false", () => {
		const insertQuote = vi.fn().mockReturnValue(false);
		const insertText = vi.fn().mockReturnValue(true);
		const persistDraft = vi.fn();
		const captureInsertion = vi
			.fn()
			.mockReturnValue({ start: 0, end: 0, draftRev: 0 });
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion,
			persistDraft,
		};

		quoteToComposer(
			{
				text: "return false;",
				source: { path: "packages/app/index.ts", lines: "10" },
			},
			inputActions,
		);

		expect(insertText).toHaveBeenCalledWith(
			"> **packages/app/index.ts:10**\n> return false;\n\n",
			{ start: 0, end: 0, draftRev: 0 },
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("does not duplicate newline on fallback when leading newline was already inserted", () => {
		const insertQuote = vi.fn().mockReturnValue(false);
		const insertText = vi.fn().mockReturnValue(true);
		const persistDraft = vi.fn();
		const captureInsertion = vi
			.fn()
			.mockReturnValueOnce({ start: 4, end: 4, draftRev: 1 })
			.mockReturnValueOnce({ start: 5, end: 5, draftRev: 2 });
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion,
			persistDraft,
		};

		quoteToComposer(
			{
				text: "return false;",
				source: { path: "packages/app/index.ts", lines: "10" },
			},
			inputActions,
		);

		expect(insertText).toHaveBeenNthCalledWith(1, "\n", {
			start: 4,
			end: 4,
			draftRev: 1,
		});
		expect(insertText).toHaveBeenNthCalledWith(
			2,
			"> **packages/app/index.ts:10**\n> return false;\n\n",
			{ start: 5, end: 5, draftRev: 2 },
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("prepends newline to fallback insertText when leading newline failed and span.end > 0", () => {
		const insertQuote = vi.fn().mockReturnValue(false);
		const insertText = vi
			.fn()
			.mockReturnValueOnce(false)
			.mockReturnValueOnce(true);
		const persistDraft = vi.fn();
		const captureInsertion = vi
			.fn()
			.mockReturnValue({ start: 4, end: 4, draftRev: 1 });
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion,
			persistDraft,
		};

		quoteToComposer(
			{
				text: "return false;",
				source: { path: "packages/app/index.ts", lines: "10" },
			},
			inputActions,
		);

		expect(insertText).toHaveBeenNthCalledWith(
			2,
			"\n> **packages/app/index.ts:10**\n> return false;\n\n",
			{ start: 4, end: 4, draftRev: 1 },
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("falls back to writeClipboard without leading newline when insertText returns false", () => {
		const insertQuote = vi.fn().mockReturnValue(false);
		const insertText = vi.fn().mockReturnValue(false);
		const persistDraft = vi.fn();
		const captureInsertion = vi
			.fn()
			.mockReturnValue({ start: 4, end: 4, draftRev: 1 });
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion,
			persistDraft,
		};

		quoteToComposer(
			{
				text: "fallback to clipboard;",
				source: { path: "packages/app/index.ts", lines: "10" },
			},
			inputActions,
		);

		expect(writeClipboard).toHaveBeenCalledWith(
			"> **packages/app/index.ts:10**\n> fallback to clipboard;\n\n",
		);
		expect(persistDraft).not.toHaveBeenCalled();
	});

	it("falls back to plain text when the quote chip throws", () => {
		const insertQuote = vi.fn(() => {
			throw new Error("chip rejected");
		});
		const insertText = vi.fn().mockReturnValue(true);
		const persistDraft = vi.fn();
		const captureInsertion = vi
			.fn()
			.mockReturnValue({ start: 0, end: 0, draftRev: 0 });
		const inputActions = {
			insertQuote,
			insertText,
			captureInsertion,
			persistDraft,
		};

		quoteToComposer(
			{ text: "return true;", source: { path: "packages/app/index.ts" } },
			inputActions,
		);

		expect(insertText).toHaveBeenCalledWith(
			"> **packages/app/index.ts**\n> return true;\n\n",
			{ start: 0, end: 0, draftRev: 0 },
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
	});

	it("copies to the clipboard when both insertion paths throw", () => {
		const captureInsertion = vi.fn(() => {
			throw new Error("composer unmounted");
		});
		const inputActions = {
			insertQuote: vi.fn(),
			insertText: vi.fn(),
			captureInsertion,
			persistDraft: vi.fn(),
		};

		quoteToComposer({ text: "keep me" }, inputActions);

		expect(writeClipboard).toHaveBeenCalledWith("> keep me\n\n");
	});
});

function source(kind: string, rows: readonly string[]): HTMLElement[] {
	document.body.innerHTML = `<div data-quote="${kind}" data-quote-path="a.ts"></div>`;
	return rows.map((text) => {
		const row = document.createElement("span");
		row.className = "line";
		row.textContent = text;
		document.body.firstElementChild?.append(row);
		return row;
	});
}

function pickRange(first: HTMLElement, last = first) {
	const range = document.createRange();
	range.setStart(first, 0);
	range.setEnd(last, last.childNodes.length);
	return range;
}

function pick(first: HTMLElement, last = first) {
	return quoteOf(pickRange(first, last), "x", undefined).source;
}

describe("quoteOf", () => {
	it("quotes a range whose start has no element parent", () => {
		const text = document.createTextNode("x");
		const range = document.createRange();
		range.selectNodeContents(text);
		expect(quoteOf(range, "x", undefined)).toEqual({ text: "x" });
	});

	it("quotes plain text outside a source", () => {
		document.body.innerHTML = "<p>hello</p>";
		const range = document.createRange();
		range.selectNodeContents(document.body);
		expect(quoteOf(range, "hello", "/w")).toEqual({ text: "hello" });
	});

	it("throws when a quote source declares no path", () => {
		document.body.innerHTML =
			'<div data-quote="code"><span class="line">x</span></div>';
		const row = document.querySelector("span") as HTMLElement;
		expect(() => quoteOf(pickRange(row), "x", undefined)).toThrow(
			"quote source without a path",
		);
	});

	it("quotes pathless markdown as plain text", () => {
		document.body.innerHTML =
			'<div data-quote="markdown"><p>Hello parent.</p></div>';
		const text = document.querySelector("p")?.firstChild as Text;
		const range = document.createRange();
		range.selectNodeContents(text);
		expect(quoteOf(range, "Hello parent.", "/w")).toEqual({
			text: "Hello parent.",
		});
	});

	it("numbers code rows and gives rendered markdown no lines", () => {
		const code = source("code", ["a", "b", "c"]);
		expect(pick(code[1], code[2])).toEqual({ path: "a.ts", lines: "2–3" });
		expect(pick(source("markdown", ["a"])[0])).toEqual({ path: "a.ts" });
	});

	it("reports file lines from the hunk headers of a diff", () => {
		const rows = source("diff", [
			"--- a/a.ts",
			"+++ b/a.ts",
			"@@ -8,3 +12,3 @@",
			" keep",
			"-gone",
			"+new",
			" tail",
			"@@ -40,1 +44,0 @@",
			"-dropped",
		]);
		expect(
			[
				pick(rows[5]),
				pick(rows[4]),
				pick(rows[3], rows[6]),
				pick(rows[8]),
				pick(rows[0], rows[2]),
			].map((found) => found?.lines),
		).toEqual(["13", "old 9", "12–14", "old 40", undefined]);
	});

	it("numbers added and deleted files", () => {
		const added = source("diff", ["@@ -0,0 +1,2 @@", "+a", "+b"]);
		expect(pick(added[1], added[2])?.lines).toBe("1–2");
		const deleted = source("diff", ["@@ -1,2 +0,0 @@", "-a", "-b"]);
		expect(pick(deleted[1], deleted[2])?.lines).toBe("old 1–2");
	});

	it("drops the marker column only when every picked row is unchanged", () => {
		const rows = source("diff", [
			"@@ -39,3 +39,3 @@",
			" - Hint mode",
			" - Hotkey",
			"+added",
		]);
		const quoted = (text: string, first: HTMLElement, last = first) =>
			quoteOf(pickRange(first, last), text, undefined);
		expect(quoted(" - Hint mode", rows[1])).toEqual({
			text: "- Hint mode",
			source: { path: "a.ts", lines: "39" },
		});
		expect(quoted(" - Hint mode\n - Hotkey", rows[1], rows[2]).text).toBe(
			"- Hint mode\n- Hotkey",
		);
		expect(quoted(" - Hotkey\n+added", rows[2], rows[3]).text).toBe(
			" - Hotkey\n+added",
		);
	});
});

it("copies to the clipboard when no composer actions are given", () => {
	quoteToComposer({ text: "quoted" });
	expect(writeClipboard).toHaveBeenCalledWith("> quoted\n\n");
});

it("treats a row without text content as an empty diff row", () => {
	const row = { textContent: null } as unknown as Element;
	expect(diffRowLines([row])).toEqual([null]);
});

it("numbers diff rows by file line and leaves headers blank", () => {
	const rows = source("diff", [
		"--- a/a.ts",
		"@@ -35,3 +35,3 @@",
		" keep",
		"-old",
		"+new",
		"\\ No newline at end of file",
		"@@ -99,1 +100,1 @@",
		" far",
	]);
	numberDiffRows(document.body.firstElementChild as Element);
	expect(rows.map((row) => row.getAttribute("data-file-line"))).toEqual([
		null,
		null,
		"35",
		"36",
		"36",
		null,
		null,
		"100",
	]);
});

it("shortens only paths inside the workspace", () => {
	expect(
		["/w/src/a.ts", "/other/a.ts", "src/a.ts"].map((path) =>
			displayQuotePath("/w", path),
		),
	).toEqual(["src/a.ts", "/other/a.ts", "src/a.ts"]);
});

it("shortens a source path against the folder the quote goes to", () => {
	document.body.innerHTML = `<div data-quote="code" data-quote-path="/b/src/a.ts"><span class="line">x</span></div>`;
	const range = pickRange(document.querySelector("span") as HTMLElement);
	expect(
		["/b", "/a", undefined].map((cwd) => quoteOf(range, "x", cwd).source?.path),
	).toEqual(["src/a.ts", "/b/src/a.ts", "/b/src/a.ts"]);
});

it("shortens backslash paths and keeps outside ones as spelled", () => {
	expect(
		["C:\\w\\src\\a.ts", "C:\\other\\a.ts"].map((path) =>
			displayQuotePath("C:\\w", path),
		),
	).toEqual(["src/a.ts", "C:\\other\\a.ts"]);
});
