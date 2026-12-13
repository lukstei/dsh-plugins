import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { paneCss } from "./pane-css-inline.ts";

interface GeneratedModule {
	cssText: string;
	default: Record<string, string>;
}

const entry = "@lukstei/dsh-util/client/GitDiffPane.module.css";
const stylesheet = fileURLToPath(
	new URL("../client/GitDiffPane.module.css", import.meta.url),
);

function resolveModuleId(): string {
	const id = paneCss.resolveId(entry);
	if (id === undefined) throw new Error(`paneCss must claim ${entry}`);
	return id;
}

function loadModule(): { source: string; watchFiles: string[] } {
	const watchFiles: string[] = [];
	const source = paneCss.load.call(
		{ addWatchFile: (path) => watchFiles.push(path) },
		resolveModuleId(),
	);
	if (source === undefined) {
		throw new Error("paneCss.load must return the generated module");
	}
	return { source, watchFiles };
}

/** The generated source is an ES module, so importing it is the syntax check. */
async function importModule(source: string): Promise<GeneratedModule> {
	const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
	return (await import(/* @vite-ignore */ url)) as GeneratedModule;
}

describe("paneCss.resolveId", () => {
	it("claims the GitDiffPane CSS-module subpath from any importer", () => {
		const id = resolveModuleId();
		expect(paneCss.resolveId("/repo/src/client/GitDiffPane.module.css")).toBe(
			id,
		);
		expect(
			paneCss.resolveId("@lukstei/dsh-util/client/GitDiffPane.module.css"),
		).toBe(id);
	});

	it("leaves every other specifier to the bundle", () => {
		expect(paneCss.resolveId("GitDiffPane.module.css")).toBeUndefined();
		expect(
			paneCss.resolveId("@lukstei/dsh-util/client/Other.module.css"),
		).toBeUndefined();
		expect(
			paneCss.resolveId("src/client/GitDiffPane.module.css.js"),
		).toBeUndefined();
	});
});

describe("paneCss.load", () => {
	it("ignores an id it did not resolve", () => {
		const addWatchFile = vi.fn();
		expect(
			paneCss.load.call({ addWatchFile }, "\0another-module"),
		).toBeUndefined();
		expect(addWatchFile).not.toHaveBeenCalled();
	});

	it("watches the real stylesheet and generates an importable module", async () => {
		const { source, watchFiles } = loadModule();
		expect(watchFiles).toHaveLength(1);
		expect(watchFiles[0]).toBe(stylesheet);

		const generated = await importModule(source);
		expect(generated.cssText).not.toBe("");
		// Every class the stylesheet declares is exported with a scoped name.
		const declared = [
			...new Set(
				[
					...readFileSync(stylesheet, "utf8").matchAll(/\.([A-Za-z_][\w-]*)/g),
				].map(([, local]) => local),
			),
		].filter((local) => local in generated.default);
		expect(declared).toEqual(expect.arrayContaining(["root", "header"]));
		for (const local of declared) {
			expect(generated.cssText).toContain(`.${generated.default[local]}`);
		}
	});

	it("scopes the class names instead of shipping the local ones", async () => {
		const generated = await importModule(loadModule().source);
		expect(generated.default.root).not.toBe("root");
		// edge case: DSH loads one plugin script, so scoped CSS must travel inside that script.
		expect(generated.cssText).not.toContain("\n.root {");
		expect(generated.cssText.trimStart().startsWith(".")).toBe(true);
	});
});
