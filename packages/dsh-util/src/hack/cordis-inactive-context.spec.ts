import { describe, expect, it } from "vitest";
import { isInactiveContextError } from "./cordis-inactive-context.ts";

describe("isInactiveContextError", () => {
	it("recognizes the structured code and the generic message", () => {
		expect(isInactiveContextError({ code: "INACTIVE_EFFECT" })).toBe(true);
		expect(isInactiveContextError(new Error("inactive context"))).toBe(true);
		expect(isInactiveContextError("use of inactive context")).toBe(true);
	});

	it("leaves every other failure alone", () => {
		expect(isInactiveContextError(new Error("boom"))).toBe(false);
		expect(isInactiveContextError({ code: "OTHER" })).toBe(false);
		expect(isInactiveContextError(null)).toBe(false);
	});
});
