/**
 * Reads every `@dsh-hack` header (the leading module comment of each `src/hack/*.ts`
 * file, plus the entries of `non-source.hacks.txt`) and prints the inventory.
 *
 * Private maintenance command: `files` excludes this script from the published tarball
 * and `verify` never runs it; `src/hack/catalog.spec.ts` is the gate.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Header fields every hack file carries, in header order. */
export const HACK_FIELDS = [
	"dsh-hack",
	"kind",
	"env",
	"layer",
	"detect",
	"gap",
	"breaks",
	"removal-trigger",
] as const;

/** Optional header fields: the proposed upstream fix and the code that applies the hack. */
export const HACK_OPTIONAL_FIELDS = ["proposed", "site"] as const;

/** One `@dsh-hack` header field name, without its `@`. */
export type HackField =
	| (typeof HACK_FIELDS)[number]
	| (typeof HACK_OPTIONAL_FIELDS)[number];

/** Hacks with no code to host a header: one `@dsh-hack` entry per blank-line-separated block. */
export const NON_SOURCE_FILE = "non-source.hacks.txt";

/** Closed `@kind` set: what kind of compensation the file is. */
export const HACK_KINDS: readonly string[] = [
	"private-surface",
	"method-override",
	"capability-gap",
];

/**
 * Closed `@env` set: where the hack's code may be loaded. `shared` means both a client
 * bundle and a host process, so it obeys the client rules (no node built-ins).
 */
export const HACK_ENVS: readonly string[] = [
	"client",
	"host",
	"build",
	"shared",
];

/** Closed `@layer` set: the upstream layer the gap lives in. */
export const HACK_LAYERS: readonly string[] = [
	"core",
	"acp-adapter",
	"external-acp",
];

/** Closed `@detect` set: how the breakage of the private shape shows up. */
export const HACK_DETECTS: readonly string[] = [
	"typecheck",
	"runtime-guard",
	"integration-test",
	"manual",
];

/** One `@dsh-hack` header as the inventory table and the catalog spec read it. */
export interface HackHeader {
	/** Stable id of the gap; unique across the segment and named in the curated catalog. */
	readonly id: string;
	/** One `@kind` value. */
	readonly kind: string;
	/** One `@env` value. */
	readonly env: string;
	/** One `@layer` value. */
	readonly layer: string;
	/** One `@detect` value. */
	readonly detect: string;
	/** The missing upstream capability, in one line. */
	readonly gap: string;
	/** What upstream change makes the hack misbehave. */
	readonly breaks: string;
	/** The upstream change that retires the hack. */
	readonly removalTrigger: string;
	/** The upstream API that would replace the hack, when stated. */
	readonly proposed?: string;
	/** The code or path that applies the hack, when it is not the header's own file. */
	readonly site?: string;
	/** The file the header was read from, relative to the scanned directory. */
	readonly file?: string;
}

function isHackField(name: string): name is HackField {
	return (
		(HACK_FIELDS as readonly string[]).includes(name) ||
		(HACK_OPTIONAL_FIELDS as readonly string[]).includes(name)
	);
}

function leadingComment(source: string): string | undefined {
	if (!source.startsWith("/**")) return undefined;
	const end = source.indexOf("*/");
	return end < 0 ? undefined : source.slice(3, end);
}

function stripTrailingComment(value: string): string {
	const marker = value.indexOf(" //");
	return (marker < 0 ? value : value.slice(0, marker)).trim();
}

/**
 * Field values of a file's leading module comment, first occurrence of each field.
 * @returns `undefined` when the file does not open with a complete block comment.
 */
export function parseHackFields(
	source: string,
): ReadonlyMap<string, string> | undefined {
	const comment = leadingComment(source);
	if (comment === undefined) return undefined;
	return fieldsOfLines(comment.split("\n"));
}

