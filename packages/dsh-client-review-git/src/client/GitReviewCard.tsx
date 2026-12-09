import type {
	ToolCallBlock,
	UseChat,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {
	InjectFace,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import css, {
	cssText,
} from "@lukstei/util-review-ui/client/GitDiffPane.module.css";
import { ReviewCard } from "@lukstei/util-review-ui/client/ReviewCard.tsx";
import {
	GIT_REVIEW_TOOL,
	presentedReviewScopeSchema,
	reviewCommit,
} from "@lukstei/util-review-ui/review";
import type { PresentedReviewScope } from "@lukstei/util-review-ui/types";
import {
	type GitReviewEntry,
	scopeBranchName,
	scopeDescription,
} from "./review-turn.ts";

/** Injected face: the session-tabs window opener and availability probe. */
export interface GitReviewInjected {
	openReview?: (sessionId: SessionId, scope: PresentedReviewScope) => void;
	canOpen?: () => boolean;
}

export type GitReviewCardProps = (
	| PropsRuntime<"conversation.chat.turnTail">
	| {
			sessionId: SessionId;
			turn?: {
				turn?: number;
				data?: {
					get: (
						key: string,
					) => { reviews: readonly GitReviewEntry[] } | undefined;
				};
			};
			useChat?: UseChat;
			reviews?: readonly GitReviewEntry[];
	  }
) &
	InjectFace<GitReviewInjected>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function extractEntry(block: unknown, key: string): GitReviewEntry | null {
	if (!isRecord(block) || block.kind !== "tool-result") return null;
	if (block.isError === true) return null;
	const call = block.call;
	const name =
		typeof block.name === "string"
			? block.name
			: isRecord(call) && typeof call.name === "string"
				? call.name
				: undefined;
	if (name !== GIT_REVIEW_TOOL) return null;
	const scope = presentedReviewScopeSchema.safeParse(block.meta);
	if (!scope.success) return null;
	const id =
		typeof block.callId === "string"
			? block.callId
			: isRecord(call) && typeof call.callId === "string"
				? call.callId
				: key;
	return { id, scope: scope.data };
}

function useResolvedReviews(
	props: GitReviewCardProps,
): readonly GitReviewEntry[] {
	const manualReviews = "reviews" in props ? props.reviews : undefined;
	const turnDataReviews =
		"turn" in props && props.turn?.data !== undefined
			? (props.turn.data.get("git-review")?.reviews ?? [])
			: [];
	const turnNumber =
		"turn" in props && props.turn !== undefined
			? typeof props.turn.turn === "number"
				? props.turn.turn
				: undefined
			: undefined;
	const useChat = "useChat" in props ? props.useChat : undefined;

	const fallbackReviews = useChat
		? // biome-ignore lint/correctness/useHookAtTopLevel: useChat presence is fixed per prop variant for a card's lifetime
			useChat((snapshot) => {
				if (
					(manualReviews !== undefined && manualReviews.length > 0) ||
					turnDataReviews.length > 0 ||
					turnNumber === undefined
				)
					return [];
				const keys = snapshot.locations.getTurn(turnNumber);
				const results: GitReviewEntry[] = [];
				for (const key of keys) {
					const node = snapshot.nodes.get(key);
					if (node?.kind === "tool-call") {
						const root = (node.data as { root?: ToolCallBlock }).root;
						const entry = extractEntry(root, key);
						if (entry && !results.some((r) => r.id === entry.id)) {
							results.push(entry);
						}
					}
				}
				return results;
			})
		: [];

	if (manualReviews !== undefined && manualReviews.length > 0)
		return manualReviews;
	if (turnDataReviews.length > 0) return turnDataReviews;
	return fallbackReviews;
}

/**
 * Render the persistent review card for a presented commit review.
 * Intended for turn-tail rendering so it remains visible after turn completion.
 * @param props - turn-tail runtime props and injected opener.
 * @returns the cards, or null when no review target is present.
 */
export function GitReviewCard(props: GitReviewCardProps) {
	const { sessionId, openReview, canOpen } = props;
	const reviews = useResolvedReviews(props);
	if (reviews.length === 0) return null;

	const hasOpener =
		canOpen !== undefined ? canOpen() : openReview !== undefined;
	const onOpen = (scope: PresentedReviewScope) =>
		hasOpener && openReview !== undefined
			? () => openReview(sessionId, scope)
			: undefined;

	return (
		<div className={css.reviewCardList} data-git-review-cards>
			<style>{cssText}</style>
			{reviews.map((review) => (
				<ReviewCard
					key={review.id}
					title={reviewCommit(review.scope).subject}
					description={scopeDescription(review.scope)}
					branchName={scopeBranchName(review.scope)}
					onOpen={onOpen(review.scope)}
				/>
			))}
		</div>
	);
}
