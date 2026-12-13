import { describe, expect, it, vi } from "vitest";
import { asRecord, isRecord, parseJson } from "./json.ts";

describe("parseJson", () => {
	it("returns the parsed value for every JSON shape", () => {
		expect(parseJson('{"a":1}')).toEqual({ a: 1 });
		expect(parseJson("[1,2]")).toEqual([1, 2]);
		expect(parseJson('"text"')).toBe("text");
		expect(parseJson("42")).toBe(42);
		expect(parseJson("null")).toBe(null);
		expect(parseJson("true")).toBe(true);
	});

	it("returns undefined for empty and malformed text", () => {
		expect(parseJson("")).toBeUndefined();
		expect(parseJson("{")).toBeUndefined();
		expect(parseJson("not json")).toBeUndefined();
		expect(parseJson('{"a":}')).toBeUndefined();
	});

	it("propagates a throw that is not a parse failure", () => {
		const parse = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
			throw new TypeError("boom");
		});
		expect(() => parseJson("{}")).toThrow(TypeError);
		parse.mockRestore();
	});
});

describe("isRecord", () => {
	it("accepts plain objects only", () => {
		expect(isRecord({})).toBe(true);
		expect(isRecord({ a: 1 })).toBe(true);
		expect(isRecord(Object.create(null))).toBe(true);
	});

	it("rejects null, arrays and primitives", () => {
		expect(isRecord(null)).toBe(false);
		expect(isRecord(undefined)).toBe(false);
		expect(isRecord([])).toBe(false);
		expect(isRecord([{ a: 1 }])).toBe(false);
		expect(isRecord("a")).toBe(false);
		expect(isRecord(1)).toBe(false);
		expect(isRecord(true)).toBe(false);
	});
});

describe("asRecord", () => {
	it("returns the same object when it is a record", () => {
		const value = { a: 1 };
		expect(asRecord(value)).toBe(value);
	});

	it("returns an empty record for anything else", () => {
		expect(asRecord(null)).toEqual({});
		expect(asRecord(undefined)).toEqual({});
		expect(asRecord([])).toEqual({});
		expect(asRecord("a")).toEqual({});
	});
});
