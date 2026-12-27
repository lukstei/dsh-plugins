import { describe, expect, test } from "vitest";
import { findPhrase } from "./phrase.ts";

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

	test("returns no matches for an empty query or text", () => {
		expect(findPhrase("", "pool")).toEqual([]);
		expect(findPhrase("pool teardown", "")).toEqual([]);
		expect(findPhrase("pool teardown", "teardown pool")).toEqual([]);
	});
});
