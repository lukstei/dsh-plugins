import {
	appendFileSync,
	mkdirSync,
	renameSync,
	rmSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { format } from "node:util";
import type { Context, Exporter, Message } from "@deepseek-ai/cordis";
import Schema from "@deepseek-ai/schemastery";

export const name = "file-log";

export type LogMessage = Message;

const DEFAULT_MAX_SIZE = 10 * 1024 * 1024;
const DEFAULT_MAX_FILES = 5;

export type Output = {
	/** Cordis per-logger minimum severity; -1 silences a logger. */
	levels: Record<string, number>;
} & (
	| { target: "stdout" }
	| {
			target: "file";
			filePath: string;
			/** Rotate before a write that would exceed this many bytes; 0 disables rotation. */
			maxSize: number;
			/** Rotated backups kept as `<filePath>.1` … `<filePath>.<maxFiles>`. */
			maxFiles: number;
	  }
);

export interface Config {
	outputs: Output[];
}

const levels = Schema.dict(Schema.number()).description(
	"Log severity per logger name; `default` is the catch-all, -1 silences.",
);

export const Config: Schema<Config> = Schema.object({
	outputs: Schema.array(
		Schema.union([
			Schema.object({
				target: Schema.const("stdout").required(),
				levels: levels.required(),
			}),
			Schema.object({
				target: Schema.const("file").required(),
				filePath: Schema.string()
					.required()
					.description("Log file path; a leading `~` expands to home."),
				levels: levels.required(),
				maxSize: Schema.number()
					.default(DEFAULT_MAX_SIZE)
					.description(
						"Rotate before a write that would exceed this many bytes; 0 disables rotation.",
					),
				maxFiles: Schema.number()
					.default(DEFAULT_MAX_FILES)
					.min(1)
					.description("Rotated backups to keep as `<file>.1` … `<file>.N`."),
			}),
		]),
	).description("Destinations; each receives the loggers its levels admit."),
});

export function formatMessage(message: LogMessage): string {
	const ts = new Date(message.ts).toISOString();
	const type = String(message.type).toUpperCase().padEnd(5);
	const text = format(...message.args);
	return `${ts} [${type}] [${message.name}] ${text}\n`;
}

export function expandHome(filePath: string): string {
	return filePath === "~" || filePath.startsWith("~/")
		? path.join(homedir(), filePath.slice(1))
		: filePath;
}

export interface RotationOptions {
	/** Rotate before a write that would exceed this many bytes; 0 disables rotation. */
	maxBytes: number;
	/** Rotated backups kept as `<file>.1` … `<file>.<maxFiles>`. */
	maxFiles: number;
}

function sizeOf(filePath: string): number {
	const stat = statSync(filePath, { throwIfNoEntry: false });
	return stat === undefined ? 0 : stat.size;
}

function renameIfPresent(from: string, to: string): void {
	try {
		renameSync(from, to);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

// Shifts `<file>.N-1` → `<file>.N` … `<file>.1` → `<file>.2`, then the live file
// becomes `<file>.1`. The oldest backup is dropped first, so at most maxFiles remain.
function rotate(filePath: string, maxFiles: number): void {
	rmSync(`${filePath}.${maxFiles}`, { force: true });
	for (let index = maxFiles - 1; index >= 1; index--) {
		renameIfPresent(`${filePath}.${index}`, `${filePath}.${index + 1}`);
	}
	renameIfPresent(filePath, `${filePath}.1`);
}

export function createFileWriter(
	rawPath: string,
	rotation: RotationOptions,
): (content: string) => void {
	const filePath = expandHome(rawPath);
	let dirEnsured = false;
	// edge case: the size is read from disk on the first write, so an existing file
	// keeps its size across restarts and rotation happens on time.
	let size: number | undefined;

	return (content: string) => {
		try {
			if (!dirEnsured) {
				mkdirSync(path.dirname(filePath), { recursive: true });
				dirEnsured = true;
			}
			const bytes = Buffer.byteLength(content, "utf8");
			size ??= sizeOf(filePath);
			// edge case: a single record larger than maxBytes is written to a fresh file
			// instead of rotating forever.
			if (
				rotation.maxBytes > 0 &&
				size > 0 &&
				size + bytes > rotation.maxBytes
			) {
				try {
					rotate(filePath, rotation.maxFiles);
				} catch {
					// edge case: a failed rotation must not stop logging; the next write re-stats the file
				}
				size = sizeOf(filePath);
			}
			appendFileSync(filePath, content, "utf8");
			size += bytes;
		} catch {
			// edge case: disk write failures must not throw or cause recursive logger crashes
		}
	};
}

export function apply(ctx: Context, config: Config): void {
	for (const output of config.outputs) {
		const write =
			output.target === "stdout"
				? (line: string) => process.stdout.write(line)
				: createFileWriter(output.filePath, {
						maxBytes: output.maxSize,
						maxFiles: output.maxFiles,
					});
		const exporter: Exporter = {
			colors: false,
			levels: output.levels,
			export: (message) => write(formatMessage(message)),
		};
		ctx.logger.exporter(exporter);
	}
}
