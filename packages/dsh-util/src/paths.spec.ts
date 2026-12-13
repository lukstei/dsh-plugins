import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	expandHome,
	formatDisplayPath,
	isPathWithin,
	resolvePath,
	resolveUserPath,
} from "./paths.ts";

const home = "/home/reviewer";

describe("expandHome", () => {
	it("expands the bare home marker and a home-relative path", () => {
		expect(expandHome("~", home)).toBe(home);
		expect(expandHome("~/src/a.ts", home)).toBe(path.join(home, "src/a.ts"));
	});

	it("leaves another user's home marker and ordinary paths untouched", () => {
		expect(expandHome("~other/x", home)).toBe("~other/x");
		expect(expandHome("/srv/a.ts", home)).toBe("/srv/a.ts");
		expect(expandHome("src/a.ts", home)).toBe("src/a.ts");
	});

	it("expands ~/ to the home directory without a trailing separator", () => {
		expect(expandHome("~/", home)).toBe(home);
	});
});

describe("resolvePath", () => {
	it("keeps an empty input empty instead of resolving it to the base", () => {
		expect(resolvePath("", home)).toBe("");
	});

	it("normalizes an absolute path and leaves the base out", () => {
		expect(resolvePath("/srv/../data/a.ts", home)).toBe("/data/a.ts");
	});

	it("resolves a relative path against the base", () => {
		expect(resolvePath("src/../a.ts", "/base")).toBe("/base/a.ts");
		expect(resolvePath("../a.ts", "/base/sub")).toBe("/base/a.ts");
	});
});

describe("resolveUserPath", () => {
	it("expands ~ before resolving, so it needs no base", () => {
		expect(resolveUserPath("~", undefined, home)).toBe(home);
		expect(resolveUserPath("~/a.ts", undefined, home)).toBe(
			path.join(home, "a.ts"),
		);
	});

	it("normalizes an absolute path", () => {
		expect(resolveUserPath("/srv/../a.ts", undefined, home)).toBe("/a.ts");
	});

	it("resolves a relative path against the base", () => {
		expect(resolveUserPath("src/a.ts", "/base", home)).toBe(
			path.join("/base", "src/a.ts"),
		);
	});

	it("throws when a relative path has no usable base", () => {
		expect(() => resolveUserPath("src/a.ts", undefined, home)).toThrow(
			/baseDir is required/,
		);
		// edge case: an empty base is no base, even though the parameter is present.
		expect(() => resolveUserPath("src/a.ts", "", home)).toThrow(
			/baseDir is required/,
		);
	});
});

describe("isPathWithin", () => {
	it("accepts the directory itself and a path below it", () => {
		expect(isPathWithin("/srv/data", "/srv/data")).toBe(true);
		expect(isPathWithin("/srv/data/a.ts", "/srv/data")).toBe(true);
		expect(
			isPathWithin(path.join("/srv/data", "nested", "a.ts"), "/srv/data"),
		).toBe(true);
	});

	it("rejects a sibling whose name only shares the prefix", () => {
		expect(isPathWithin("/srv/data-other/a.ts", "/srv/data")).toBe(false);
		expect(isPathWithin("/srv/datax", "/srv/data")).toBe(false);
	});

	it("rejects an unrelated path", () => {
		expect(isPathWithin("/etc/passwd", "/srv/data")).toBe(false);
	});

	it("treats every path as within the filesystem root", () => {
		expect(isPathWithin("/etc/passwd", path.parse("/").root)).toBe(true);
	});
});

describe("formatDisplayPath", () => {
	it("renders the home directory as a bare tilde", () => {
		expect(formatDisplayPath(home, home)).toBe("~");
	});

	it("renders a path under home with a tilde prefix", () => {
		expect(formatDisplayPath(path.join(home, "src/a.ts"), home)).toBe(
			path.join("~", "src", "a.ts"),
		);
	});

	it("leaves a path outside home absolute", () => {
		expect(formatDisplayPath("/etc/passwd", home)).toBe("/etc/passwd");
		expect(formatDisplayPath("/home/other/a.ts", home)).toBe(
			"/home/other/a.ts",
		);
	});
});
