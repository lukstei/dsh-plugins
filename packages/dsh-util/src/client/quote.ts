/**
 * Translates a DOM selection into a quote and inserts it into the composer. `quoteOf`
 * is the one place that maps rows to file lines; plugins bundle separately, so the
 * cross-bundle contract is the `data-quote` and optional `data-quote-path` attributes.
 */
import type { InputActions } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { writeClipboard } from "@deepseek-ai/dsh-client-ui-primitives";
import { relativePathUnder } from "@deepseek-ai/dsh-util-workspace-path";
import {
	CODE_BLOCK_SELECTOR,
	CODE_GUTTER_WIDTH_VARIABLE,
	CODE_LINE_SELECTOR,
	FILE_LINE_ATTRIBUTE,
	QUOTE_PATH_ATTRIBUTE,
	QUOTE_SOURCE_ATTRIBUTE,
} from "../hack/chat-dom.ts";
import { getSelectedLineSpan } from "./useSelectionQuote.ts";

/** What a quotable area contains; the cross-bundle contract is `data-quote` plus optional `data-quote-path`. */
export type SourceKind = "markdown" | "code" | "diff";

/** A quote to insert: the selected text and, in a file view, where it came from. */
export interface Quote {
	text: string;
	source?: { path: string; lines?: string };
}

