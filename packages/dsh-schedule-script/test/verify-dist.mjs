import assert from "node:assert/strict";
import { mkdir, mkdtempDisposable, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { executeScript } from "@lukstei/dsh-schedule-script";
import { bashShell } from "./mocks/shell.ts";

test("the built executor propagates errors and disposes temporary files", async ({
	mock,
}) => {
	await using scratch = await mkdtempDisposable(
		path.join(os.tmpdir(), "schedule-script-dist-"),
	);
	const executorTmp = path.join(scratch.path, "executor");
	await mkdir(executorTmp);
	mock.method(os, "tmpdir", () => executorTmp);

	const successScript = path.join(scratch.path, "success.ts");
	const failureScript = path.join(scratch.path, "failure.ts");
	await writeFile(
		successScript,
		"export function main() { return { state: { ok: true } }; }",
	);
	await writeFile(
		failureScript,
		'export function main() { throw new Error("scheduled script failed"); }',
	);

	const context = { state: {}, sessionId: "dist-regression" };
	const run = (script) =>
		executeScript(bashShell(), undefined, script, context, 30000, scratch.path);
	const result = await run(successScript);
	assert.deepEqual(result.state, { ok: true });
	assert.deepEqual(await readdir(executorTmp), []);

	await assert.rejects(() => run(failureScript), /scheduled script failed/);
	assert.deepEqual(await readdir(executorTmp), []);
});
