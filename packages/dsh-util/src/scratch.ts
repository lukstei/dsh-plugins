/**
 * The scratch tree every plugin agrees on. Pure strings with no `node:path`, so a
 * client bundle can name a session's scratch directory as a workspace-relative path.
 */

/** Workspace-relative scratch tree; every plugin that reads or writes scratch files names it. */
export const SCRATCH_ROOT = ".agents/scratch";

/**
 * One session's directory below `root` — the base scratch root, relative or absolute.
 *
 * Returned with `/` separators so a workspace-relative result stays addressable from the
 * client, and `undefined` when `sessionId` is not a single path segment: a caller may have
 * resolved `root` from a value it does not own, and a joined `..` would escape it.
 */
export function scratchDirectory(
	root: string,
	sessionId: string,
): string | undefined {
	if (
		sessionId === "" ||
		sessionId === "." ||
		sessionId === ".." ||
		sessionId.includes("/") ||
		sessionId.includes("\\")
	) {
		return undefined;
	}
	return `${root.replace(/\/+$/, "")}/${sessionId}`;
}
