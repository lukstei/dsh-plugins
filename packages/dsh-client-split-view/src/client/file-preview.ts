/**
 * Purpose: Classify a workspace file path for the split pane's inline preview.
 * Contract:
 * - Inputs: one workspace file path in POSIX or Windows spelling.
 * - Outputs: preview kind, displayable image MIME type, normalized line ranges, and file overlays.
 * - Errors: never throws; unknown extensions classify as plain text.
 */
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	isAbsoluteWorkspacePath,
	workspaceTitleOf,
} from "@deepseek-ai/dsh-util-workspace-path";

const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set([
	"md",
	"markdown",
	"mdx",
]);

const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
};

/**
 * Purpose: Read the lowercased extension from a path's final segment.
 * Contract:
 * - Inputs: one POSIX or Windows path.
 * - Outputs: extension without the dot; empty for dotfiles, bare names, and trailing separators.
 * - Errors: never throws.
 * @internal
 */
export function extensionOf(path: string): string {
	const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
	const name = path.slice(separator + 1);
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/**
 * Purpose: Map one path to a displayable image MIME type.
 * Contract:
 * - Inputs: one POSIX or Windows path.
 * - Outputs: the MIME type for known image extensions, otherwise `undefined`.
 * - Errors: never throws.
 */
export function imageMimeTypeOf(path: string): string | undefined {
	return IMAGE_MIME_TYPES[extensionOf(path)];
}

/** How the pane previews one file: rendered Markdown, an image, or plain text. */
export type PreviewKind = "markdown" | "image" | "text";

/**
 * Purpose: Classify one path into the pane preview strategy.
 * Contract:
 * - Inputs: one POSIX or Windows path.
 * - Outputs: `markdown` for Markdown documents, `image` for displayable images, otherwise `text`.
 * - Errors: never throws.
 */
export function previewKindOf(path: string): PreviewKind {
	const extension = extensionOf(path);
	if (MARKDOWN_EXTENSIONS.has(extension)) return "markdown";
	if (IMAGE_MIME_TYPES[extension] !== undefined) return "image";
	return "text";
}

/**
 * Normalize an optional 1-based line (and optional inclusive end line > line)
 * into safe positive integers.
 */
export function normalizeLineRange(
	line: unknown,
	endLine?: unknown,
): { line?: number; endLine?: number } {
	if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) {
		return {};
	}
	if (
		typeof endLine === "number" &&
		Number.isSafeInteger(endLine) &&
		endLine > line
	) {
		return { line, endLine };
	}
	return { line };
}

/** Build a normalized `file` overlay payload with derived title, optional full path, and line range. */
export function buildFileOverlay(input: {
	address: string;
	ownerSessionId: SessionId;
	path: string;
	fullPath?: string;
	line?: unknown;
	endLine?: unknown;
}): {
	address: string;
	ownerSessionId: SessionId;
	path: string;
	title: string;
	fullPath?: string;
	line?: number;
	endLine?: number;
} {
	const fullPath =
		input.fullPath ??
		(isAbsoluteWorkspacePath(input.path) ? input.path : undefined);
	return {
		address: input.address,
		ownerSessionId: input.ownerSessionId,
		path: input.path,
		title: workspaceTitleOf(input.path) || "File",
		...(fullPath !== undefined ? { fullPath } : undefined),
		...normalizeLineRange(input.line, input.endLine),
	};
}

function hasControlCharacters(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code < 32 || code === 127) return true;
	}
	return false;
}

/**
 * Parse a `file://` URL into a decoded local/UNC path and optional 1-based line range.
 * Supports `#L12`, `#L12-L34`, and trailing `:12` / `:12:4` / `:12-34` line suffixes.
 */
export function parseFileUri(
	href: string,
): { path: string; line?: number; endLine?: number } | undefined {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return undefined;
	}
	if (url.protocol !== "file:" || url.search !== "") return undefined;
	let path: string;
	try {
		path = decodeURIComponent(url.pathname);
	} catch {
		return undefined;
	}
	if (hasControlCharacters(path)) return undefined;
	const host = url.hostname;
	if (host !== "" && host.toLowerCase() !== "localhost") {
		path = `//${host}${path}`;
	} else if (/^\/[A-Za-z]:\//.test(path)) {
		path = path.slice(1);
	}
	if (path === "" || path === "/") return undefined;
	const hashMatch =
		url.hash === "" ? null : /^#L(\d+)(?:-L(\d+))?$/.exec(url.hash);
	const suffixMatch =
		url.hash === "" ? /:(\d+)(?::\d+|-(\d+))?$/.exec(path) : null;
	if (suffixMatch !== null) {
		const stripped = path.slice(0, -suffixMatch[0].length);
		if (stripped === "" || stripped === "/") return undefined;
		path = stripped;
	}
	const match = hashMatch ?? suffixMatch;
	if (match === null) return { path };
	const line = Number(match[1]);
	const end = match[2] === undefined ? undefined : Number(match[2]);
	if (end !== undefined && (!Number.isSafeInteger(end) || end < line)) {
		return { path };
	}
	return { path, ...normalizeLineRange(line, end) };
}
