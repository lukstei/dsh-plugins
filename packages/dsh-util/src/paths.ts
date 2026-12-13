/**
 * Lexical filesystem path helpers: `~` expansion, resolution and containment without
 * touching the filesystem or resolving symlinks. Callers that need real paths resolve
 * them themselves.
 */
import assert from "node:assert/strict";
import path from "node:path";

/** Expand `~` and `~/x`; leave `~user` literal. Does not touch the filesystem. */
export function expandHome(input: string, homeDir: string): string {
	if (input === "~") return homeDir;
	if (input.startsWith("~/")) return path.join(homeDir, input.slice(2));
	return input;
}

/** Lexical resolution against `baseDir`. No filesystem access, no symlink resolution. */
export function resolvePath(input: string, baseDir: string): string {
	if (!input) return "";
	if (path.isAbsolute(input)) return path.normalize(input);
	return path.resolve(baseDir, input);
}

/** Expand `~`, then resolve lexically; a relative path requires `baseDir`. */
export function resolveUserPath(
	input: string,
	baseDir: string | undefined,
	homeDir: string,
): string {
	const expanded = expandHome(input, homeDir);
	if (path.isAbsolute(expanded)) return path.normalize(expanded);
	assert(baseDir, `baseDir is required to resolve relative path "${input}"`);
	return path.resolve(baseDir, expanded);
}

/** Lexical containment: equal, under `dir` on a path-segment boundary, or under the filesystem root. */
export function isPathWithin(target: string, dir: string): boolean {
	if (target === dir) return true;
	if (dir === path.parse(dir).root) return true;
	return target.startsWith(dir + path.sep);
}

/**
 * Display form of a canonical path: `~` for the home dir, `~/x` for a path under it,
 * the absolute path otherwise.
 */
export function formatDisplayPath(input: string, homeDir: string): string {
	const rel = path.relative(homeDir, input);
	if (rel === "") return "~";
	if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
		return path.join("~", rel);
	}
	return input;
}
