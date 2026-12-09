/**
 * PURPOSE: Unit tests for plugin config validation and model shortcut parsing.
 * ALLOWED: In-memory tests, assertion checks, zero I/O.
 */

import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { parseModelShortcuts } from "./config.ts";

describe("parseModelShortcuts", () => {
	it("parses full routes with provider, model, and optional thinking", () => {
		assert.deepEqual(
			{
				...parseModelShortcuts({
					fast: "deepseek/deepseek-chat",
					smart: "acp-codex-acp/gpt-6.1-sol:high",
				}),
			},
			{
				fast: { llmProvider: "deepseek", model: "deepseek-chat" },
				smart: {
					llmProvider: "acp-codex-acp",
					model: "gpt-6.1-sol",
					thinking: "high",
				},
			},
		);
	});

	it("accepts an empty mapping", () => {
		assert.deepEqual({ ...parseModelShortcuts({}) }, {});
	});

	it("rejects routes without a provider and lists every bad entry", () => {
		assert.throws(
			() =>
				parseModelShortcuts({
					fast: "deepseek-chat",
					slow: "deepseek/deepseek-chat/extra",
				}),
			(err: Error) => {
				assert.match(
					err.message,
					/Invalid config for dsh-workflow-runner:\n- modelShortcuts\.fast: expected '<llmProvider>\/<model>\[:thinking\]' \(for example 'deepseek\/deepseek-chat'\), got 'deepseek-chat'\n- modelShortcuts\.slow: /,
				);
				return true;
			},
		);
	});

	it("rejects presets in shortcut values", () => {
		assert.throws(
			() => parseModelShortcuts({ fast: "@reviewer/deepseek-chat" }),
			/modelShortcuts\.fast: shortcut values cannot set an agent preset/,
		);
	});

	it("rejects the inherit sentinel as name, route, or model", () => {
		assert.throws(
			() => parseModelShortcuts({ inherit: "deepseek/deepseek-chat" }),
			/modelShortcuts\.inherit: 'inherit' is reserved by the subagent shorthand/,
		);
		assert.throws(
			() => parseModelShortcuts({ fast: "deepseek/inherit" }),
			/modelShortcuts\.fast: 'inherit' is reserved/,
		);
		assert.throws(
			() => parseModelShortcuts({ fast: "inherit" }),
			/modelShortcuts\.fast: 'inherit' is reserved/,
		);
	});

	it("rejects shortcut names reserved for subagent runners", () => {
		assert.throws(
			() => parseModelShortcuts({ fork: "deepseek/deepseek-chat" }),
			/modelShortcuts\.fork: 'fork' is reserved by the subagent shorthand/,
		);
		assert.throws(
			() => parseModelShortcuts({ spawn: "deepseek/deepseek-chat" }),
			/modelShortcuts\.spawn: 'spawn' is reserved by the subagent shorthand/,
		);
	});

	it("rejects shortcut names with unsupported characters", () => {
		assert.throws(
			() => parseModelShortcuts({ "fas t": "deepseek/deepseek-chat" }),
			/modelShortcuts\.fas t: shortcut names must match/,
		);
	});

	it("keeps every accepted name as an own entry, including __proto__", () => {
		// edge case: a JSON config can carry __proto__ as an own key, which must not replace the map prototype.
		const raw = JSON.parse('{"__proto__": "deepseek/deepseek-chat"}') as Record<
			string,
			string
		>;

		const shortcuts = parseModelShortcuts(raw);
		const protoKey = "__proto__";

		assert.equal(Object.getPrototypeOf(shortcuts), null);
		assert.deepEqual(Object.keys(shortcuts), [protoKey]);
		assert.deepEqual(shortcuts[protoKey], {
			llmProvider: "deepseek",
			model: "deepseek-chat",
		});
	});
});
