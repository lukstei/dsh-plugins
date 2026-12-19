import { describe, expect, it, vi } from "vitest";
import { asRecord, assertLosslessJson, isRecord, parseJson } from "./json.ts";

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

describe("assertLosslessJson", () => {
	it("accepts plain lossless JSON values", () => {
		expect(() =>
			assertLosslessJson({
				a: 1,
				b: "text",
				c: true,
				d: null,
				e: [0, -1, 1.5, { nested: Object.create(null) }],
			}),
		).not.toThrow();
	});

	it("rejects own undefined properties, non-finite numbers, -0, non-plain objects, and cycles", () => {
		expect(() => assertLosslessJson({ a: undefined })).toThrow(TypeError);
		expect(() => assertLosslessJson({ a: Number.NaN })).toThrow(TypeError);
		expect(() => assertLosslessJson({ a: Number.POSITIVE_INFINITY })).toThrow(
			TypeError,
		);
		expect(() => assertLosslessJson({ a: -0 })).toThrow(TypeError);
		expect(() => assertLosslessJson({ a: new Date() })).toThrow(TypeError);
		expect(() => assertLosslessJson({ a: new Map() })).toThrow(TypeError);
		expect(() => assertLosslessJson([1, undefined])).toThrow(TypeError);
		const sparse: unknown[] = [];
		sparse.length = 1;
		expect(() => assertLosslessJson(sparse)).toThrow(TypeError);
		const cycle: Record<string, unknown> = {};
		cycle.self = cycle;
		expect(() => assertLosslessJson(cycle)).toThrow(TypeError);
		expect(() => assertLosslessJson({ [Symbol("k")]: 1 })).toThrow(TypeError);
		const withHidden = {};
		Object.defineProperty(withHidden, "hidden", {
			value: 1,
			enumerable: false,
		});
		expect(() => assertLosslessJson(withHidden)).not.toThrow();
	});
});
