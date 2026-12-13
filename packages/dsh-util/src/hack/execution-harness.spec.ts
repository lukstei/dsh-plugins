import { describe, expect, it } from "vitest";
import { resolveExecutionHarness } from "./execution-harness.ts";

const acp = (harness: string) => ({ type: "acp", harness });

describe("resolveExecutionHarness", () => {
	it("reads an absent or plain value as the DSH harness", () => {
		for (const input of [
			undefined,
			null,
			"",
			"   ",
			"dsh",
			"DSH",
			"openrouter",
		]) {
			expect(resolveExecutionHarness(input)).toEqual({ type: "dsh" });
		}
	});

	it("recognizes bare and routed harness spellings", () => {
		expect(resolveExecutionHarness("agy")).toEqual(acp("agy"));
		expect(resolveExecutionHarness("antigravity")).toEqual(acp("agy"));
		expect(resolveExecutionHarness("acp-agy")).toEqual(acp("agy"));
		expect(resolveExecutionHarness("acp-antigravity-x")).toEqual(acp("agy"));
		expect(resolveExecutionHarness("codex")).toEqual(acp("codex"));
		expect(resolveExecutionHarness("acp-codex")).toEqual(acp("codex"));
		expect(resolveExecutionHarness("acp-claude-acp")).toEqual(acp("claude"));
		expect(resolveExecutionHarness("acp-claude")).toEqual(acp("claude"));
	});

	it("treats bare claude as ACP but a claude model id as DSH", () => {
		expect(resolveExecutionHarness("claude")).toEqual(acp("claude"));
		expect(resolveExecutionHarness("claude-sonnet")).toEqual({ type: "dsh" });
	});

	it("passes an unknown acp- route through as its own harness", () => {
		expect(resolveExecutionHarness("acp-custom")).toEqual(acp("custom"));
	});
});