/** Workspace-relative when the file is inside `cwd`, else the path as given. */
export function displayQuotePath(
	cwd: string | undefined,
	path: string,
): string {
	if (cwd === undefined) return path;
	// edge case: relativePathUnder only takes `/`-separated paths
	return relativePathUnder(cwd, path.replace(/\\/g, "/")) ?? path;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

const label = (first: number, last: number) =>
	first === last ? String(first) : `${first}–${last}`;

/** The file line each diff row stands for (old-file for removals); null for rows that are no file content. */
export function diffRowLines(
	rows: Iterable<Element>,
): ({ kind: "add" | "del" | "context"; line: number } | null)[] {
	let oldLine = 0;
	let newLine = 0;
	let inHunk = false;
	return Array.from(rows, (row) => {
		const text = row.textContent ?? "";
		const hunk = HUNK.exec(text);
		if (hunk !== null) {
			oldLine = Number(hunk[1]);
			newLine = Number(hunk[2]);
			inHunk = true;
			return null;
		}
		// edge case: "\ No newline at end of file" is not a line of either file
		if (!inHunk || text.startsWith("\\")) return null;
		if (text.startsWith("-")) return { kind: "del", line: oldLine++ };
		if (text.startsWith("+")) return { kind: "add", line: newLine++ };
		oldLine++;
		return { kind: "context", line: newLine++ };
	});
}

/** Puts each row's file line on the row, for the gutter to show instead of the row count. */
export function numberDiffRows(root: Element): void {
	const rows = [...root.querySelectorAll(CODE_LINE_SELECTOR)];
	let digits = 2;
	for (const [index, found] of diffRowLines(rows).entries()) {
		if (found === null) {
			// edge case: rows are reused when the diff changes
			rows[index].removeAttribute(FILE_LINE_ATTRIBUTE);
			continue;
		}
		rows[index].setAttribute(FILE_LINE_ATTRIBUTE, String(found.line));
		digits = Math.max(digits, String(found.line).length);
	}
	// upstream sizes the gutter for the row count, which can be shorter than a file line
	root
		.querySelector<HTMLElement>(CODE_BLOCK_SELECTOR)
		?.style.setProperty(CODE_GUTTER_WIDTH_VARIABLE, `${digits}ch`);
}

/**
 * The one place that decides where a picked range comes from.
 * `cwd` is the folder of the session receiving the quote, not of the view.
 */
export function quoteOf(
	range: Range,
	text: string,
	cwd: string | undefined,
): Quote {
	const node = range.startContainer;
	const element = node instanceof Element ? node : node.parentElement;
	const root =
		element === null ? null : element.closest(`[${QUOTE_SOURCE_ATTRIBUTE}]`);
	if (!(root instanceof HTMLElement)) return { text };
	const kind = root.getAttribute(QUOTE_SOURCE_ATTRIBUTE);
	const quotePath = root.getAttribute(QUOTE_PATH_ATTRIBUTE);
	if (quotePath === null) {
		if (kind === "markdown") return { text };
		throw new Error("quote source without a path");
	}
	const path = displayQuotePath(cwd, quotePath);
	const span = kind === "markdown" ? null : getSelectedLineSpan(root, range);
	if (span === null) return { text, source: { path } };
	if (kind !== "diff")
		return { text, source: { path, lines: label(span.min, span.max) } };

	const picked = diffRowLines(root.querySelectorAll(CODE_LINE_SELECTOR)).slice(
		span.min - 1,
		span.max,
	);
	const current: number[] = [];
	const removed: number[] = [];
	for (const row of picked) {
		if (row !== null) (row.kind === "del" ? removed : current).push(row.line);
	}
	const spanOf = (found: number[]) => label(found[0], found[found.length - 1]);
	return {
		// the marker column only carries meaning when the pick shows a change
		text: picked.every((row) => row?.kind === "context")
			? text.replace(/^ /gm, "")
			: text,
		source: {
			path,
			lines:
				current.length > 0
					? spanOf(current)
					: removed.length > 0
						? `old ${spanOf(removed)}`
						: undefined,
		},
	};
}

/**
 * The same quote in its two insertion forms: chip text for the composer's quote chip,
 * and markdown for plain insertion or the clipboard.
 */
export interface FormattedQuote {
	chipText: string;
	markdownText: string;
}

/**
 * Format a quote for insertion: a bold `path:lines` header above blockquoted text, and
 * a chip form that keeps the header. A trailing newline is dropped from the body so the
 * quote does not end with an empty line.
 */
export function formatQuoteContent({ text, source }: Quote): FormattedQuote {
	const header =
		source === undefined
			? undefined
			: source.lines === undefined
				? `**${source.path}**`
				: `**${source.path}:${source.lines}**`;
	const body = text.replace(/\r?\n$/, "");
	const quoted = header === undefined ? body : `${header}\n${body}`;

	return {
		chipText: header === undefined ? text : `${header}\n${text}`,
		markdownText: `> ${quoted.replace(/\n/g, "\n> ")}\n\n`,
	};
}

/**
 * The composer actions quoting needs, kept structural so this module does not import
 * the composer.
 */
export type QuoteActions = Pick<
	InputActions,
	"insertQuote" | "insertText" | "captureInsertion" | "persistDraft"
>;

/**
 * Inserts an already formatted quote into the composer as a chip (markdown text
 * as fallback), or copies the markdown to the clipboard.
 */
function insertFormattedQuote(
	{ chipText, markdownText }: FormattedQuote,
	inputActions?: QuoteActions,
): void {
	let inserted = false;
	if (inputActions) {
		let addedNewline = false;
		try {
			const span = inputActions.captureInsertion();
			if (span.end > 0) {
				addedNewline = Boolean(
					inputActions.insertText("\n", {
						...span,
						start: span.end,
					}),
				);
			}
			inserted = Boolean(inputActions.insertQuote(chipText));
			if (inserted) {
				inputActions.persistDraft();
			}
		} catch {
			inserted = false;
		}

		if (!inserted) {
			try {
				const span = inputActions.captureInsertion();
				const text =
					!addedNewline && span.end > 0 ? `\n${markdownText}` : markdownText;
				const ok = Boolean(
					inputActions.insertText(text, {
						...span,
						start: span.end,
					}),
				);
				if (ok) {
					inputActions.persistDraft();
					inserted = true;
				}
			} catch {
				inserted = false;
			}
		}
	}

	if (!inserted) {
		void writeClipboard(markdownText);
	}
}

/** Inserts a quote into the composer, or copies it to the clipboard. */
export function quoteToComposer(
	quote: Quote,
	inputActions?: QuoteActions,
): void {
	insertFormattedQuote(formatQuoteContent(quote), inputActions);
}
