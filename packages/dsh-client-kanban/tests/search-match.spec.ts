// @vitest-environment happy-dom

import { describe, expect, test } from "vitest";
import { parseSearchTerms, phraseRanges } from "../src/client/search-match.ts";

describe("parseSearchTerms", () => {
	test("splits whitespace terms, preserves quoted phrases, and folds case/NFKC", () => {
		expect(parseSearchTerms('  Pool  "teardown cache"  ＡＰＩ  pool ')).toEqual(
			["pool", "teardown cache", "api"],
		);
		expect(parseSearchTerms('"unclosed phrase')).toEqual(["unclosed phrase"]);
		expect(parseSearchTerms("   ")).toEqual([]);
	});

	test("keeps accents significant like session-search-sqlite", () => {
		expect(parseSearchTerms("Café")).toEqual(["café"]);
		expect(parseSearchTerms("cafe")).toEqual(["cafe"]);
	});

	test("applies Unicode full case folding for sharp-s and Greek final sigma (R2)", () => {
		expect(parseSearchTerms("Straße")).toEqual(["strasse"]);
		expect(parseSearchTerms("ẞ")).toEqual(["ss"]);
		expect(parseSearchTerms("σίσυφος")).toEqual(["σίσυφοσ"]);
		expect(parseSearchTerms("ΣΊΣΥΦΟΣ")).toEqual(["σίσυφοσ"]);
	});
});

describe("phraseRanges", () => {
	test("matches multi-term substrings in any order across inline markup", () => {
		const row = document.createElement("div");
		row.innerHTML =
			"<p>teardown the <strong>pool</strong>-manager</p>" +
			"<button>pool teardown</button><div hidden>pool teardown</div>";
		expect(
			phraseRanges(row, "pool teardown").map((range) => range.toString()),
		).toEqual(["teardown", "pool"]);
	});

	test("matches quoted phrases across whitespace and inline markup", () => {
		const row = document.createElement("div");
		row.innerHTML =
			"<p>the <strong>pool</strong> <code>teardown</code></p><p>pool</p><p>teardown</p>";
		expect(
			phraseRanges(row, '"pool teardown"').map((range) => range.toString()),
		).toEqual(["pool teardown", "poolteardown"]);
	});

	test("keeps file buttons in prose and skips reasoning", () => {
		const row = document.createElement("div");
		row.innerHTML =
			'<div data-variant="think"><p>open KanbanPane.tsx now</p></div>' +
			"<p>open <code><button>KanbanPane.tsx</button></code> now</p>";
		expect({
			file: phraseRanges(row, "KanbanPane.tsx").map(String),
			joined: phraseRanges(row, '"open now"').map(String),
		}).toEqual({ file: ["KanbanPane.tsx"], joined: [] });
	});

	test("handles NFKC/case-folding substring matching with accents preserved", () => {
		const row = document.createElement("div");
		row.innerHTML = "<p>ＡＰＩ v0.2.3-alpha.4 café cafe</p>";
		expect(phraseRanges(row, "api 0.2.3 cafe").map(String)).toEqual([
			"ＡＰＩ",
			"0.2.3",
			"cafe",
		]);
	});

	test("matches sharp-s, final sigma, and NFD decomposed accents (R2)", () => {
		const row = document.createElement("div");
		row.innerHTML = "<p>Straße ΟΔΟΣ οδος cafe\u0301</p>";
		expect(phraseRanges(row, "STRASSE").map(String)).toEqual(["Straße"]);
		expect(phraseRanges(row, "οδοσ").map(String)).toEqual(["ΟΔΟΣ", "οδος"]);
		expect(phraseRanges(row, "ΟΔΟΣ").map(String)).toEqual(["ΟΔΟΣ", "οδος"]);
		expect(phraseRanges(row, "café").map(String)).toEqual(["cafe\u0301"]);
	});
});
