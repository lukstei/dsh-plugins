// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";
import { phraseRanges } from "../src/client/search-match.ts";
import { findPhrase } from "../src/phrase.ts";

const found = (text: string, query: string) =>
	findPhrase(text, query).map(([start, end]) => text.slice(start, end));

describe("findPhrase", () => {
	test("treats both lowercase sigma forms as one, as the host index does", () => {
		expect(findPhrase("ΟΔΟΣ", "οδοσ")).toEqual([[0, 4]]);
		expect(findPhrase("οδοσ", "ΟΔΟΣ")).toEqual([[0, 4]]);
	});

	test("matches whole words in order, ignoring punctuation, case and diacritics", () => {
		expect({
			phrase: found("Pool-teardown and pool, teardown", "pool teardown"),
			partialWord: found("testing a contest", "test"),
			wrongOrder: found("teardown pool", "pool teardown"),
			diacritics: found("Über Café", "uber cafe"),
			punctuationOnly: found("a - b", "-"),
		}).toMatchInlineSnapshot(`
			{
			  "diacritics": [
			    "Über Café",
			  ],
			  "partialWord": [],
			  "phrase": [
			    "Pool-teardown",
			    "pool, teardown",
			  ],
			  "punctuationOnly": [],
			  "wrongOrder": [],
			}
		`);
	});
});

describe("phraseRanges", () => {
	test("spans inline markup, keeps blocks apart and skips controls and hidden text", () => {
		const row = document.createElement("div");
		row.innerHTML =
			"<p>the <strong>pool</strong> <code>teardown</code></p><p>pool</p><p>teardown</p>" +
			"<button>pool teardown</button><div hidden>pool teardown</div>";
		expect(
			phraseRanges(row, "pool teardown").map((range) => range.toString()),
			// edge case: a phrase may continue in the next block; Range text omits the break
		).toEqual(["pool teardown", "poolteardown"]);
	});

	test("keeps file buttons in prose and skips reasoning", () => {
		const row = document.createElement("div");
		row.innerHTML =
			'<div data-variant="think"><p>open KanbanPane.tsx now</p></div>' +
			"<p>open <code><button>KanbanPane.tsx</button></code> now</p>";
		expect({
			file: phraseRanges(row, "KanbanPane.tsx").map(String),
			// edge case: dropping the link would join its neighbours into a phrase
			joined: phraseRanges(row, "open now").map(String),
		}).toEqual({ file: ["KanbanPane.tsx"], joined: [] });
	});
});
