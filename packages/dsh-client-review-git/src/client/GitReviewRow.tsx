import {
	DisclosureRow,
	IconBranchOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	InjectFace,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	isAbsoluteWorkspacePath,
	workspaceTitleOf,
} from "@deepseek-ai/dsh-util-workspace-path";
import { cssText } from "@lukstei/dsh-util/client/GitDiffPane.module.css";
import {
	branchLabel,
	presentedReviewScopeSchema,
	reviewCommit,
	reviewTargetSchema,
	shortSha,
} from "@lukstei/dsh-util/review";
import type {
	PresentedReviewScope,
	ReviewLocation,
	ReviewTarget,
} from "@lukstei/dsh-util/types";
import { useState } from "react";
import type { GitReviewInjected } from "./GitReviewCard.tsx";
import { ReviewCard } from "./ReviewCard.tsx";
import { scopeDescription, scopeLocation } from "./review-turn.ts";

export type GitReviewRowProps = PropsRuntime<"tool.call.toolview"> &
	InjectFace<GitReviewInjected> & {
		sessionId?: SessionId;
	};

/* v8 ignore next */
const noop = (): void => undefined;

function parseTarget(argsRaw: string): ReviewTarget | undefined {
	try {
		const parsed = JSON.parse(argsRaw);
		const target = reviewTargetSchema.safeParse(parsed);
		return target.success ? target.data : undefined;
	} catch {
		return undefined;
	}
}

/** Repository part of a label; only an absolute argument names a repository we can display. */
function repositoryLabel(repository: string): string {
	return isAbsoluteWorkspacePath(repository)
		? workspaceTitleOf(repository)
		: "";
}

function commitLabel(repository: string, commit: string): string {
	const repo = repositoryLabel(repository);
	return repo === "" ? shortSha(commit) : `${shortSha(commit)} · ${repo}`;
}

/**
 * Label for calls logged before the commit-only contract (`{ repository, branch, commit? }`).
 * Those sessions still render their tool rows on replay, and persisted session state is the one
 * place where the old shape must keep a readable label.
 */
function legacyLabel(argsRaw: string): string | undefined {
	try {
		const parsed: unknown = JSON.parse(argsRaw);
		if (typeof parsed !== "object" || parsed === null) return undefined;
		const commit = "commit" in parsed ? parsed.commit : undefined;
		const repository = "repository" in parsed ? parsed.repository : undefined;
		const branch = "branch" in parsed ? parsed.branch : undefined;
		if (typeof commit === "string" && commit !== "")
			return commitLabel(
				typeof repository === "string" ? repository : "",
				commit,
			);
		if (typeof branch === "string" && branch !== "") return branchLabel(branch);
		return undefined;
	} catch {
		return undefined;
	}
}

function formatTarget(argsRaw: string): string {
	const target = parseTarget(argsRaw);
	if (target !== undefined)
		return commitLabel(target.repository, target.commit);
	const legacy = legacyLabel(argsRaw);
	return legacy === undefined ? argsRaw : legacy;
}

function parseScope(block: unknown): PresentedReviewScope | undefined {
	if (typeof block !== "object" || block === null || !("meta" in block))
		return undefined;
	const scope = presentedReviewScopeSchema.safeParse(block.meta);
	return scope.success ? scope.data : undefined;
}

/**
 * Render a git_review_present call during tool execution inside the process group.
 * @param props - tool call props.
 * @returns in-process disclosure row.
 */
export function GitReviewRow(props: GitReviewRowProps) {
	const { block, inspect, phase, openReview, canOpen, sessionId } = props;
	const [expanded, setExpanded] = useState(false);

	if (phase === "preparing") {
		return (
			<div data-tool="git_review_present" data-state="preparing">
				<DisclosureRow
					title="Git Review"
					icon={<IconBranchOutlineRegular size={14} />}
					open={false}
					expandable={false}
					onToggle={noop}
					running
				/>
			</div>
		);
	}

	const settled = block && "kind" in block;
	const isError = block && "isError" in block && Boolean(block.isError);
	const error = block && "error" in block ? block.error : undefined;
	const state = !settled
		? "running"
		: error?.code === "interrupted"
			? "stopped"
			: isError
				? "error"
				: "ok";
	const call = block && "call" in block ? block.call : block;
	const args =
		(call && "argsRaw" in call && typeof call.argsRaw === "string"
			? call.argsRaw
			: undefined) ?? "";
	const output =
		settled && "content" in block && Array.isArray(block.content)
			? block.content
					.map((item) =>
						item.type === "text" ? item.text : JSON.stringify(item),
					)
					.join("\n")
			: "";
	const details =
		output || (settled && error ? `${error.name}: ${error.code}` : "");
	const target = parseTarget(args);
	const scope = parseScope(block);
	const summary =
		scope === undefined ? formatTarget(args) : scopeDescription(scope);
	const hasContent = details !== "" || target !== undefined;
	const cardTitle =
		scope !== undefined
			? reviewCommit(scope).subject
			: target === undefined
				? undefined
				: shortSha(target.commit);
	const cardLocation: ReviewLocation =
		scope !== undefined
			? scopeLocation(scope)
			: {
					kind: "repository",
					name: target === undefined ? "" : repositoryLabel(target.repository),
				};
	const cardCommitSha =
		scope === undefined ? undefined : reviewCommit(scope).sha;

	const hasOpener =
		canOpen !== undefined ? canOpen() : openReview !== undefined;
	const onOpen =
		scope && hasOpener && openReview !== undefined && sessionId !== undefined
			? () => openReview(sessionId, scope)
			: undefined;

	return (
		<div data-tool="git_review_present" data-state={state}>
			<DisclosureRow
				title="Git Review"
				icon={<IconBranchOutlineRegular size={14} />}
				open={expanded && hasContent}
				expandable={hasContent}
				expandOnRowClick
				keepContentWhenOpen
				onToggle={() => {
					setExpanded((value) => !value);
				}}
				collapsedContent={
					<span
						style={{
							marginLeft: 8,
							fontSize: 12,
							display: "flex",
							gap: 8,
							alignItems: "center",
						}}
					>
						<span>{summary}</span>
					</span>
				}
			>
				{details !== "" && (
					<pre
						style={{
							margin: "8px 0",
							padding: 12,
							borderRadius: "var(--dsw-radius-lg)",
							background: "var(--dsw-alias-bg-layer-1)",
							color: "var(--dsw-alias-label-secondary)",
							whiteSpace: "pre-wrap",
							overflowWrap: "anywhere",
							fontSize: 12,
						}}
					>
						{details}
					</pre>
				)}
				{cardTitle !== undefined && (
					<div style={{ marginTop: 8 }}>
						<style>{cssText}</style>
						<ReviewCard
							title={cardTitle}
							commitSha={cardCommitSha}
							location={cardLocation}
							onOpen={onOpen}
						/>
					</div>
				)}
				{inspect && (
					<button
						type="button"
						style={{
							alignSelf: "flex-start",
							border: "none",
							padding: "4px 0",
							background: "transparent",
							color: "var(--dsw-alias-link)",
							font: "inherit",
							fontSize: 12,
							cursor: "pointer",
						}}
						onClick={inspect}
					>
						Inspect
					</button>
				)}
			</DisclosureRow>
		</div>
	);
}
