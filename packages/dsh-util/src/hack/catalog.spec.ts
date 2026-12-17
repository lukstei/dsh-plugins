/**
 * Enforces the `src/hack/` segment contract of `AGENTS.md`: every hack file opens with
 * the full `@dsh-hack` header, a hack only reaches the runtime it declares, hack files
 * stay independent, the non-source entries are complete, and no header value names a
 * private checkout path.
 *
 * Text scan, not an AST walk: the installed TypeScript is the native 7.x port, which
 * exposes no compiler API. Accepted blind spots, all currently absent:
 * - a specifier or a node global quoted in a comment or plain string counts, so prose in
 *   a `@env client` file that merely mentions `process` fails the reachability check;
 * - only `import` / `from` specifiers form the reachability graph (no `require`, no
 *   dynamic `import(variable)`);
 * - the client-reachability half covers this package's own `src/client/**` plus the
 *   `@lukstei/dsh-util/hack/*` specifiers it uses; a consumer's own bundle is not walked,
 *   so a hack that is loadable in both environments must say `@env shared` (it then obeys
 *   the client rules) rather than `@env host`;
 * - the header must be the single block comment on line 1, with one field per line — a
 *   wrapped `@gap` value is read as a continuation and ignored.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	HACK_DETECTS,
	HACK_ENVS,
	HACK_FIELDS,
	HACK_KINDS,
	HACK_LAYERS,
	parseHackFields,
	readHackHeaders,
} from "../../scripts/upstream-hacks.ts";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const hackDir = join(packageRoot, "src", "hack");
const clientDir = join(packageRoot, "src", "client");

const SPECIFIER =
	/\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\bimport\s+["']([^"']+)["']/g;

/** Import specifiers of a module, in source order. */
function importSpecifiers(source: string): string[] {
	const specifiers: string[] = [];
	for (const match of source.matchAll(SPECIFIER)) {
		const specifier = match[1] ?? match[2] ?? match[3];
		if (specifier !== undefined) specifiers.push(specifier);
	}
	return specifiers;
}

interface HackFile {
	readonly file: string;
	readonly name: string;
	readonly fields: ReadonlyMap<string, string> | undefined;
}

function hackFiles(): HackFile[] {
	return readdirSync(hackDir, { withFileTypes: true })
		.filter(
			(entry) =>
				entry.isFile() &&
				entry.name.endsWith(".ts") &&
				!entry.name.endsWith(".spec.ts"),
		)
		.map((entry) => {
			const file = join(hackDir, entry.name);
			return {
				file,
				name: entry.name,
				fields: parseHackFields(readFileSync(file, "utf8")),
			};
		})
		.sort((left, right) => left.name.localeCompare(right.name));
}

function fieldValue(
	file: HackFile,
	field: (typeof HACK_FIELDS)[number],
): string {
	return (file.fields?.get(field) ?? "").trim();
}

interface Problem {
	readonly file: string;
	readonly problem: string;
}

/** Closed sets keyed by field, so an unknown value is reported with its allowed list. */
const CLOSED_SETS: ReadonlyArray<
	readonly [(typeof HACK_FIELDS)[number], readonly string[]]
> = [
	["kind", HACK_KINDS],
	["env", HACK_ENVS],
	["layer", HACK_LAYERS],
	["detect", HACK_DETECTS],
];

function headerProblems(): Problem[] {
	const problems: Problem[] = [];
	const ids = new Map<string, string>();
	for (const file of hackFiles()) {
		if (file.fields === undefined) {
			problems.push({
				file: file.name,
				problem: "must open with the @dsh-hack header as its module comment",
			});
			continue;
		}
		for (const field of HACK_FIELDS) {
			if (fieldValue(file, field) === "") {
				problems.push({
					file: file.name,
					problem: `@${field} is missing or empty`,
				});
			}
		}
		for (const [field, allowed] of CLOSED_SETS) {
			const value = fieldValue(file, field);
			if (value === "") continue;
			if (!allowed.includes(value)) {
				problems.push({
					file: file.name,
					problem: `@${field} "${value}" is not one of ${allowed.join(", ")}`,
				});
			}
		}
		const id = fieldValue(file, "dsh-hack");
		if (id === "") continue;
		const owner = ids.get(id);
		if (owner !== undefined) {
			problems.push({
				file: file.name,
				problem: `@dsh-hack id ${id} is already used by ${owner}`,
			});
			continue;
		}
		ids.set(id, file.name);
	}
	return problems;
}

const NODE_GLOBAL = /\b(?:process|Buffer|__dirname)\b/;

