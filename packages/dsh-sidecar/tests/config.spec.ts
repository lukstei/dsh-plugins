import { describe, expect, it } from "vitest";
import {
	Config,
	resolveModel,
	type Config as SidecarConfig,
} from "../src/index.ts";

describe("resolveModel", () => {
	it("stays idle without a model", () => {
		expect(resolveModel(undefined)).toBeUndefined();
		expect(resolveModel("")).toBeUndefined();
	});

	it("splits provider and model at the first slash", () => {
		expect(resolveModel("opencode-go/deepseek-v4.1-flash")).toEqual({
			provider: "opencode-go",
			model: "deepseek-v4.1-flash",
		});
		expect(resolveModel("p/vendor/model")).toEqual({
			provider: "p",
			model: "vendor/model",
		});
	});

	it("rejects a malformed route", () => {
		expect(() => resolveModel("no-slash")).toThrow("<provider>/<model>");
		expect(() => resolveModel("/model")).toThrow("<provider>/<model>");
		expect(() => resolveModel("provider/")).toThrow("<provider>/<model>");
	});

	it("rejects an ACP provider because it would start an agent per update", () => {
		expect(() => resolveModel("acp-claude-acp/opus")).toThrow("ACP provider");
	});
});

describe("Config", () => {
	it("fills the exclusion lists", () => {
		// test double: the schema, not TypeScript, supplies the defaults.
		const config = Config({} as SidecarConfig);
		expect(config.model).toBeUndefined();
		expect(config.sessionTitle).toBe(true);
		expect(config.exclude).toEqual({
			providers: [],
			models: [],
			workspaces: [],
		});
	});

	it("keeps configured values", () => {
		const config = Config({
			model: "p/m",
			sessionTitle: false,
			exclude: {
				providers: ["acp-x"],
				models: ["p/m"],
				workspaces: ["~/dev/client-x"],
			},
		});
		expect(config.model).toBe("p/m");
		expect(config.sessionTitle).toBe(false);
		expect(config.exclude.providers).toEqual(["acp-x"]);
		expect(config.exclude.workspaces).toEqual(["~/dev/client-x"]);
	});
});
