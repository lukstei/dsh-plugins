import {
	Button,
	CodeBlock,
	languageForPath,
} from "@deepseek-ai/dsh-client-ui-primitives";
import styles from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import { QuoteSource } from "@lukstei/dsh-util/client/QuoteSource.tsx";
import type { QuoteActions } from "@lukstei/dsh-util/client/quote.ts";
import type { ReactNode } from "react";
import type { LazyFileResult } from "./useLazyFile.ts";

export function CodeFileView({
	path,
	code,
	diff = false,
	wrapped,
	result,
	onRetry,
	extra,
	quotePath,
	cwd,
	inputActions,
}: {
	path: string;
	code: string | null;
	diff?: boolean;
	wrapped: boolean;
	result: LazyFileResult<unknown>;
	onRetry: () => void;
	extra?: ReactNode;
	/** Absolute path of the file, for quotes taken from this view. */
	quotePath: string;
	/** Folder of the session `inputActions` belongs to. */
	cwd: string | undefined;
	inputActions?: QuoteActions;
}): ReactNode {
	if (result.status === "loading" || result.status === "idle") {
		return (
			<p className={styles.note} role="status">
				Loading file…
			</p>
		);
	}
	if (result.status === "failed") {
		return (
			<p className={styles.error} role="alert">
				{result.message}{" "}
				<Button size="sm" variant="ghost" onClick={onRetry}>
					Retry
				</Button>
			</p>
		);
	}
	if (code === null) return extra ?? null;

	return (
		<QuoteSource
			className={styles.codeViewWrapper}
			kind={diff ? "diff" : "code"}
			path={quotePath}
			cwd={cwd}
			inputActions={inputActions}
		>
			{extra}
			<CodeBlock
				code={code}
				lang={languageForPath(path)}
				diff={diff}
				lineNumbers={true}
				wrap={wrapped}
				showHeader={false}
				copyLabel="Copy"
				copiedLabel="Copied!"
			/>
		</QuoteSource>
	);
}