function clientEnvProblems(): Problem[] {
	const problems: Problem[] = [];
	for (const file of hackFiles()) {
		const env = fieldValue(file, "env");
		if (env !== "client" && env !== "shared") continue;
		const source = readFileSync(file.file, "utf8");
		for (const specifier of importSpecifiers(source)) {
			if (specifier.startsWith("node:")) {
				problems.push({
					file: file.name,
					problem: `@env ${env} imports ${specifier}`,
				});
			}
		}
		const reference = NODE_GLOBAL.exec(source);
		if (reference !== null) {
			problems.push({
				file: file.name,
				problem: `@env ${env} uses ${reference[0]}`,
			});
		}
	}
	return problems;
}

function walk(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...walk(full));
		else files.push(full);
	}
	return files;
}

/** Absolute module of a client-side specifier that can only name a local module. */
function clientTarget(importer: string, specifier: string): string | undefined {
	if (specifier.startsWith(".")) return resolve(dirname(importer), specifier);
	const prefix = "@lukstei/dsh-util/hack/";
	if (specifier.startsWith(prefix)) {
		return resolve(hackDir, `${specifier.slice(prefix.length)}.ts`);
	}
	return undefined;
}

function clientReachabilityProblems(): Problem[] {
	const problems: Problem[] = [];
	const envByFile = new Map<string, string>();
	for (const file of hackFiles())
		envByFile.set(file.file, fieldValue(file, "env"));
	for (const importer of walk(clientDir)) {
		if (!/\.(ts|tsx)$/.test(importer)) continue;
		for (const specifier of importSpecifiers(readFileSync(importer, "utf8"))) {
			const target = clientTarget(importer, specifier);
			if (target === undefined) continue;
			const env = envByFile.get(target);
			if (env !== undefined && env !== "client" && env !== "shared") {
				problems.push({
					file: relative(packageRoot, importer),
					problem: `imports the @env ${env} hack ${relative(packageRoot, target)}`,
				});
			}
		}
	}
	return problems;
}

function independenceProblems(): Problem[] {
	const problems: Problem[] = [];
	const hackTargets = new Set(hackFiles().map((file) => file.file));
	for (const file of hackFiles()) {
		for (const specifier of importSpecifiers(readFileSync(file.file, "utf8"))) {
			if (specifier.startsWith(".")) {
				if (hackTargets.has(resolve(dirname(file.file), specifier))) {
					problems.push({
						file: file.name,
						problem: `imports another hack file (${specifier})`,
					});
				}
				continue;
			}
			if (
				specifier.startsWith("@lukstei/") &&
				!specifier.startsWith("@lukstei/dsh-util")
			) {
				problems.push({
					file: file.name,
					problem: `imports a plugin (${specifier})`,
				});
			}
		}
	}
	return problems;
}

/**
 * A private checkout path: an absolute or `~/` path, or a checkout under `external/`.
 * Headers travel to npm and, through `scripts/public-repo/release.ts`, into the public repo,
 * whose leak scan rejects exactly this shape — including in `non-source.hacks.txt`, which
 * the npm `files` negation does not exempt from that copy.
 */
const PRIVATE_PATH = /^(?:\/|~\/)|(?:^|[\s"'(`])external\//;

function privatePathProblems(): Problem[] {
	const problems: Problem[] = [];
	for (const header of readHackHeaders(hackDir)) {
		const fields = [
			["gap", header.gap],
			["breaks", header.breaks],
			["removal-trigger", header.removalTrigger],
			["proposed", header.proposed],
			["site", header.site],
		] as const;
		for (const [field, value] of fields) {
			if (value === undefined || !PRIVATE_PATH.test(value)) continue;
			problems.push({
				file: header.file ?? header.id,
				problem: `@${field} names a private path (${value})`,
			});
		}
	}
	return problems;
}

describe("@dsh-hack segment", () => {
	it("gives every hack file the full header with unique closed-set values", () => {
		expect(headerProblems()).toEqual([]);
	});

	it("keeps a client hack free of node built-ins and node globals", () => {
		expect(clientEnvProblems()).toEqual([]);
	});

	it("keeps host and build hacks out of this package's client tree", () => {
		expect(clientReachabilityProblems()).toEqual([]);
	});

	it("keeps hack files independent of each other and of plugins", () => {
		expect(independenceProblems()).toEqual([]);
	});
});

describe("hack inventory", () => {
	it("keeps every header value free of a private checkout path", () => {
		expect(privatePathProblems()).toEqual([]);
	});

	it("reads complete headers with unique ids and closed-set values from every source", () => {
		const headers = readHackHeaders(hackDir);
		expect(new Set(headers.map((header) => header.id)).size).toBe(
			headers.length,
		);
		for (const header of headers) {
			expect(HACK_KINDS, header.id).toContain(header.kind);
			expect(HACK_ENVS, header.id).toContain(header.env);
			expect(HACK_LAYERS, header.id).toContain(header.layer);
			expect(HACK_DETECTS, header.id).toContain(header.detect);
		}
	});
});
