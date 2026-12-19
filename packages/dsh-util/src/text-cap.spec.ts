import { describe, expect, it } from "vitest";
import { capText } from "./text-cap.ts";

describe("capText", () => {
	it("keeps text at or under the limit unchanged", () => {
		expect(capText("short")).toBe("short");
		expect(capText("x".repeat(2_000))).toBe("x".repeat(2_000));
		expect(capText("x".repeat(2_001))).toHaveLength(2_000);
	});

	it("keeps the first 500 and last 1,500 characters of long text", () => {
		expect(capText(`${"a".repeat(600)}${"b".repeat(1_600)}`)).toBe(
			`${"a".repeat(500)}${"b".repeat(1_500)}`,
		);
	});
});
