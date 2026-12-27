// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
	BLOCKS,
	findQuoteRange,
	isChrome,
	phraseRanges,
	quoteWords,
} from "./quote-match.ts";

afterEach(() => {
	document.body.innerHTML = "";
});

/** One rendered agent answer; the turn attributes live on the row, as in Chat. */
function answer(html: string): HTMLElement {
	const row = document.createElement("div");
	row.setAttribute("data-chat-turn", "4");
	row.setAttribute("data-chat-flow-kind", "assistant-step");
	row.innerHTML = html;
	return row;
}

const rangesOf = (html: string, quote: string): readonly string[] => {
	const range = findQuoteRange(answer(html), quote);
	return range === null ? [] : [range.toString()];
};

describe("quoteWords", () => {
	it("folds the quote to its words and removes the answer's Markdown", () => {
		expect({
			plain: quoteWords("Run the migration"),
			emphasis: quoteWords("**Run** the `migration` now"),
			link: quoteWords("See [the layout doc](docs/layout.md) now"),
			image: quoteWords("![diagram](x.png) next step"),
			numbering: quoteWords("1. Run the migration"),
			bullets: quoteWords("- Run the migration"),
		}).toEqual({
			plain: [["run", "the", "migration"]],
			emphasis: [["run", "the", "migration", "now"]],
			link: [["see", "the", "layout", "doc", "now"]],
			image: [["next", "step"]],
			numbering: [["run", "the", "migration"]],
			bullets: [["run", "the", "migration"]],
		});
	});

	it("splits a trimmed quote at its ellipsis and tries the longest part first", () => {
		expect(
			quoteWords("Run it … and then verify the whole build carefully"),
		).toEqual([
			["and", "then", "verify", "the", "whole", "build", "carefully"],
			["run", "it"],
		]);
	});

	it("drops a quote without words", () => {
		expect(quoteWords("— … …")).toEqual([]);
	});
});

describe("phraseRanges", () => {
	it("returns no ranges for an empty phrase", () => {
		expect(phraseRanges(answer("<p>Run the migration</p>"), [])).toEqual([]);
	});

	it("spans inline markup and keeps blocks apart", () => {
		const row = answer("<p>Run the <strong>migration</strong></p><p>now</p>");
		expect(
			phraseRanges(row, ["run", "the", "migration"]).map((range) =>
				range.toString(),
			),
		).toEqual(["Run the migration"]);
		expect(
			phraseRanges(row, ["migration", "now"]).map((range) => range.toString()),
		).toEqual(["migrationnow"]);
	});
});

describe("isChrome", () => {
	it("detects hidden, control and standalone-button chrome", () => {
		document.body.innerHTML =
			'<div hidden><p id="hidden"></p></div><button id="button">x</button><p><button id="inline">y</button></p>';
		const parentOf = (id: string) => document.getElementById(id) as Element;
		expect(isChrome(parentOf("hidden"))).toBe(true);
		expect(isChrome(parentOf("button"))).toBe(true);
		expect(isChrome(parentOf("inline"))).toBe(false);
	});

	it("names the shared block boundary selector", () => {
		expect(BLOCKS).toContain("blockquote");
	});
});

describe("findQuoteRange", () => {
	it("matches through inline markup", () => {
		expect(
			rangesOf(
				"<p>Run the <strong>migration</strong> and <code>verify</code> now.</p>",
				"run the migration and verify now",
			),
		).toEqual(["Run the migration and verify now"]);
	});

	it("matches a passage that continues in the next block", () => {
		expect(
			rangesOf(
				"<p>Run the migration</p><p>and verify the build.</p>",
				"migration and verify the build",
			),
		).toEqual(["migrationand verify the build"]);
	});

	it("ignores case and diacritics", () => {
		expect(rangesOf("<p>Über Café</p>", "uber cafe")).toEqual(["Über Café"]);
	});

	it("treats an underscore as a word break instead of joining its words", () => {
		// An underscored identifier renders literally, so deleting the underscore in the
		// quote would turn two answer words into one word that occurs nowhere.
		expect(quoteWords("Set `next_steps` in the card")).toEqual([
			["set", "next", "steps", "in", "the", "card"],
		]);
		expect(
			rangesOf(
				"<p>Set next_steps in the card.</p>",
				"Set next_steps in the card",
			),
		).toEqual(["Set next_steps in the card"]);
		expect(
			rangesOf(
				"<p>Run the snake_case helper now.</p>",
				"run the snake_case helper",
			),
		).toEqual(["Run the snake_case helper"]);
		expect(
			rangesOf(
				"<p>Open https://example.com/my_page now.</p>",
				"open https://example.com/my_page",
			),
		).toEqual(["Open https://example.com/my_page"]);
	});

	it("falls back to the shorter fragment of a quote trimmed with an ellipsis", () => {
		expect(
			rangesOf(
				"<p>Run the migration and verify the build.</p>",
				"open the layout doc … verify the build",
			),
		).toEqual(["verify the build"]);
	});

	it("matches a quoted list item although the rendered list has no marker", () => {
		expect(
			rangesOf("<ol><li>Run the migration</li></ol>", "1. Run the migration"),
		).toEqual(["Run the migration"]);
	});

	it("keeps a file mention inside its sentence but skips a standalone control", () => {
		expect(
			rangesOf(
				"<p>Open <code><button>package.json</button></code> now</p>",
				"package.json",
			),
		).toEqual(["package.json"]);
		expect(rangesOf("<button>package.json</button>", "package.json")).toEqual(
			[],
		);
	});

	it("skips reasoning, code-block chrome and hidden text", () => {
		expect(
			rangesOf(
				'<div data-variant="think"><p>Run the migration</p></div>',
				"run the migration",
			),
		).toEqual([]);
		expect(
			rangesOf(
				'<div class="md-code-block"><div data-code-block-banner><button>Copy</button></div><pre>Run the migration</pre></div>',
				"Copy",
			),
		).toEqual([]);
		expect(
			rangesOf(
				"<div hidden><p>Run the migration</p></div>",
				"run the migration",
			),
		).toEqual([]);
	});

	it("returns the first of two identical passages", () => {
		expect(
			rangesOf(
				"<p>Run the migration.</p><p>Run the migration.</p>",
				"run the migration",
			),
		).toEqual(["Run the migration"]);
	});

	it("finds nothing when the words are not in the answer", () => {
		expect(
			rangesOf("<p>Run the migration.</p>", "open the layout doc"),
		).toEqual([]);
		expect(rangesOf("<p>Run the migration.</p>", "—")).toEqual([]);
	});
});
