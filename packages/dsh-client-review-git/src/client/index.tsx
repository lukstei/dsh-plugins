import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import {
	Button,
	IconBranchOutlineRegular,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
import type {
	PropsRenderFactories,
	PropsRuntime,
	SnapshotSelectorHook,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { SessionTabsState } from "@lukstei/dsh-client-session-tabs/client-contract";
import { GIT_REVIEW_TOOL } from "@lukstei/util-review-ui/review";
import type { PresentedReviewScope } from "@lukstei/util-review-ui/types";
import contribution from "../../lib/typert.remote-client.js";
import "./contract.ts";
import { GitDiffPane } from "./GitDiffPane.tsx";
import { GitReviewCard } from "./GitReviewCard.tsx";
import { GitReviewRow } from "./GitReviewRow.tsx";
import { gitReviewDefinition } from "./review-turn.ts";

export const inject = [
	"sidebarRightTabs",
	"slots",
	"remote",
	"uiConversation",
] as const;

function ReviewTabBody({ renderFactorySlot }: PropsRenderFactories) {
	return renderFactorySlot("gitdiff.review", {});
}

function ReviewHeaderAction({
	sessionId,
	useTabs,
	toggle,
}: PropsRuntime<"sessionTabs.toolbar.actions"> & {
	useTabs: SnapshotSelectorHook<SessionTabsState>;
	toggle: () => void;
}) {
	const pressed = useTabs((state) => {
		const overlay = state.overlays.get(sessionId);
		return (
			overlay !== undefined &&
			overlay.kind === "slot" &&
			overlay.slotName === "gitdiff.review"
		);
	});
	const label = pressed ? "Close git review" : "Show git review";
	return (
		<Tooltip label={label} portal>
			<Button
				size="sm"
				variant="ghost"
				className={`dsh-tabs-icon-btn dsh-pin${pressed ? " is-pressed" : ""}`}
				aria-label={label}
				aria-pressed={pressed}
				onClick={toggle}
				icon={<IconBranchOutlineRegular size={14} />}
			/>
		</Tooltip>
	);
}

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
					title: "Workspace Review",
					props: { scope },
					badge: "Review",
				});
			};
			tabsCtx.effect(() => () => {
				opener = undefined;
			});
			tabsCtx.effect(
				() =>
					tabsCtx.slots.inject("sessionTabs.toolbar.actions", () =>
						tabsCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "git-review",
								order: 12,
								inject: (sessionId) => ({
									hooks: { tabs: tabsCtx.sessionTabs },
									toggle: () => {
										const overlay = tabsCtx.sessionTabs
											.getSnapshot()
											.overlays.get(sessionId);
										if (
											overlay !== undefined &&
											overlay.kind === "slot" &&
											overlay.slotName === "gitdiff.review"
										)
											tabsCtx.sessionTabs.closeOverlay(sessionId);
										else {
											// a toolbar pick starts over instead of stacking
											tabsCtx.sessionTabs.open(
												sessionId,
												{
													kind: "slot",
													slotName: "gitdiff.review",
													title: "Workspace Review",
													props: {},
													badge: "Review",
												},
												{ from: 0 },
											);
										}
									},
								}),
							},
							ReviewHeaderAction,
						),
					),
				"review: tabs toolbar action",
			);
		},
	});

	ctx.inject(["remote.workspaceReview"], (ctx) => {
		ctx.effect(() =>
			ctx.sidebarRightTabs.register({
				id: "dsh-client-git-diff",
				kind: "gitbutler",
				title: () => "Workspace Review",
				guide: [
					{
						id: "open",
						order: 50,
						title: () => "Review",
						description: () => "Browse Git changes",
					},
				],
			}),
		);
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
		ctx.effect(() =>
			ctx.slots.inject("sidebar.right.pane.tab", () =>
				ctx.slots.register(
					{ name: "sidebar.right.pane.tab", key: "dsh-client-git-diff" },
					ReviewTabBody,
				),
			),
		);
	});
}
