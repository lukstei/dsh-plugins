import { describe, expect, it } from "vitest";
import {
	collapseSlot,
	resolveCommandLineSlot,
	resolveCwdSlot,
	resolveFilePathSlot,
	resolveSemanticSlot,
} from "./tool-argument-slots.ts";

describe("resolveSemanticSlot", () => {
	it("reports none, resolved, agreement and conflicts", () => {
		expect(resolveSemanticSlot({}, ["a", "b"], "s")).toEqual({ kind: "none" });
		expect(resolveSemanticSlot({ a: "x" }, ["a", "b"], "s")).toEqual({
			kind: "resolved",
			value: "x",
			presentKeys: ["a"],
		});
		expect(resolveSemanticSlot({ a: "x", b: "x" }, ["a", "b"], "s")).toEqual({
			kind: "resolved",
			value: "x",
			presentKeys: ["a", "b"],
		});
		expect(
			resolveSemanticSlot({ a: "x", b: "y" }, ["a", "b"], "s"),
		).toMatchObject({
			kind: "conflict",
			reason: expect.stringContaining("Conflicting"),
		});
		expect(resolveSemanticSlot({ a: " " }, ["a"], "s")).toMatchObject({
			kind: "conflict",
			reason: expect.stringContaining("Invalid"),
		});
		expect(resolveSemanticSlot({ a: 1 }, ["a"], "s")).toMatchObject({
			kind: "conflict",
		});
	});
});

describe("alias slots", () => {
	it("resolve command line, cwd and file path across the known aliases", () => {
		expect(resolveCommandLineSlot({ cmd: "ls" })).toMatchObject({
			value: "ls",
		});
		expect(resolveCwdSlot({ workdir: "/w" })).toMatchObject({ value: "/w" });
		expect(resolveFilePathSlot({ TargetFile: "/f" })).toMatchObject({
			value: "/f",
		});
	});
});

describe("collapseSlot", () => {
	it("keeps args that need no collapsing", () => {
		const args = { command: "ls" };
		expect(collapseSlot(args, { kind: "none" }, "command")).toBe(args);
		expect(
			collapseSlot(
				args,
				{ kind: "resolved", value: "ls", presentKeys: ["command"] },
				"command",
			),
		).toBe(args);
	});

	it("rewrites several agreeing aliases onto the target key", () => {
		expect(
			collapseSlot(
				{ command: "ls", cmd: "ls", other: 1 },
				{ kind: "resolved", value: "ls", presentKeys: ["command", "cmd"] },
				"CommandLine",
			),
		).toEqual({ CommandLine: "ls", other: 1 });
	});
});
