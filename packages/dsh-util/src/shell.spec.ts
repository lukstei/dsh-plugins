import { describe, expect, it } from "vitest";
import {
	joinShellArgv,
	quoteShellScript,
	tokenizeCommand,
	tokenizeRange,
} from "./shell.ts";

describe("tokenizeRange", () => {
	it("splits on whitespace and removes quotes", () => {
		const command = "git commit -m 'a b'";
		expect(tokenizeRange(command, 0, command.length)).toEqual([
			{ value: "git", quoted: false, start: 0 },
			{ value: "commit", quoted: false, start: 4 },
			{ value: "-m", quoted: false, start: 11 },
			{ value: "a b", quoted: true, start: 14 },
		]);
	});

	it("joins adjacent quoted and unquoted segments into one token", () => {
		expect(tokenizeRange('a"b c"d', 0, 7)).toEqual([
			{ value: "ab cd", quoted: true, start: 0 },
		]);
	});

	it("keeps a quoted empty string as a token", () => {
		expect(tokenizeRange("''", 0, 2)).toEqual([
			{ value: "", quoted: true, start: 0 },
		]);
	});

	it("honours the requested range and skips its leading whitespace", () => {
		expect(tokenizeRange("one two three", 4, 13)).toEqual([
			{ value: "two", quoted: false, start: 4 },
			{ value: "three", quoted: false, start: 8 },
		]);
		expect(tokenizeRange("one two", 7, 7)).toEqual([]);
	});

	it("escapes the next character outside quotes", () => {
		expect(tokenizeRange("a\\ b", 0, 4)).toEqual([
			{ value: "a b", quoted: false, start: 0 },
		]);
	});

	it("lets a backslash escape only a quote inside double quotes", () => {
		expect(tokenizeRange('"a\\"b"', 0, 6)).toEqual([
			{ value: 'a"b', quoted: true, start: 0 },
		]);
		expect(tokenizeRange('"a\\nb"', 0, 6)).toEqual([
			{ value: "a\\nb", quoted: true, start: 0 },
		]);
	});

	it("consumes an unterminated quote up to the range end", () => {
		// edge case: a restored or truncated command line may end inside a quote.
		expect(tokenizeRange("echo 'open", 0, 10)).toEqual([
			{ value: "echo", quoted: false, start: 0 },
			{ value: "open", quoted: true, start: 5 },
		]);
		expect(tokenizeRange('echo "open', 0, 10)).toEqual([
			{ value: "echo", quoted: false, start: 0 },
			{ value: "open", quoted: true, start: 5 },
		]);
	});
});

describe("tokenizeCommand", () => {
	it("strips leading environment assignments", () => {
		expect(tokenizeCommand("PAGER=cat GIT_PAGER='less -R' git log")).toEqual([
			"git",
			"log",
		]);
	});

	it("keeps an assignment after the command word", () => {
		expect(tokenizeCommand("env A=1")).toEqual(["env", "A=1"]);
	});

	it("does not mistake a flag containing = for an assignment", () => {
		expect(tokenizeCommand("-Dx=y build")).toEqual(["-Dx=y", "build"]);
	});

	it("strips an rtk or rtk proxy wrapper", () => {
		expect(tokenizeCommand("rtk ls -la")).toEqual(["ls", "-la"]);
		expect(tokenizeCommand("rtk proxy git status")).toEqual(["git", "status"]);
	});

	it("strips rtk only as the first token", () => {
		expect(tokenizeCommand("git rtk status")).toEqual(["git", "rtk", "status"]);
	});

	it("returns no tokens for an empty or whitespace-only command", () => {
		expect(tokenizeCommand("")).toEqual([]);
		expect(tokenizeCommand("   ")).toEqual([]);
	});
});

describe("joinShellArgv", () => {
	it("leaves safe arguments unquoted", () => {
		expect(joinShellArgv(["git", "log", "--oneline", "src/a.ts:12"])).toBe(
			"git log --oneline src/a.ts:12",
		);
	});

	it("quotes arguments with spaces, quotes or special characters", () => {
		expect(joinShellArgv(["echo", "a b"])).toBe("echo 'a b'");
		expect(joinShellArgv(["echo", "it's"])).toBe("echo 'it'\\''s'");
		expect(joinShellArgv(["echo", "$HOME"])).toBe("echo '$HOME'");
	});

	it("quotes an empty argument and a home-relative path", () => {
		expect(joinShellArgv(["printf", "", "~/a"])).toBe("printf '' '~/a'");
	});
});

describe("quoteShellScript", () => {
	it("wraps the script in single quotes", () => {
		expect(quoteShellScript("cd app && pnpm test")).toBe(
			"'cd app && pnpm test'",
		);
	});

	it("escapes embedded single quotes", () => {
		expect(quoteShellScript("echo 'hi'")).toBe("'echo '\\''hi'\\'''");
	});
});