function fieldsOfLines(lines: readonly string[]): Map<string, string> {
	const fields = new Map<string, string>();
	for (const raw of lines) {
		const line = raw.replace(/^\s*\*?\s?/, "").trim();
		if (!line.startsWith("@")) continue;
		const space = line.indexOf(" ");
		const name = space < 0 ? line.slice(1) : line.slice(1, space);
		const value = space < 0 ? "" : stripTrailingComment(line.slice(space + 1));
		if (!isHackField(name) || fields.has(name)) continue;
		fields.set(name, value);
	}
	return fields;
}

/**
 * Entries of a non-source hack file: each `@dsh-hack` line starts a new entry that runs
 * to the next one. Lines before the first entry (prose, `#` comments) are ignored.
 */
export function parseNonSourceEntries(
	text: string,
): ReadonlyMap<string, string>[] {
	const blocks: string[][] = [];
	for (const line of text.split("\n")) {
		if (/^\s*@dsh-hack\b/.test(line)) blocks.push([]);
		blocks.at(-1)?.push(line);
	}
	return blocks.map(fieldsOfLines);
}

function requireField(
	fields: ReadonlyMap<string, string>,
	field: HackField,
): string {
	const value = fields.get(field);
	if (value === undefined || value === "") {
		throw new Error(`@${field} is missing or empty`);
	}
	return value;
}

/**
 * One header from parsed fields.
 * @throws when a required field is absent or empty.
 */
export function toHackHeader(fields: ReadonlyMap<string, string>): HackHeader {
	const proposed = fields.get("proposed");
	const site = fields.get("site");
	return {
		...(proposed ? { proposed } : {}),
		...(site ? { site } : {}),
		id: requireField(fields, "dsh-hack"),
		kind: requireField(fields, "kind"),
		env: requireField(fields, "env"),
		layer: requireField(fields, "layer"),
		detect: requireField(fields, "detect"),
		gap: requireField(fields, "gap"),
		breaks: requireField(fields, "breaks"),
		removalTrigger: requireField(fields, "removal-trigger"),
	};
}

/**
 * Every hack header in `dir`, sorted by id: one per `.ts` file, plus every entry of the
 * non-source file when present. `*.spec.ts` is not a hack file.
 * @throws when a hack file has no complete `@dsh-hack` header.
 */
export function readHackHeaders(dir: string): HackHeader[] {
	const headers: HackHeader[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.isFile()) continue;
		if (!entry.name.endsWith(".ts") || entry.name.endsWith(".spec.ts")) {
			continue;
		}
		const fields = parseHackFields(readFileSync(join(dir, entry.name), "utf8"));
		if (fields === undefined) {
			throw new Error(
				`${entry.name} must open with an @dsh-hack module comment`,
			);
		}
		headers.push({ ...toHackHeader(fields), file: entry.name });
	}
	const nonSource = join(dir, NON_SOURCE_FILE);
	if (existsSync(nonSource)) {
		for (const fields of parseNonSourceEntries(
			readFileSync(nonSource, "utf8"),
		)) {
			headers.push({ ...toHackHeader(fields), file: NON_SOURCE_FILE });
		}
	}
	return headers.sort(byId);
}

/** Id order; the pinned locale keeps the generated table identical across machines. */
function byId(left: HackHeader, right: HackHeader): number {
	return left.id.localeCompare(right.id, "en");
}

function cell(text: string): string {
	return text.replaceAll("|", "\\|");
}

/** The inventory table for `headers`, one row per header, sorted by id. */
export function renderTable(headers: readonly HackHeader[]): string {
	const rows = [...headers]
		.sort(byId)
		.map(
			(header) =>
				`| \`${header.id}\` | ${header.kind} | ${header.env} | ${header.layer} | ${header.detect} | ${cell(header.gap)} | ${cell(header.breaks)} | ${cell(header.removalTrigger)} |`,
		);
	return [
		"| ID | Kind | Env | Layer | Detect | Gap | Breaks | Removal trigger |",
		"| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
		...rows,
	].join("\n");
}

