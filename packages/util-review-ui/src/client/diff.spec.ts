import { expect, test } from "vitest";
import { createUnifiedDiff } from "./diff.ts";

test("createUnifiedDiff: creates diff for added file", () => {
	const diff = createUnifiedDiff("test.txt", null, "line 1\nline 2");
	expect(diff).toContain("--- /dev/null");
	expect(diff).toContain("+++ b/test.txt");
	expect(diff).toContain("+line 1");
	expect(diff).toContain("+line 2");
});

test("createUnifiedDiff: creates diff for deleted file", () => {
	const diff = createUnifiedDiff("test.txt", "line 1\nline 2", null);
	expect(diff).toContain("--- a/test.txt");
	expect(diff).toContain("+++ /dev/null");
	expect(diff).toContain("-line 1");
	expect(diff).toContain("-line 2");
});

test("createUnifiedDiff: creates diff for modified file with context", () => {
	const before = "1\n2\n3\n4\n5";
	const after = "1\n2\nchanged\n4\n5";
	const diff = createUnifiedDiff("test.txt", before, after);
	expect(diff).toContain("--- a/test.txt");
	expect(diff).toContain("+++ b/test.txt");
	expect(diff).toContain("-3");
	expect(diff).toContain("+changed");
	expect(diff).toContain(" 1");
	expect(diff).toContain(" 5");
});

test("createUnifiedDiff: returns empty string for identical content", () => {
	const diff = createUnifiedDiff("test.txt", "same", "same");
	expect(diff).toBe("");
});

test("createUnifiedDiff: a final newline adds no row", () => {
	expect([
		createUnifiedDiff("a", null, "x\n"),
		createUnifiedDiff("a", "x\n", null),
		createUnifiedDiff("a", "x\ny\n", "x\nz\n"),
	]).toEqual([
		"--- /dev/null\n+++ b/a\n@@ -0,0 +1,1 @@\n+x",
		"--- a/a\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x",
		"--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n x\n-y\n+z",
	]);
});

test("createUnifiedDiff: a newline-only change stays visible", () => {
	expect(createUnifiedDiff("a", "x", "x\n")).toContain("@@");
});

test("createUnifiedDiff: edits at both ends of a large file stay small hunks", () => {
	const lines = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
	const after = [...lines];
	after[5] = "changed top";
	after.splice(2990, 0, "inserted near end");
	const diff = createUnifiedDiff("big.ts", lines.join("\n"), after.join("\n"));
	const body = diff.split("\n");
	expect(body.filter((l) => l.startsWith("@@"))).toHaveLength(2);
	expect(body.filter((l) => l.startsWith("-line"))).toEqual(["-line 5"]);
	expect(body.filter((l) => l.startsWith("+") && !l.startsWith("+++"))).toEqual(
		["+changed top", "+inserted near end"],
	);
});

test("createUnifiedDiff: hunk header counts match the hunk body", () => {
	const before = Array.from({ length: 200 }, (_, i) => `l${i}`);
	const after = before.filter((_, i) => i % 7 !== 0).concat(["tail"]);
	const diff = createUnifiedDiff("a", before.join("\n"), after.join("\n"));
	const hunks = diff.split(/^(?=@@)/m).slice(1);
	for (const hunk of hunks) {
		const [header, ...rows] = hunk.trimEnd().split("\n");
		const [, oldCount, newCount] = header.match(/-\d+,(\d+) \+\d+,(\d+)/) ?? [];
		expect(rows.filter((r) => r[0] !== "+")).toHaveLength(Number(oldCount));
		expect(rows.filter((r) => r[0] !== "-")).toHaveLength(Number(newCount));
	}
});

test("createUnifiedDiff: a full rewrite falls back to one block", () => {
	const before = Array.from({ length: 2500 }, (_, i) => `a${i}`).join("\n");
	const after = Array.from({ length: 2500 }, (_, i) => `b${i}`).join("\n");
	const diff = createUnifiedDiff("a", before, after);
	expect(diff).toContain("@@ -1,2500 +1,2500 @@");
});
