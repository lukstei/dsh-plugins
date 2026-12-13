/**
 * Enforces the package documentation rule in `AGENTS.md`: every exported declaration
 * carries a non-empty JSDoc block, and every source file opens with a module comment.
 *
 * This is a text scan, not an AST walk: the installed TypeScript is the native 7.x port,
 * which exposes no compiler API. Accepted blind spots, all currently absent:
 * - a declaration whose `export` keyword is not on the same line as its name;
 * - re-export-only lines (`export { x } from ...`): they declare nothing to document
 *   here, and the scan skips them;
 * - ambient `.d.ts` files (`src/client/css.d.ts` is allowlisted below).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Ambient declaration for the CSS-module import the build plugin generates. */
const ALLOWLIST = new Set(["src/client/css.d.ts"]);

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function sourceFiles(): string[] {
	const files: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
		}
	};
	walk(join(packageRoot, "src"));
	walk(join(packageRoot, "scripts"));
	return files.filter((file) => !/\.spec\.(ts|tsx)$/.test(file)).sort();
}

function jsDocBody(lines: string[], open: number, close: number): string {
	if (open === close) {
		return lines[open]
			.trim()
			.replace(/^\/\*\*/, "")
			.replace(/\*\/$/, "")
			.trim();
	}
	return lines
		.slice(open + 1, close)
		.map((line) => line.replace(/^\s*\*\s?/, "").trim())
		.filter(Boolean)
		.join(" ");
}

interface Violation {
	file: string;
	line: number;
	problem: string;
	declaration: string;
}

function scan(): Violation[] {
	const violations: Violation[] = [];
	for (const file of sourceFiles()) {
		const rel = relative(packageRoot, file);
		if (ALLOWLIST.has(rel)) continue;
		const lines = readFileSync(file, "utf8").split("\n");
		const first = (lines[0] ?? "").trim();
		let firstClose = 0;
		while (
			first.startsWith("/**") &&
			firstClose < lines.length &&
			!lines[firstClose].includes("*/")
		) {
			firstClose += 1;
		}
		const moduleBody =
			first.startsWith("/**") && firstClose < lines.length
				? jsDocBody(lines, 0, firstClose)
				: "";
		if (moduleBody === "") {
			violations.push({
				file: rel,
				line: 1,
				problem: "file must open with a module comment",
				declaration: first.slice(0, 60),
			});
		}
		for (let i = 0; i < lines.length; i += 1) {
			const trimmed = lines[i].trim();
			if (!/^export\s/.test(trimmed)) continue;
			// Re-export-only lines have no local declaration to document.
			if (/^export\s+(type\s+)?(\*|\{)/.test(trimmed)) continue;
			let close = i - 1;
			while (close >= 0 && lines[close].trim() === "") close -= 1;
			let open = -1;
			if (close >= 0 && lines[close].trim().endsWith("*/")) {
				open = close;
				// Walk only the contiguous comment block: a plain `/* */` or a code line
				// above the declaration means it has no JSDoc of its own.
				while (open >= 0 && !lines[open].trim().startsWith("/**")) {
					if (!lines[open].trim().startsWith("*")) {
						open = -1;
						break;
					}
					open -= 1;
				}
			}
			const body =
				open < 0 ? "" : jsDocBody(lines, open, close).replace(/^@\w+.*$/, "");
			if (open < 0 || body === "") {
				violations.push({
					file: rel,
					line: i + 1,
					problem: "exported declaration needs a leading JSDoc block",
					declaration: trimmed.slice(0, 60),
				});
			}
		}
	}
	return violations;
}

describe("module documentation", () => {
	it("documents every exported declaration and opens every file with a module comment", () => {
		expect(scan()).toEqual([]);
	});

	it("covers the source modules and ignores specs", () => {
		const files = sourceFiles().map((file) => relative(packageRoot, file));
		expect(files).toContain("src/review.ts");
		expect(files).toContain("src/hack/pane-css-inline.ts");
		expect(files.every((file) => !file.includes(".spec."))).toBe(true);
	});
});
