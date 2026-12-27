import assert from "node:assert/strict";
import { test } from "node:test";
import { splitProviderModel } from "./model-route.ts";

test("splitProviderModel splits at the first slash and keeps later slashes in the model id", () => {
	assert.deepEqual(splitProviderModel("openrouter/baidu/ernie-5.5"), {
		provider: "openrouter",
		model: "baidu/ernie-5.5",
	});
});

test("splitProviderModel accepts an ACP provider; rejecting it stays the caller's job", () => {
	assert.deepEqual(splitProviderModel("acp-agy/gemini-3-pro"), {
		provider: "acp-agy",
		model: "gemini-3-pro",
	});
});

test("splitProviderModel rejects a route without both halves", () => {
	for (const route of ["", "plain", "/model", "provider/", "/"]) {
		assert.equal(splitProviderModel(route), undefined, route);
	}
});
