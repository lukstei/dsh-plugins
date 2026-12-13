import { describe, expect, it } from "vitest";
import { sessionIdSchema } from "./session-id-schema.ts";

describe("sessionIdSchema", () => {
	it("parses a non-empty string and rejects the rest", () => {
		expect(sessionIdSchema.parse("s-1")).toBe("s-1");
		expect(sessionIdSchema.safeParse("").success).toBe(false);
		expect(sessionIdSchema.safeParse(1).success).toBe(false);
	});
});
