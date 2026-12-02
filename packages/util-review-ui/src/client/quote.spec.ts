import { writeClipboard } from "@deepseek-ai/dsh-client-ui-primitives";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatQuoteContent, quoteToComposer } from "./quote.ts";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	writeClipboard: vi.fn().mockResolvedValue(true),
}));

beforeEach(() => {
	vi.clearAllMocks();
});

describe("formatQuoteContent", () => {
	it("includes explicit lines and path in header and chip text", () => {
		const formatted = formatQuoteContent({
			path: "src/utils.ts",
			lines: "14–20",
			text: "const a = 1;\nconst b = 2;",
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
			path: "src/main.ts",
			text: "preventDefault();",
		});

		expect(formatted.chipText).toBe("**src/main.ts**\npreventDefault();");
		expect(formatted.markdownText).toBe(
			"> **src/main.ts**\n> preventDefault();\n\n",
		);
	});

	it("trims trailing newline from text to avoid trailing empty quote line", () => {
		const formatted = formatQuoteContent({
			path: "src/config.json",
			text: '{\n  "key": "value"\n}\n',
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
				path: "packages/app/index.ts",
				lines: "42",
				text: 'console.log("hello");',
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
				path: "packages/app/index.ts",
				lines: "42",
				text: 'console.log("hello");',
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
				path: "packages/app/index.ts",
				lines: "10",
				text: "return false;",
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
				path: "packages/app/index.ts",
				lines: "10",
				text: "return false;",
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
				path: "packages/app/index.ts",
				lines: "10",
				text: "return false;",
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
				path: "packages/app/index.ts",
				lines: "10",
				text: "fallback to clipboard;",
			},
			inputActions,
		);

		expect(writeClipboard).toHaveBeenCalledWith(
			"> **packages/app/index.ts:10**\n> fallback to clipboard;\n\n",
		);
		expect(persistDraft).not.toHaveBeenCalled();
	});
});
