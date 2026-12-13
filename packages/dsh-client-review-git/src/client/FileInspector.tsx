import type { InputActions } from "@deepseek-ai/dsh-client-ui-conversation/client";
import {
	Button,
	IconNewChatOutlineRegular,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { TypertRemoteNamespace } from "@deepseek-ai/dsh-typert-protocol";
import styles from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import {
	displayQuotePath,
	quoteToComposer,
} from "@lukstei/dsh-util/client/quote.ts";
import type { GitDiffView, GitFileDiff } from "@lukstei/dsh-util/types";
import { type ReactNode, useCallback, useMemo } from "react";
import { createUnifiedDiff } from "../diff.ts";
import { CodeFileView } from "./CodeFileView.tsx";
import { FileList } from "./FileList.tsx";
import { FileReview } from "./FileReview.tsx";
import { useLazyFile } from "./useLazyFile.ts";

export function FileInspector(props: {
	view: GitDiffView;
	api: TypertRemoteNamespace<"workspaceReview">;
	sessionId: string;
	inputActions?: Pick<
		InputActions,
		"insertQuote" | "insertText" | "captureInsertion" | "persistDraft"
	>;
	/** Session folder; quoted paths inside it are relative. */
	cwd: string | undefined;
	isExpanded?: (path: string) => boolean;
	onToggleExpanded?: (path: string, expanded: boolean) => void;
	initialScrollTop?: number;
	onScroll?: (scrollTop: number) => void;
	wrapped: boolean;
	toggleWrap: () => void;
}): ReactNode {
	const { wrapped, toggleWrap } = props;

	return (
		<FileList
			label="Changed file list"
			files={props.view.diffs.map((file) => ({ kind: "diff", ...file }))}
			isExpanded={props.isExpanded}
			onToggleExpanded={props.onToggleExpanded}
			initialScrollTop={props.initialScrollTop}
			onScroll={props.onScroll}
			renderFile={(file, heading, expanded, contentId) => {
				if (file.kind !== "diff")
					throw new Error("Git files require diff metadata");
				return (
					<GitFile
						{...props}
						file={file}
						heading={heading}
						contentId={contentId}
						expanded={expanded}
						wrapped={wrapped}
						toggleWrap={toggleWrap}
					/>
				);
			}}
		/>
	);
}

function GitFile({
	view,
	api,
	sessionId,
	file,
	heading,
	contentId,
	expanded,
	wrapped,
	toggleWrap,
	inputActions,
	cwd,
}: Parameters<typeof FileInspector>[0] & {
	file: GitFileDiff;
	heading: ReactNode;
	contentId: string;
	expanded: boolean;
	wrapped: boolean;
	toggleWrap: () => void;
}) {
	const load = useCallback(
		(signal: AbortSignal) =>
			api.file(sessionId, view.snapshot, file.path, signal),
		[api, sessionId, view.snapshot, file.path],
	);
	const { result, retry } = useLazyFile(load, expanded);
	const contents = result.value;
	const absolutePath = `${view.snapshot.repository}/${file.path}`;

	const patch = useMemo(() => {
		if (contents === null || contents.kind !== "text") return null;
		return createUnifiedDiff(file.path, contents.before, contents.after);
	}, [contents, file.path]);

	return (
		<>
			<FileReview
				heading={heading}
				expanded={expanded}
				wrapped={wrapped}
				toggleWrap={toggleWrap}
				actions={
					<Tooltip label="Quote diff to chat" portal>
						<Button
							size="sm"
							variant="ghost"
							aria-label={`Quote diff ${file.path}`}
							onClick={() => {
								quoteToComposer(
									{
										text: patch === null ? file.path : patch,
										source: { path: displayQuotePath(cwd, absolutePath) },
									},
									inputActions,
								);
							}}
							icon={<IconNewChatOutlineRegular className={styles.icon} />}
						/>
					</Tooltip>
				}
			/>
			<section
				id={contentId}
				className={styles.fileBody}
				aria-label={`File diff ${file.path}`}
				hidden={!expanded}
			>
				{expanded && (
					<CodeFileView
						path={file.path}
						code={patch}
						diff={true}
						wrapped={wrapped}
						result={result}
						onRetry={retry}
						quotePath={absolutePath}
						cwd={cwd}
						inputActions={inputActions}
						extra={
							contents !== null && contents.kind === "unavailable" ? (
								<p className={styles.note}>
									{file.path}: {contents.message}
								</p>
							) : null
						}
					/>
				)}
			</section>
		</>
	);
}
