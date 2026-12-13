import { describe, expect, it } from "vitest";
import { sessionLinkId } from "./session-link.ts";

describe("sessionLinkId", () => {
	it("returns the id of a dsh sessions link", () => {
		expect(sessionLinkId("dsh://sessions/ses_123")).toBe("ses_123");
	});

	it("ignores a query or fragment around the id", () => {
		expect(sessionLinkId("dsh://sessions/ses_123?turn=4")).toBe("ses_123");
		expect(sessionLinkId("dsh://sessions/ses_123#row")).toBe("ses_123");
	});

	it("rejects a link with no id", () => {
		expect(sessionLinkId("dsh://sessions")).toBeUndefined();
		expect(sessionLinkId("dsh://sessions/")).toBeUndefined();
	});

	it("rejects an id that spans more than one path segment", () => {
		// edge case: the id is user-authored URL text, so the brand is restored only
		// for a single non-empty path segment.
		expect(sessionLinkId("dsh://sessions/a/b")).toBeUndefined();
	});

	it("rejects another protocol or host", () => {
		expect(sessionLinkId("https://sessions/ses_123")).toBeUndefined();
		expect(sessionLinkId("dsh://other/ses_123")).toBeUndefined();
	});

	it("rejects text that is not a URL", () => {
		expect(sessionLinkId("not a url")).toBeUndefined();
		expect(sessionLinkId("")).toBeUndefined();
	});
});
