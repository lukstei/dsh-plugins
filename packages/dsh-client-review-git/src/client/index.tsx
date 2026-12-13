import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	GIT_REVIEW_TOOL,
	reviewCommit,
	shortSha,
} from "@lukstei/dsh-util/review";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import contribution from "../../lib/typert.remote-client.js";
import "./contract.ts";
import { GitDiffPane } from "./GitDiffPane.tsx";
import { GitReviewCard } from "./GitReviewCard.tsx";
import { GitReviewRow } from "./GitReviewRow.tsx";
import { gitReviewDefinition } from "./review-turn.ts";

export const inject = ["slots", "remote", "uiConversation"] as const;

export async function apply(ctx: Context): Promise<void> {
	const dispose = await ctx.remote.$mount(contribution);
	ctx.effect(() => dispose);

	let opener:
		| ((sessionId: SessionId, scope: PresentedReviewScope) => void)
		| undefined;

	const reviewInjected = () => ({
		openReview: (sessionId: SessionId, scope: PresentedReviewScope) => {
			opener?.(sessionId, scope);
		},
		canOpen: () => opener !== undefined,
	});

	ctx.effect(
		() => ctx.uiConversation.events.register(gitReviewDefinition),
		"review: git-review turn data",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("tool.call.toolview", () =>
				ctx.slots.register(
					{
						name: "tool.call.toolview",
						key: GIT_REVIEW_TOOL,
						inject: reviewInjected,
					},
					GitReviewRow,
				),
			),
		"review: review tool view",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.turnTail", () =>
				ctx.slots.register(
					{
						name: "conversation.chat.turnTail",
						id: "git-review",
						inject: reviewInjected,
					},
					GitReviewCard,
				),
			),
		"review: review cards",
	);

	ctx.plugin({
		inject: ["sessionTabs"],
		apply(tabsCtx) {
			opener = (sessionId, scope) => {
				tabsCtx.sessionTabs.open(sessionId, {
					kind: "slot",
					slotName: "gitdiff.review",
					title: `Review ${shortSha(reviewCommit(scope).sha)}`,
					props: { scope },
					badge: "Review",
				});
			};
			tabsCtx.effect(() => () => {
				opener = undefined;
			});
		},
	});

	ctx.inject(["remote.workspaceReview"], (ctx) => {
		ctx.effect(() =>
			ctx.slots.registerFactory(
				{
					name: "gitdiff.review",
					scope: "session",
					inject: () => ({ api: ctx.remote.workspaceReview }),
				},
				GitDiffPane,
			),
		);
	});
}
