import { describe, expect, it } from "vitest";
import { SCRATCH_ROOT, scratchDirectory } from "./scratch.ts";

describe("SCRATCH_ROOT", () => {
	it("is the workspace-relative scratch tree", () => {
		expect(SCRATCH_ROOT).toBe(".agents/scratch");
	});
});

describe("scratchDirectory", () => {
	it("joins a relative root without a leading separator", () => {
		expect(scratchDirectory(SCRATCH_ROOT, "s1")).toBe(".agents/scratch/s1");
	});

	it("joins an absolute root with one separator either way", () => {
		expect(scratchDirectory("/tmp/ws/.agents/scratch", "s1")).toBe(
			"/tmp/ws/.agents/scratch/s1",
		);
		expect(scratchDirectory("/tmp/ws/.agents/scratch/", "s1")).toBe(
			"/tmp/ws/.agents/scratch/s1",
		);
	});

	it("refuses an id that is not one path segment", () => {
		for (const id of ["", ".", "..", "foo/bar", "/absolute", "a\\b"]) {
			expect(scratchDirectory(SCRATCH_ROOT, id)).toBeUndefined();
		}
	});
});
