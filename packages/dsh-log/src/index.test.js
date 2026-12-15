import assert from "node:assert/strict";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import test, { mock } from "node:test";
import {
	apply,
	createFileWriter,
	expandHome,
	formatMessage,
	name,
} from "./index.ts";

test("log plugin metadata", () => {
	assert.equal(name, "file-log");
});

test("formatMessage formats timestamp, level, name and variadic arguments", () => {
	assert.equal(
		formatMessage({
			ts: 1775808000000,
			type: "warn",
			level: 2,
			name: "test-logger",
			args: ["Value is %d for %s", 42, "item"],
		}),
		"2026-04-10T08:00:00.000Z [WARN ] [test-logger] Value is 42 for item\n",
	);
});

test("apply registers one exporter per output and routes by levels", (t) => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const auditFile = path.join(tmpDir, "nested", "audit.log");
	const stdout = t.mock.method(process.stdout, "write", () => true);
	const exporters = [];
	const ctx = { logger: { exporter: (e) => exporters.push(e) } };

	try {
		apply(ctx, {
			outputs: [
				{ target: "stdout", levels: { default: 2, audit: -1 } },
				{
					target: "file",
					filePath: auditFile,
					levels: { default: -1, audit: 2 },
					maxSize: 0,
					maxFiles: 5,
				},
			],
		});
		assert.deepEqual(
			exporters.map((e) => e.levels),
			[
				{ default: 2, audit: -1 },
				{ default: -1, audit: 2 },
			],
		);

		const message = (loggerName) => ({
			ts: 1775808000000,
			type: "info",
			level: 2,
			name: loggerName,
			args: ["hello"],
		});
		// Cordis applies exporter.levels before export(); mimic that filter here.
		const dispatch = (m) => {
			for (const e of exporters) {
				const target = e.levels[m.name] ?? e.levels.default;
				if (target >= m.level) e.export(m);
			}
		};
		dispatch(message("core"));
		dispatch(message("audit"));

		assert.deepEqual(
			stdout.mock.calls.map((c) => c.arguments[0]),
			["2026-04-10T08:00:00.000Z [INFO ] [core] hello\n"],
		);
		assert.equal(
			readFileSync(auditFile, "utf8"),
			"2026-04-10T08:00:00.000Z [INFO ] [audit] hello\n",
		);
	} finally {
		mock.restoreAll();
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter creates directory and appends to file", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "nested", "test-log.txt");

	try {
		const writer = createFileWriter(logFile, { maxBytes: 0, maxFiles: 5 });
		writer("first line\n");
		writer("second line\n");
		assert.equal(readFileSync(logFile, "utf8"), "first line\nsecond line\n");
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter rotates before a write that would exceed maxBytes", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "dsh.log");

	try {
		const writer = createFileWriter(logFile, { maxBytes: 20, maxFiles: 3 });
		writer("aaaaaaaaaa\n"); // 11 bytes
		writer("bbbbbbbbbb\n"); // 11 + 11 > 20 → rotate first
		assert.equal(readFileSync(`${logFile}.1`, "utf8"), "aaaaaaaaaa\n");
		assert.equal(readFileSync(logFile, "utf8"), "bbbbbbbbbb\n");
		assert.equal(existsSync(`${logFile}.2`), false);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter keeps at most maxFiles backups, dropping the oldest", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "dsh.log");

	try {
		const writer = createFileWriter(logFile, { maxBytes: 8, maxFiles: 2 });
		writer("1111111\n"); // 8 bytes
		writer("2222222\n");
		writer("3333333\n");
		writer("4444444\n");
		assert.equal(readFileSync(logFile, "utf8"), "4444444\n");
		assert.equal(readFileSync(`${logFile}.1`, "utf8"), "3333333\n");
		assert.equal(readFileSync(`${logFile}.2`, "utf8"), "2222222\n");
		assert.equal(existsSync(`${logFile}.3`), false);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter counts an existing file toward maxBytes after a restart", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "dsh.log");

	try {
		writeFileSync(logFile, "x".repeat(15));
		const writer = createFileWriter(logFile, { maxBytes: 20, maxFiles: 2 });
		writer("0123456789"); // 15 + 10 > 20 → rotate
		assert.equal(readFileSync(`${logFile}.1`, "utf8"), "x".repeat(15));
		assert.equal(readFileSync(logFile, "utf8"), "0123456789");
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter never rotates when maxBytes is 0", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "dsh.log");

	try {
		const writer = createFileWriter(logFile, { maxBytes: 0, maxFiles: 1 });
		for (let index = 0; index < 50; index++) writer("line of text\n");
		assert.equal(existsSync(`${logFile}.1`), false);
		assert.equal(readFileSync(logFile, "utf8"), "line of text\n".repeat(50));
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("createFileWriter writes an oversized record to a fresh file instead of rotating forever", () => {
	const tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
	const logFile = path.join(tmpDir, "dsh.log");

	try {
		const writer = createFileWriter(logFile, { maxBytes: 5, maxFiles: 2 });
		writer("ab\n");
		writer("this record is longer than maxBytes\n");
		assert.equal(readFileSync(`${logFile}.1`, "utf8"), "ab\n");
		assert.equal(
			readFileSync(logFile, "utf8"),
			"this record is longer than maxBytes\n",
		);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("expandHome expands a leading ~ only", () => {
	assert.equal(expandHome("~/a/b.log"), path.join(homedir(), "a/b.log"));
	assert.equal(expandHome("~"), homedir());
	assert.equal(expandHome("/x/~/y"), "/x/~/y");
	assert.equal(expandHome("~user/y"), "~user/y");
});
