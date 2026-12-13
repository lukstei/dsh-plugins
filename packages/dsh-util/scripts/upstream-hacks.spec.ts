import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	filterByLayer,
	HACK_DETECTS,
	HACK_ENVS,
	HACK_KINDS,
	HACK_LAYERS,
	NON_SOURCE_FILE,
	parseCli,
	parseHackFields,
	parseNonSourceEntries,
	readHackHeaders,
	renderCli,
	renderTable,
	runCli,
	toHackHeader,
} from "./upstream-hacks.ts";

/** A minimal valid hack file; the trailing `//` block documents the closed set. */
function hackSource(id: string, gap = "a gap"): string {
	return `/**
 * @dsh-hack ${id}
 * @kind capability-gap            // private-surface | method-override | capability-gap
 * @env build
 * @layer core
 * @detect manual
 * @gap ${gap}
 * @breaks a break
 * @removal-trigger a trigger
 */
export const marker = true;
`;
}

/** A temp directory that is removed after the test body. */
function withTempDir(run: (dir: string) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "dsh-upstream-hacks-"));
	try {
		run(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("parseHackFields", () => {
	it("ignores a file that does not open with a block comment", () => {
		expect(parseHackFields("export const x = 1;\n")).toBeUndefined();
		expect(parseHackFields("// @dsh-hack H-001\n")).toBeUndefined();
	});

	it("ignores an unterminated block comment", () => {
		expect(parseHackFields("/**\n * @dsh-hack H-001\n")).toBeUndefined();
	});

	it("reads every field and ignores prose, unknown fields and later duplicates", () => {
		const fields = parseHackFields(`/**
 * @dsh-hack H-001-one
 * @kind capability-gap        // private-surface | method-override | capability-gap
 * @env build
 * @layer core
 * @detect manual
 * @gap the first gap
 * @gap the duplicate gap
 * @see docs/elsewhere.md
 * @breaks a break
 * @removal-trigger a trigger
 *
 * Module prose that is not a field.
 */
`);
		expect(fields).toBeDefined();
		if (fields === undefined) throw new Error("fixture must parse");
		expect([...fields.keys()]).toEqual([
			"dsh-hack",
			"kind",
			"env",
			"layer",
			"detect",
			"gap",
			"breaks",
			"removal-trigger",
		]);
		expect(fields.get("dsh-hack")).toBe("H-001-one");
		expect(fields.get("kind")).toBe("capability-gap");
		expect(fields.get("gap")).toBe("the first gap");
	});

	it("keeps a bare field empty instead of swallowing the next line", () => {
		const fields = parseHackFields("/**\n * @detect\n * @gap a gap\n */\n");
		if (fields === undefined) throw new Error("fixture must parse");
		expect(fields.get("detect")).toBe("");
		expect(fields.get("gap")).toBe("a gap");
	});
});

describe("toHackHeader", () => {
	it("maps the parsed fields onto the header record", () => {
		const fields = parseHackFields(hackSource("H-001-a"));
		if (fields === undefined) throw new Error("fixture must parse");
		expect(toHackHeader(fields)).toEqual({
			id: "H-001-a",
			kind: "capability-gap",
			env: "build",
			layer: "core",
			detect: "manual",
			gap: "a gap",
			breaks: "a break",
			removalTrigger: "a trigger",
		});
	});

	it("rejects a header with a missing field", () => {
		const fields = parseHackFields("/**\n * @dsh-hack H-001-a\n */\n");
		if (fields === undefined) throw new Error("fixture must parse");
		expect(() => toHackHeader(fields)).toThrow("@kind is missing or empty");
	});

	it("rejects a header with an empty field", () => {
		const fields = parseHackFields(
			hackSource("H-001-a").replace("@gap a gap", "@gap"),
		);
		if (fields === undefined) throw new Error("fixture must parse");
		expect(() => toHackHeader(fields)).toThrow("@gap is missing or empty");
	});
});

describe("readHackHeaders", () => {
	it("reads the non-spec hack files sorted by id and skips everything else", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, "z-first-file.ts"), hackSource("H-002-b"));
			writeFileSync(join(dir, "a-second-file.ts"), hackSource("H-001-a"));
			writeFileSync(
				join(dir, "a-second-file.spec.ts"),
				"export const spec = 1;\n",
			);
			writeFileSync(join(dir, "README.md"), "# not a hack\n");
			mkdirSync(join(dir, "nested.ts"));
			expect(readHackHeaders(dir).map((header) => header.id)).toEqual([
				"H-001-a",
				"H-002-b",
			]);
		});
	});

	it("rejects a hack file without a header", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, "unheaded.ts"), "export const x = 1;\n");
			expect(() => readHackHeaders(dir)).toThrow(
				"unheaded.ts must open with an @dsh-hack module comment",
			);
		});
	});
});

describe("renderTable", () => {
	it("sorts rows by id and escapes table pipes", () => {
		const second = {
			id: "H-002-b",
			kind: "method-override",
			env: "client",
			layer: "external-acp",
			detect: "runtime-guard",
			gap: "a | b",
			breaks: "c",
			removalTrigger: "d",
		};
		const first = { ...second, id: "H-001-a", gap: "plain" };
		const lines = renderTable([second, first]).split("\n");
		expect(lines).toHaveLength(4);
		expect(lines[0]).toBe(
			"| ID | Kind | Env | Layer | Detect | Gap | Breaks | Removal trigger |",
		);
		expect(lines[2]).toContain("`H-001-a`");
		expect(lines[3]).toContain("a \\| b");
	});
});

