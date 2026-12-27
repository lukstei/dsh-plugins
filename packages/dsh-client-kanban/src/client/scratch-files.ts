/**
 * Scratch-directory browsing for the Kanban session toolbar: the handoff chain,
 * the scratch path of one session, and one session's file walk over the
 * workspace-files Remote.
 */
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceDirectoryListing } from "@deepseek-ai/dsh-api-workspace-files/types";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
import {
	resolveWorkingDirectory,
	resolveWorkspacePath,
} from "@deepseek-ai/dsh-util-workspace-path";
import { SCRATCH_ROOT, scratchDirectory } from "@lukstei/dsh-util/scratch";
import { handoffParentOf } from "./store.ts";

/** Directory levels below the session scratch directory the walk enters. */
const MAX_DEPTH = 4;
/** Files one session group lists before it reports the rest as omitted. */
const MAX_FILES = 100;

/** One file below a session's scratch directory. */
export interface ScratchFile {
	/** Absolute path on the owning session's working directory, usable as a file address and listing path. */
	readonly path: string;
	/** Path below the session's scratch directory, for the menu row. */
	readonly displayPath: string;
	readonly name: string;
}

/** One session of the handoff chain, the shown session first. */
export interface ScratchChainEntry {
	readonly sessionId: SessionId;
	/** 0 for the shown session, 1 for its handoff parent, and so on. */
	readonly depth: number;
}

/** The directory fields one session list row carries. */
export interface SessionWorkspaceSummary {
	readonly cwd?: string;
	readonly projectionValues?: unknown;
}

/** One session's scratch listing outcome. */
export type ScratchLoad =
	| {
			readonly status: "ready";
			readonly files: readonly ScratchFile[];
			readonly truncated: boolean;
	  }
	| { readonly status: "missing" }
	| { readonly status: "failed"; readonly message: string };

/** One resolved session group of the menu. */
export type ScratchSessionGroup = ScratchChainEntry & ScratchLoad;

/** Lists one workspace directory; the owning session is bound at the call site. */
export type ListScratchDirectory = (
	path: string,
	signal: AbortSignal,
) => Promise<RemoteResult<WorkspaceDirectoryListing>>;

/**
 * Purpose: Resolve the handoff chain that owns the shown session's scratch files.
 * Contract:
 * - Inputs: The client session list and the shown session id.
 * - Outputs: The shown session first, then each `handoffParent`, stopping at a
 *   missing summary, a session without a parent, or a cycle.
 * - Throws / Errors: Never throws.
 */
export function handoffChain(
	list: SessionListState,
	id: SessionId,
): readonly ScratchChainEntry[] {
	const chain: ScratchChainEntry[] = [];
	const seen = new Set<SessionId>();
	let cursor: SessionId | undefined = id;
	while (cursor !== undefined && !seen.has(cursor)) {
		seen.add(cursor);
		const summary: SessionSummary | undefined = list.byId[cursor];
		if (summary === undefined) break;
		chain.push({
			sessionId: cursor,
			depth: chain.length,
		});
		cursor = handoffParentOf(summary);
	}
	return chain;
}

/**
 * Purpose: Read the workspace directory recorded for one listed session.
 * Contract:
 * - Inputs: The session list row, or undefined when the row is absent.
 * - Outputs: Its projected `workingDirectory` when that is a string, otherwise
 *   the row's recorded project directory.
 * - Throws / Errors: Never throws.
 */
export function sessionWorkspaceDirectory(
	summary: SessionWorkspaceSummary | undefined,
): string | undefined {
	if (summary === undefined) return undefined;
	// upstream `listedWorkingDirectory` cannot be used here: the published
	// `@deepseek-ai/dsh-working-directory/types` declaration drops its import of
	// `@deepseek-ai/dsh-session-projection/types`, so TypeScript does not merge
	// `workingDirectory` into the summary projection value type.
	const values: unknown = summary.projectionValues;
	const projected: unknown =
		typeof values === "object" && values !== null
			? Reflect.get(values, "workingDirectory")
			: undefined;
	return resolveWorkingDirectory(projected, summary.cwd);
}

/**
 * Purpose: List every file below one session's scratch directory.
 * Contract:
 * - Inputs: The owning session, its absolute workspace directory, a directory
 *   lister bound to that session, and a cancellation signal forwarded to every
 *   read.
 * - Outputs: The sorted files (depth-first, path order), `truncated` when the
 *   depth or file cap left some out, `missing` when the session has no scratch
 *   directory (a nested directory removed between listing and read is skipped),
 *   `failed` when the workspace directory is unknown, and `failed` with the
 *   Remote's code and message on any other read failure.
 * - Throws / Errors: Never throws; read failures become the `failed` outcome.
 */
export async function loadScratchFiles(
	sessionId: SessionId,
	workspaceRoot: string | undefined,
	list: ListScratchDirectory,
	signal: AbortSignal,
): Promise<ScratchLoad> {
	const relativeRoot = scratchDirectory(SCRATCH_ROOT, sessionId);
	// edge case: the id comes from a projection that only checks "is a string", so the
	// shared guard decides; an unsafe id has no addressable directory.
	if (relativeRoot === undefined) return { status: "missing" };
	// edge case: a listed session without a recorded directory has no absolute scratch path
	if (workspaceRoot === undefined || workspaceRoot === "") {
		return {
			status: "failed",
			message: "session workspace directory is unknown",
		};
	}
	const root = resolveWorkspacePath(workspaceRoot, relativeRoot);
	const files: ScratchFile[] = [];
	const queue: Array<{ readonly path: string; readonly depth: number }> = [
		{ path: root, depth: 0 },
	];
	let truncated = false;
	try {
		walk: for (let index = 0; index < queue.length; index += 1) {
			const directory = queue[index];
			const result = await list(directory.path, signal);
			if (!result.ok) {
				if (result.error.code === "workspace-file/not-found") {
					if (directory.path === root) return { status: "missing" };
					// edge case: a directory removed between listing and read is not a read failure
					continue;
				}
				return {
					status: "failed",
					message: `${result.error.code}: ${result.error.message}`,
				};
			}
			// edge case: the host caps one listing, so entries can be missing before our own caps apply
			truncated ||= result.value.truncated;
			for (const entry of result.value.entries) {
				if (entry.type === "directory") {
					if (directory.depth + 1 > MAX_DEPTH) {
						truncated = true;
						continue;
					}
					queue.push({
						path: `${directory.path}/${entry.name}`,
						depth: directory.depth + 1,
					});
					continue;
				}
				if (entry.type !== "file") continue;
				if (files.length >= MAX_FILES) {
					truncated = true;
					break walk;
				}
				const path = `${directory.path}/${entry.name}`;
				files.push({
					path,
					displayPath: path.slice(root.length + 1),
					name: entry.name,
				});
			}
		}
	} catch (error) {
		return {
			status: "failed",
			message: error instanceof Error ? error.message : String(error),
		};
	}
	files.sort((left, right) =>
		left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
	);
	return { status: "ready", files, truncated };
}
