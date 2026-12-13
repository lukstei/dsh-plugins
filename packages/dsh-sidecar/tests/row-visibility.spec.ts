import { describe, expect, it } from "vitest";
import { parseStoredVisibility } from "../src/client/row-visibility.ts";

describe("parseStoredVisibility", () => {
	it("shows every kind when nothing is stored", () => {
		expect(parseStoredVisibility(null)).toEqual({ commits: true });
	});

	it("reads a stored choice for each kind", () => {
		expect(parseStoredVisibility(JSON.stringify({ commits: false }))).toEqual({
			commits: false,
		});
		expect(parseStoredVisibility(JSON.stringify({ commits: true }))).toEqual({
			commits: true,
		});
	});

	it("keeps a kind shown when the stored value omits or mistypes it", () => {
		expect(parseStoredVisibility(JSON.stringify({}))).toEqual({
			commits: true,
		});
		expect(parseStoredVisibility(JSON.stringify({ commits: "no" }))).toEqual({
			commits: true,
		});
		expect(parseStoredVisibility(JSON.stringify(true))).toEqual({
			commits: true,
		});
	});

	it("keeps every kind shown when the stored value cannot be parsed", () => {
		expect(parseStoredVisibility("{not json")).toEqual({ commits: true });
	});
});