/** The bare header blocks of `headers`, one per hack, each preceded by its file. */
export function renderComments(headers: readonly HackHeader[]): string {
	return [...headers]
		.sort(byId)
		.map((header) =>
			[
				`# ${header.file}`,
				`@dsh-hack ${header.id}`,
				`@kind ${header.kind}`,
				`@env ${header.env}`,
				`@layer ${header.layer}`,
				`@detect ${header.detect}`,
				`@gap ${header.gap}`,
				`@breaks ${header.breaks}`,
				`@removal-trigger ${header.removalTrigger}`,
				...(header.proposed ? [`@proposed ${header.proposed}`] : []),
				...(header.site ? [`@site ${header.site}`] : []),
			].join("\n"),
		)
		.join("\n\n");
}

/** Output mode of the inventory command. */
export type CliMode = "table" | "comments" | "json";

/** Parsed arguments: the output mode and the `@layer` allowlist (empty means every layer). */
export interface CliOptions {
	/** Which rendering to print. */
	readonly mode: CliMode;
	/** `@layer` values to keep, in argument order; empty keeps every header. */
	readonly layers: readonly string[];
}

/** One `--layer` value: a comma-separated list, each a member of the closed `@layer` set. */
function layerValues(value: string): string[] {
	return value.split(",").map((layer) => {
		if (!(HACK_LAYERS as readonly string[]).includes(layer)) {
			throw new Error(
				`unknown @layer "${layer}" (expected ${HACK_LAYERS.join(", ")})`,
			);
		}
		return layer;
	});
}

/**
 * Arguments of the inventory command. `--comments` and `--json` select the output;
 * `--layer core,acp-adapter` (repeatable) narrows it; a literal `--` is ignored so
 * `pnpm run hacks -- --layer host` works.
 * @throws on an unknown argument, a `--layer` without a value, or an unknown `@layer`.
 */
export function parseCli(argv: readonly string[]): CliOptions {
	let mode: CliMode = "table";
	const layers: string[] = [];
	let index = 0;
	while (index < argv.length) {
		const arg = argv[index];
		index += 1;
		if (arg === "--") continue;
		if (arg === "--comments" || arg === "--json") {
			mode = arg === "--json" ? "json" : "comments";
			continue;
		}
		if (arg === "--layer") {
			const value = argv[index];
			if (value === undefined || value.startsWith("--")) {
				throw new Error("--layer needs a value");
			}
			layers.push(...layerValues(value));
			index += 1;
			continue;
		}
		throw new Error(`unknown argument "${arg}"`);
	}
	return { mode, layers };
}

/** `headers` narrowed to `layers`; every header when the allowlist is empty. */
export function filterByLayer(
	headers: readonly HackHeader[],
	layers: readonly string[],
): HackHeader[] {
	if (layers.length === 0) return [...headers];
	return headers.filter((header) => layers.includes(header.layer));
}

/** CLI output for the selected mode, over the headers the `--layer` allowlist keeps. */
export function renderCli(
	headers: readonly HackHeader[],
	options: CliOptions,
): string {
	const selected = filterByLayer(headers, options.layers);
	if (options.mode === "comments") return renderComments(selected);
	if (options.mode === "json") return JSON.stringify(selected, null, 2);
	return renderTable(selected);
}

/** CLI body: the output for `argv` over the hack directory `hackDir`. */
export function runCli(hackDir: string, argv: readonly string[]): string {
	return `${renderCli(readHackHeaders(hackDir), parseCli(argv))}\n`;
}

/* v8 ignore start -- process entry point; runCli is the tested body */
if (import.meta.main) {
	try {
		process.stdout.write(
			runCli(
				join(import.meta.dirname, "..", "src", "hack"),
				process.argv.slice(2),
			),
		);
	} catch (error) {
		// bad flags are a usage error, not a crash: one line, no stack
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
/* v8 ignore stop */
