/**
 * Purpose: Browser half of the sidecar: the card section in both session panels.
 * Contract: registers the one section component into `sessionTabs.panel.section` and `conversation.session.panel.section`,
 * hides the transcript rows of the saved `command/run` records, and installs the card's own styles.
 */
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-api-session-controller/remote";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-session-panel/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-review-git/client-contract";
import type {} from "@lukstei/dsh-client-review-git/remote";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { clientSessionService } from "@lukstei/dsh-util/hack/client-sessions";
import { reviewCommit, shortSha } from "@lukstei/dsh-util/review";
import "./dsh.d.ts";
import {
	SIDECAR_COMMAND,
	SIDECAR_DISMISS_COMMAND,
	SIDECAR_HANDOFF_COMMAND,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { SidecarOptionsButton } from "./RowOptionsMenu.tsx";
import {
	revealTurn,
	SESSION_MEMBERS,
	type SidecarRevealDeps,
	type SidecarRevealTarget,
} from "./reveal.ts";
import { SidecarSection, type SidecarSectionProps } from "./SidecarSection.tsx";
import { registerSidecarStyles } from "./styles.ts";

export const name = "dsh-sidecar";
export const inject = ["slots", "remote", "sessions"] as const;

declare module "@deepseek-ai/dsh-api-session-controller/client" {
	interface SessionReferenceSourceMap {
		/** The card's jump to a turn of another session. */
		"dsh-sidecar": unknown;
	}
}

const PLUGIN_ID = "dsh-sidecar";
const SECTION_LABEL = "Timeline";
const SECTION_ORDER = 50;

export function apply(ctx: ClientContext): void {
	const sessions = clientSessionService<ISessions>(
		ctx.sessions,
		SESSION_MEMBERS,
	);
	const sectionActions = (
		deps: SidecarRevealDeps,
		sessionId: SessionId,
		openReview?: SidecarSectionProps["openReview"],
	) => ({
		openReview,
		// The opener is the capability: a surface that can open a window can jump across sessions.
		canOpenForeign: deps.openForeign !== undefined,
		revealTurn: (target: SidecarRevealTarget) =>
			revealTurn(deps, sessionId, target),
	});
	ctx.effect(() => registerSidecarStyles(PLUGIN_ID), "sidecar: styles");

	// The native Session panel's section. The tabs pane hides that panel, so a
	// workspace never draws the card twice.
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.session.panel.section", () =>
				ctx.slots.register(
					{
						name: "conversation.session.panel.section",
						id: "sidecar",
						order: SECTION_ORDER,
						label: SECTION_LABEL,
						// The native view has no subwindows: a carried entry stays a plain row.
						inject: (sessionId: SessionId) =>
							sectionActions({ sessions }, sessionId),
					},
					SidecarSection,
				),
			),
		"sidecar: native panel section",
	);
	// Both panels draw the options button at the end of the Timeline title row.
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.session.panel.section.actions", () =>
				ctx.slots.register(
					{
						name: "conversation.session.panel.section.actions",
						key: "sidecar",
					},
					SidecarOptionsButton,
				),
			),
		"sidecar: native title control",
	);

	// The session tabs panel's section; the nested plugin waits for the tabs service.
	ctx.plugin({
		inject: ["slots", "sessionTabs", "sessions"],
		apply(panelCtx) {
			const panelSessions = clientSessionService<ISessions>(
				panelCtx.sessions,
				SESSION_MEMBERS,
			);
			// The review plugin mounts its window only with its remote; without it a commit row scrolls to its turn.
			let reviewWindowReady = false;
			panelCtx.inject(["remote.workspaceReview"], (reviewCtx) => {
				reviewCtx.effect(() => {
					reviewWindowReady = true;
					return () => {
						reviewWindowReady = false;
					};
				}, "sidecar: review window available");
			});
			panelCtx.effect(
				() =>
					panelCtx.slots.inject("sessionTabs.panel.section", () =>
						panelCtx.slots.register(
							{
								name: "sessionTabs.panel.section",
								id: "sidecar",
								order: SECTION_ORDER,
								label: SECTION_LABEL,
								inject: (sessionId: SessionId) =>
									sectionActions(
										{
											sessions: panelSessions,
											openForeign: (id) =>
												panelCtx.sessionTabs.open(sessionId, {
													kind: "session",
													target: id,
												}),
										},
										sessionId,
										// The review plugin registers the window; without it a commit row scrolls to its turn.
										reviewWindowReady
											? (scope) =>
													panelCtx.sessionTabs.open(sessionId, {
														kind: "slot",
														slotName: "gitdiff.review",
														title: `Review ${shortSha(reviewCommit(scope).sha)}`,
														props: { scope },
														badge: "Review",
													})
											: undefined,
									),
							},
							SidecarSection,
						),
					),
				"sidecar: session tabs section",
			);
			// The options button lives in this panel's section title row.
			panelCtx.effect(
				() =>
					panelCtx.slots.inject("sessionTabs.panel.section.actions", () =>
						panelCtx.slots.register(
							{ name: "sessionTabs.panel.section.actions", key: "sidecar" },
							SidecarOptionsButton,
						),
					),
				"sidecar: session tabs title control",
			);
		},
	});

	// A saved patch or seed is a session record, not something the transcript should draw.
	// The chat keeps a row around an empty command view, so the view leaves a
	// marker that lets the stylesheet take the whole row out of the flow.
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.commandview", function* () {
				for (const key of [
					SIDECAR_COMMAND,
					SIDECAR_DISMISS_COMMAND,
					SIDECAR_HANDOFF_COMMAND,
				]) {
					yield ctx.slots.register(
						{ name: "conversation.chat.commandview", key },
						() => <span hidden data-sidecar-record="" />,
					);
				}
			}),
		"sidecar: commandview",
	);
}
