import { describe, expect, it } from "vitest";
import { splitProviderModel } from "./model-route.ts";

describe("splitProviderModel", () => {
	it("splits at the first slash and keeps later slashes in the model id", () => {
		expect(splitProviderModel("openrouter/baidu/ernie-5.5")).toEqual({
			provider: "openrouter",
			model: "baidu/ernie-5.5",
		});
	});

	it("accepts an ACP provider; rejecting it stays the caller's job", () => {
		expect(splitProviderModel("acp-agy/gemini-3-pro")).toEqual({
			provider: "acp-agy",
			model: "gemini-3-pro",
		});
	});

	it("rejects a route without both halves", () => {
		for (const route of ["", "plain", "/model", "provider/", "/"]) {
			expect(splitProviderModel(route)).toBeUndefined();
		}
	});
});
