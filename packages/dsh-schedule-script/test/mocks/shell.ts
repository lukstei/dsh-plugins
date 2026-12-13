import { execFile } from "node:child_process";
import type { Context } from "@deepseek-ai/cordis";
import type {
	ShellExecSpec,
	ShellExecutor,
	ShellRunResult,
} from "@deepseek-ai/dsh-shell";

/** Runs commands in a real bash and records each resolved spec. */
export function bashShell(specs: ShellExecSpec[] = []): ShellExecutor {
	const shell = {
		resolve: (request: ShellExecSpec) => request,
		execute: async (spec: ShellExecSpec) => {
			specs.push(spec);
			const result = new Promise<ShellRunResult>((resolve) => {
				const child = execFile(
					"bash",
					["-c", spec.command],
					{ cwd: spec.workdir, timeout: spec.timeoutMs, signal: spec.signal },
					(error, stdout, stderr) => {
						resolve({
							exitCode: child.exitCode,
							signal: child.signalCode,
							timedOut: error !== null && error.killed === true,
							aborted: spec.signal?.aborted === true,
							timeoutMs: spec.timeoutMs,
							stdout: { text: stdout, truncated: false },
							stderr: { text: stderr, truncated: false },
						});
					},
				);
			});
			return { result: () => result };
		},
	};
	// smell: the plugin only calls resolve() and execute().result().
	return shell as unknown as ShellExecutor;
}

export function provideShell(ctx: Context, specs?: ShellExecSpec[]): void {
	ctx.provide("shell", bashShell(specs));
	ctx.provide("sandboxPolicy", {
		resolve: ({ session }: { session: { header: { cwd: string } } }) => ({
			mode: "workspace-write",
			workspaceRoot: session.header.cwd,
		}),
	});
}
