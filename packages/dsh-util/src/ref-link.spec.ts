import { describe, expect, it } from "vitest";
import { parseRefLink } from "./ref-link.ts";

describe("parseRefLink", () => {
	it("uses the label text of a bare dsh://ref link as the phrase", () => {
		expect(parseRefLink("dsh://ref", "  the pool teardown  ")).toEqual({
			query: "the pool teardown",
		});
	});

	it("prefers a non-empty q parameter over the label", () => {
		expect(parseRefLink("dsh://ref?q=pool+teardown", "label")).toEqual({
			query: "pool teardown",
		});
		expect(parseRefLink("dsh://ref?q=%20", "label")).toEqual({
			query: "label",
		});
	});

	it("keeps a valid role filter and drops an unknown one", () => {
		expect(parseRefLink("dsh://ref?q=x&role=user", "")).toEqual({
			query: "x",
			role: "user",
		});
		expect(parseRefLink("dsh://ref?q=x&role=assistant", "")).toEqual({
			query: "x",
			role: "assistant",
		});
		expect(parseRefLink("dsh://ref?q=x&role=system", "")).toEqual({
			query: "x",
		});
	});

	it("restores a branded session and seq from a valid direct target", () => {
		expect(
			parseRefLink("dsh://ref?session=ses_123&seq=42&q=phrase", ""),
		).toEqual({
			query: "phrase",
			sessionId: "ses_123",
			seq: 42,
		});
		expect(parseRefLink("dsh://ref?session=ses_123&seq=0", "")).toEqual({
			sessionId: "ses_123",
			seq: 0,
		});
	});

	it("drops an incomplete or malformed direct target", () => {
		expect(parseRefLink("dsh://ref?session=ses_123&seq=x&q=p", "")).toEqual({
			query: "p",
		});
		expect(parseRefLink("dsh://ref?session=ses_123&q=p", "")).toEqual({
			query: "p",
		});
		expect(parseRefLink("dsh://ref?session=a/b&seq=1&q=p", "")).toEqual({
			query: "p",
		});
		expect(
			parseRefLink(
				`dsh://ref?session=s&seq=${Number.MAX_SAFE_INTEGER + 1}`,
				"",
			),
		).toBeUndefined();
	});

	it("rejects an empty query without a valid direct target", () => {
		expect(parseRefLink("dsh://ref", "   ")).toBeUndefined();
		expect(parseRefLink("dsh://ref?session=s&seq=1&q=", " ")).toEqual({
			sessionId: "s",
			seq: 1,
		});
	});

	it("rejects non-ref URLs, other dsh hosts and malformed input", () => {
		expect(parseRefLink("https://ref/x", "label")).toBeUndefined();
		expect(parseRefLink("dsh://sessions/ses_123", "label")).toBeUndefined();
		expect(parseRefLink("dsh://other", "label")).toBeUndefined();
		expect(parseRefLink("not a url", "label")).toBeUndefined();
		expect(parseRefLink("", "label")).toBeUndefined();
	});
});
