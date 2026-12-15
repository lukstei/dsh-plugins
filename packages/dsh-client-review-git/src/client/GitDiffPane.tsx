import type { ScopeStandardProps } from "@deepseek-ai/dsh-client-ui-slots";
import type { TypertRemoteNamespace } from "@deepseek-ai/dsh-typert-protocol";
import styles, {
	cssText,
} from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import { reviewCommit } from "@lukstei/dsh-util/review";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { type ReactNode, useCallback } from "react";
import type {} from "../../lib/typert.remote-client.js";
import { FileInspector } from "./FileInspector.tsx";
import { useLoad } from "./useLoad.ts";
import { useReviewViewState } from "./useReviewViewState.ts";

type Api = TypertRemoteNamespace<"workspaceReview">;

type PaneProps = Pick<
	ScopeStandardProps<"session">,
	"sessionId" | "useSessions"
> &
	Partial<Pick<ScopeStandardProps<"session">, "inputActions">> & {
		api: Api;
		scope?: PresentedReviewScope;
	};

export function GitDiffPane(props: PaneProps): ReactNode {
	const scope = props.scope;
	// edge case: a slot overlay restored from an older client carries no scope; show the note instead of crashing.
	if (scope === undefined)
		return (
			<div className={styles.root}>
				<style>{cssText}</style>
				<div className={styles.body}>
					<p className={styles.note}>Open a review from a commit card.</p>
				</div>
			</div>
		);
	return (
		<ReviewPane
			key={`${props.sessionId}:${reviewCommit(scope).sha}`}
			{...props}
			scope={scope}
		/>
	);
}

function ReviewPane({
	sessionId,
	api,
	inputActions,
	useSessions,
	scope,
}: Omit<PaneProps, "scope"> & { scope: PresentedReviewScope }) {
	const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
	const reviewState = useReviewViewState(sessionId, scope);

	return (
		<div className={styles.root}>
			<style>{cssText}</style>
			<div className={styles.body}>
				<Comparison
					api={api}
					sessionId={sessionId}
					scope={scope}
					inputActions={inputActions}
					cwd={cwd}
					isExpanded={reviewState.isPathExpanded}
					onToggleExpanded={reviewState.setPathExpanded}
					initialScrollTop={reviewState.scrollTop}
					onScroll={reviewState.setScrollTop}
					wrapped={reviewState.wrapped}
					toggleWrap={reviewState.toggleWrapped}
				/>
			</div>
		</div>
	);
}

function Comparison({
	api,
	sessionId,
	scope,
	inputActions,
	cwd,
	isExpanded,
	onToggleExpanded,
	initialScrollTop,
	onScroll,
	wrapped,
	toggleWrap,
}: {
	api: Api;
	sessionId: string;
	scope: PresentedReviewScope;
	inputActions?: PaneProps["inputActions"];
	cwd: string | undefined;
	isExpanded?: (path: string) => boolean;
	onToggleExpanded?: (path: string, expanded: boolean) => void;
	initialScrollTop?: number;
	onScroll?: (scrollTop: number) => void;
	wrapped: boolean;
	toggleWrap: () => void;
}) {
	const load = useCallback(
		async (signal: AbortSignal) => api.view(sessionId, scope, signal),
		[api, sessionId, scope],
	);
	const result = useLoad(load);
	if (result.status === "loading")
		return (
			<p className={styles.note} role="status">
				Loading diff…
			</p>
		);
	if (result.status === "failed")
		return (
			<p className={styles.error} role="alert">
				{result.message}
			</p>
		);
	const view = result.value;
	if (view.kind !== "diff") throw new Error("Git scopes must produce a diff");
	if (view.view.diffs.length === 0)
		return <p className={styles.note}>No file differences found.</p>;
	return (
		<FileInspector
			api={api}
			sessionId={sessionId}
			inputActions={inputActions}
			cwd={cwd}
			view={view.view}
			isExpanded={isExpanded}
			onToggleExpanded={onToggleExpanded}
			initialScrollTop={initialScrollTop}
			onScroll={onScroll}
			wrapped={wrapped}
			toggleWrap={toggleWrap}
		/>
	);
}
