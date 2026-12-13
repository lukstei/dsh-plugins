import { existsSync } from "node:fs";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ShellExecRequest, ShellExecutor } from "@deepseek-ai/dsh-shell";
import { quoteShellScript } from "@lukstei/dsh-util/shell";
import type { ScriptContext, ScriptResult } from "./types.ts";

function resolveRunnerCliPath(): string {
	const direct = fileURLToPath(new URL("./runner-cli.ts", import.meta.url));
	if (existsSync(direct)) return direct;
	const fromDist = fileURLToPath(
		new URL("../src/runner-cli.ts", import.meta.url),
	);
	if (existsSync(fromDist)) return fromDist;
	return direct;
}

const RUNNER_CLI_PATH = resolveRunnerCliPath();

async function readRunnerOutput(
	outputPath: string,
): Promise<
	| { success: true; result: ScriptResult }
	| { success: false; error: string; stack?: string }
	| null
> {
	try {
		const rawOutput = await readFile(outputPath, "utf8");
		return JSON.parse(rawOutput);
	} catch (err: unknown) {
		if (
			typeof err === "object" &&
			err !== null &&
			"code" in err &&
			(err as NodeJS.ErrnoException).code === "ENOENT"
		) {
			return null;
		}
		throw err;
	}
}

/**
 * Runs the script through `ctx.shell`, the executor behind the agent's bash tool, so a
 * scheduled script gets the same sandbox as a command the agent types.
 */
export async function executeScript(
	shell: ShellExecutor,
	sandboxPolicy: ShellExecRequest["sandboxPolicy"],
	scriptPath: string,
	ctx: ScriptContext,
	timeoutMs: number,
	cwd: string,
	signal?: AbortSignal,
): Promise<ScriptResult> {
	// The temp dir is writable under every confined mode except `read-only`.
	await using tmp = await mkdtempDisposable(
		path.join(os.tmpdir(), "dsh-script-"),
	);
	const inputPath = path.join(tmp.path, "input.json");
	const outputPath = path.join(tmp.path, "output.json");

	await writeFile(inputPath, JSON.stringify(ctx), "utf8");

	// The result travels through a file: a sandbox wrapper may redact or shorten stdout.
	const command = [
		process.execPath,
		RUNNER_CLI_PATH,
		scriptPath,
		inputPath,
		outputPath,
	]
		.map(quoteShellScript)
		.join(" ");
	const execution = await shell.execute(
		shell.resolve({
			command,
			workdir: cwd,
			timeoutMs,
			signal,
			sandboxPolicy,
		}),
	);
	const run = await execution.result();
	signal?.throwIfAborted();
	if (run.timedOut) {
		throw new Error(
			`Script execution timed out after ${run.timeoutMs}ms: ${scriptPath}`,
		);
	}

	const output = await readRunnerOutput(outputPath);
	if (output === null) {
		throw new Error(
			`Runner produced no output (exit code ${run.exitCode}): ${run.stderr.text.trim()}`,
		);
	}
	if (!output.success) {
		const error = new Error(output.error);
		if (output.stack) error.stack = output.stack;
		throw error;
	}
	return output.result;
}