describe("closed sets", () => {
	it("keeps the documented kind, env, layer and detect values", () => {
		expect(HACK_KINDS).toEqual([
			"private-surface",
			"method-override",
			"capability-gap",
		]);
		expect(HACK_ENVS).toEqual(["client", "host", "build", "shared"]);
		expect(HACK_LAYERS).toEqual(["core", "acp-adapter", "external-acp"]);
		expect(HACK_DETECTS).toEqual([
			"typecheck",
			"runtime-guard",
			"integration-test",
			"manual",
		]);
	});
});

describe("parseCli", () => {
	it("defaults to the full table and ignores the pnpm separator", () => {
		expect(parseCli(["--"])).toEqual({ mode: "table", layers: [] });
	});

	it("selects the output mode", () => {
		expect(parseCli(["--comments"]).mode).toBe("comments");
		expect(parseCli(["--json"]).mode).toBe("json");
	});

	it("collects a comma-separated and a repeated --layer", () => {
		expect(
			parseCli(["--layer", "core,acp-adapter", "--layer", "external-acp"])
				.layers,
		).toEqual(["core", "acp-adapter", "external-acp"]);
	});

	it("rejects a --layer without a value", () => {
		expect(() => parseCli(["--layer"])).toThrow("--layer needs a value");
		expect(() => parseCli(["--layer", "--json"])).toThrow(
			"--layer needs a value",
		);
	});

	it("rejects an unknown layer and an unknown argument", () => {
		expect(() => parseCli(["--layer", "core,ui"])).toThrow(
			'unknown @layer "ui"',
		);
		expect(() => parseCli(["--wide"])).toThrow('unknown argument "--wide"');
	});
});

describe("filterByLayer", () => {
	const header = (id: string, layer: string) => ({
		id,
		kind: "capability-gap",
		env: "build",
		layer,
		detect: "manual",
		gap: "g",
		breaks: "b",
		removalTrigger: "t",
	});

	it("keeps every header when the allowlist is empty", () => {
		const headers = [header("H-A", "core"), header("H-B", "acp-adapter")];
		expect(filterByLayer(headers, []).map((h) => h.id)).toEqual(["H-A", "H-B"]);
	});

	it("keeps only the allowed layers", () => {
		const headers = [header("H-A", "core"), header("H-B", "acp-adapter")];
		expect(filterByLayer(headers, ["acp-adapter"]).map((h) => h.id)).toEqual([
			"H-B",
		]);
	});
});

describe("non-source entries and CLI output", () => {
	const entry = (id: string) =>
		`@dsh-hack ${id}\n@kind capability-gap\n@env build\n@layer external-acp\n@detect manual\n@gap g\n@breaks b\n@removal-trigger t\n@proposed p\n@site ../x.ts\n`;

	it("splits the non-source file on @dsh-hack lines and ignores prose", () => {
		const entries = parseNonSourceEntries(
			`# prose\n\n${entry("H-N-1")}\n${entry("H-N-2")}`,
		);
		expect(entries.map((fields) => fields.get("dsh-hack"))).toEqual([
			"H-N-1",
			"H-N-2",
		]);
	});

	it("reads source and non-source headers together with optional fields", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, "a.ts"), hackSource("H-A"));
			writeFileSync(join(dir, NON_SOURCE_FILE), `# x\n${entry("H-N-1")}`);
			const headers = readHackHeaders(dir);
			expect(headers.map((header) => header.id)).toEqual(["H-A", "H-N-1"]);
			expect(headers[1]).toMatchObject({
				proposed: "p",
				site: "../x.ts",
				file: NON_SOURCE_FILE,
			});
			const bare = renderCli(headers, { mode: "comments", layers: [] });
			expect(bare).toContain("# a.ts\n@dsh-hack H-A");
			expect(bare).toContain("@proposed p");
			expect(
				JSON.parse(renderCli(headers, { mode: "json", layers: [] })),
			).toHaveLength(2);
			expect(renderCli(headers, { mode: "table", layers: [] })).toContain(
				"| `H-A` |",
			);
		});
	});

	it("runs the CLI over a directory, skipping the pnpm separator", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, "a.ts"), hackSource("H-A"));
			expect(runCli(dir, ["--", "--comments"])).toMatch(
				/^# a\.ts\n@dsh-hack H-A/,
			);
		});
	});

	it("runs the CLI with a layer filter", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, "a.ts"), hackSource("H-A"));
			writeFileSync(join(dir, NON_SOURCE_FILE), entry("H-N-1"));
			expect(runCli(dir, ["--", "--layer", "external-acp"])).toContain(
				"| `H-N-1` |",
			);
			expect(runCli(dir, ["--layer", "external-acp"])).not.toContain("`H-A`");
		});
	});

	it("rejects an incomplete non-source entry", () => {
		withTempDir((dir) => {
			writeFileSync(join(dir, NON_SOURCE_FILE), "@dsh-hack H-N-1\n@kind x\n");
			expect(() => readHackHeaders(dir)).toThrow("is missing or empty");
		});
	});
});
