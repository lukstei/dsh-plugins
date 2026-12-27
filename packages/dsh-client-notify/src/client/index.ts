import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remotes/client";
import type {} from "@deepseek-ai/dsh-api-session-controller/remote";
import type { SyncedConfig } from "@deepseek-ai/dsh-client-config/types";
import type { SessionPendingInteraction } from "@deepseek-ai/dsh-client-ui-session/client";
import type {} from "@deepseek-ai/dsh-client-ui-session-status/client";
import type {} from "@deepseek-ai/dsh-client-ui-workspace/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { isAcpPermissionInteraction } from "@lukstei/dsh-util/hack/acp-permission";
import {
	activeSubagentParentIds,
	isChildSession,
} from "@lukstei/dsh-util/hack/subagent-hierarchy";
import { createTurnIdleTracker } from "@lukstei/dsh-util/hack/turn-idle-debounce";
import {
	DEFAULT_NOTIFY_EVENTS,
	type NotifyConfig,
	type NotifyEventsConfig,
} from "../config.ts";
import {
	APPROVAL_ACTIONS,
	approvalOutcome,
	isAnswerableApproval,
	isApprovalActionMessage,
	isFocusSessionMessage,
} from "./approval-actions.ts";
import { countInProgressSessions, syncAppBadge } from "./badge.ts";
import {
	type NotificationDeliveryOptions,
	type NotificationPresentation,
	requestNotificationPermission,
	showBrowserNotification,
} from "./notify.ts";

export const inject = [
	"remote",
	"remote:session",
	"sessions",
	"uiSession",
	"uiSession:sessionStatus",
	"uiWorkspace",
] as const;

export const STOP_NOTIFICATION_DEBOUNCE_MS = 3000;
const RECENT_MESSAGE_WINDOW_MS = 60_000;

/**
 * Reports whether the session appended a user or assistant message inside the
 * recent-message window.
 *
 * edge case: command-driven work (workflow steps, scheduled scripts) appends no
 * chat message to the parent, so a run that produced no message stays silent by
 * design.
 */
export async function hasRecentMessage(
	ctx: ClientContext,
	sessionId: SessionId,
): Promise<boolean> {
	const now = Date.now();
	// A failed read must not swallow a real stop notification: fail open and warn.
	try {
		const result = await ctx.remote.session.events({
			address: { kind: "session", sessionId },
			maxMessages: 1,
		});
		if (!result.ok) {
			console.warn(
				"dsh-client-notify: session events read failed",
				result.error,
			);
			return true;
		}
		const records = result.value.records;
		for (let i = records.length - 1; i >= 0; i--) {
			const event = records[i].event;
			if (event.type === "user/message" || event.type === "assistant/message") {
				return event.time >= now - RECENT_MESSAGE_WINDOW_MS;
			}
		}
	} catch (error) {
		console.warn("dsh-client-notify: session events read threw", error);
		return true;
	}

	return false;
}

type SessionAlertKind = "permission" | "question" | "error";

/** @internal */
export function getSessionAlert(
	interaction: SessionPendingInteraction,
): SessionAlertKind | undefined {
	const hasApprovalIntent =
		"questions" in interaction &&
		Array.isArray(interaction.questions) &&
		interaction.questions.some((q: unknown) => {
			if (typeof q !== "object" || q === null) return false;
			if ("intent" in q && typeof q.intent === "object" && q.intent !== null) {
				const intent = q.intent;
				return "kind" in intent && intent.kind === "approval";
			}
			return false;
		});

	if (
		interaction.kind === "approval" ||
		isAcpPermissionInteraction(interaction) ||
		hasApprovalIntent
	) {
		return "permission";
	}
	if (interaction.kind === "question") {
		return "question";
	}
	if (interaction.kind !== "plan-review") {
		return "error";
	}
	return undefined;
}

export function apply(
	ctx: ClientContext,
	config?: SyncedConfig<NotifyConfig>,
): void {
	requestNotificationPermission();

	const deliveryFor = (
		event: keyof NotifyEventsConfig,
		sessionId: SessionId,
	): NotificationDeliveryOptions => ({
		notification:
			config?.notifications.get()?.[event] ?? DEFAULT_NOTIFY_EVENTS[event],
		sound: config?.sound.get()?.[event] ?? DEFAULT_NOTIFY_EVENTS[event],
		onClick: () => {
			focusSession(sessionId);
		},
	});

	let focusSession = (sessionId: SessionId): void => {
		ctx.uiWorkspace.openSession(sessionId);
	};
	// edge case: dsh-client-session-tabs intercepts uiWorkspace.openSession() to open a side window
	// over the current tab instead of switching tabs; call sessionTabs.select() when it is mounted.
	ctx.plugin({
		inject: ["sessionTabs"],
		apply(tabsCtx) {
			const tabs = tabsCtx.sessionTabs;
			focusSession = (sessionId) => {
				tabs.select(sessionId);
			};
			return () => {
				focusSession = (sessionId) => {
					ctx.uiWorkspace.openSession(sessionId);
				};
			};
		},
	});

	const sessions = ctx.sessions;
	const remote = ctx.remote;
	const sessionStatus = ctx.uiSession.sessionStatus;
	const notificationTitle = (sessionId: SessionId): string =>
		sessions.list.getSnapshot().byId[sessionId]?.displayTitle ||
		"DeepSeek Harness";

	const isSubagent = (sessionId: SessionId): boolean =>
		sessions.subagentAddress(sessionId) !== undefined ||
		isChildSession(sessions.list.getSnapshot().byId[sessionId]);

	const hasOtherRunningSession = (sessionId: SessionId): boolean => {
		for (const [id, status] of sessionStatus.getSnapshot()) {
			if (id !== sessionId && status.running === true) return true;
		}
		return false;
	};

	const stopNotifications = createTurnIdleTracker({
		debounceMs: STOP_NOTIFICATION_DEBOUNCE_MS,
		isSubagent,
		parentOf: (sessionId) =>
			sessions.list.getSnapshot().byId[sessionId]?.parentId,
		hasActiveSubagents: (sessionId) =>
			activeSubagentParentIds(
				sessions.list.getSnapshot().byId,
				sessionStatus.getSnapshot(),
			).has(sessionId),
		shouldReport: (sessionId) => hasRecentMessage(ctx, sessionId),
		report: (sessionId) =>
			showBrowserNotification(
				notificationTitle(sessionId),
				"Agent stopped",
				hasOtherRunningSession(sessionId) ? "sessionDone" : "allDone",
				{
					data: { sessionId },
					tag: `stop:${sessionId}`,
					renotify: true,
				},
				deliveryFor("stop", sessionId),
			),
	});

	ctx.effect(() => {
		const unregister = remote.$on(
			"api-session/status",
			(sessionId: SessionId, running: boolean) => {
				if (running) {
					stopNotifications.running(sessionId);
					return;
				}
				stopNotifications.stopped(sessionId);
			},
		);

		return () => {
			unregister();
			stopNotifications.dispose();
		};
	}, "dsh-client-notify: api-session/status listener");

	const seenInteractions = new Set<string>();

	ctx.effect(() => {
		if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
			return () => {};
		const onMessage = (event: MessageEvent): void => {
			if (isFocusSessionMessage(event.data)) {
				focusSession(event.data.sessionId);
				return;
			}
			if (!isApprovalActionMessage(event.data)) return;
			const interaction = sessionStatus
				.getSnapshot()
				.get(event.data.sessionId)?.pendingInteraction;
			if (
				interaction === undefined ||
				interaction.key !== event.data.interactionKey ||
				!isAnswerableApproval(interaction)
			) {
				return;
			}
			void interaction
				.answer(approvalOutcome(event.data.decision))
				.catch((error: unknown) => {
					console.warn("dsh-client-notify: approval answer failed", error);
				});
		};
		navigator.serviceWorker.addEventListener("message", onMessage);
		return () => {
			navigator.serviceWorker.removeEventListener("message", onMessage);
		};
	}, "dsh-client-notify: service worker action listener");

	ctx.effect(() => {
		const unsubscribe = sessionStatus.subscribe(() => {
			const snapshot = sessionStatus.getSnapshot();
			const activeKeys = new Set<string>();

			for (const status of snapshot.values()) {
				const interaction = status.pendingInteraction;
				if (interaction === undefined) continue;

				activeKeys.add(interaction.key);
				if (seenInteractions.has(interaction.key)) continue;
				seenInteractions.add(interaction.key);

				const alertKind = getSessionAlert(interaction);
				if (alertKind === undefined) continue;
				const title = notificationTitle(interaction.sessionId);

				if (alertKind === "permission") {
					let toolName: string;
					if (
						"toolName" in interaction &&
						typeof interaction.toolName === "string"
					) {
						toolName = interaction.toolName;
					} else if (
						"questions" in interaction &&
						Array.isArray(interaction.questions) &&
						interaction.questions.length > 0 &&
						typeof interaction.questions[0] === "object" &&
						interaction.questions[0] !== null &&
						"question" in interaction.questions[0] &&
						typeof interaction.questions[0].question === "string"
					) {
						toolName = interaction.questions[0].question;
					} else {
						toolName = "tool";
					}
					const message = `Tool approval requested: ${toolName}`;
					if (isAnswerableApproval(interaction)) {
						const presentation: NotificationPresentation = {
							actions: APPROVAL_ACTIONS,
							data: {
								interactionKey: interaction.key,
								sessionId: interaction.sessionId,
							},
							tag: `approval:${interaction.sessionId}`,
							renotify: true,
							requireInteraction: true,
						};
						showBrowserNotification(
							title,
							message,
							"attention",
							presentation,
							deliveryFor("permission", interaction.sessionId),
						);
					} else {
						showBrowserNotification(
							title,
							message,
							"attention",
							{ data: { sessionId: interaction.sessionId } },
							deliveryFor("permission", interaction.sessionId),
						);
					}
				} else if (alertKind === "question") {
					const questions =
						"questions" in interaction && Array.isArray(interaction.questions)
							? interaction.questions
							: [];
					const questionText =
						questions.length > 0 &&
						typeof questions[0] === "object" &&
						questions[0] !== null &&
						"question" in questions[0] &&
						typeof questions[0].question === "string"
							? questions[0].question
							: "Question asked";
					showBrowserNotification(
						title,
						`Question: ${questionText}`,
						"attention",
						{ data: { sessionId: interaction.sessionId } },
						deliveryFor("question", interaction.sessionId),
					);
				} else if (alertKind === "error") {
					showBrowserNotification(
						title,
						`Action required: ${interaction.kind}`,
						"attention",
						{ data: { sessionId: interaction.sessionId } },
						deliveryFor("error", interaction.sessionId),
					);
				}
			}

			for (const key of seenInteractions) {
				if (!activeKeys.has(key)) {
					seenInteractions.delete(key);
				}
			}
		});

		return () => {
			unsubscribe();
		};
	}, "dsh-client-notify: uiSession status subscription");

	// edge case: undefined makes the first update clear a number left over from the previous run.
	let lastBadge: number | undefined;
	const updateBadge = () => {
		const total = countInProgressSessions(
			sessions.list.getSnapshot(),
			sessionStatus.getSnapshot(),
			isSubagent,
		);
		if (total === lastBadge) return;
		lastBadge = total;
		syncAppBadge(total);
	};
	ctx.effect(() => {
		updateBadge();
		const offList = sessions.list.subscribe(updateBadge);
		const offStatus = sessionStatus.subscribe(updateBadge);
		return () => {
			offStatus();
			offList();
			lastBadge = undefined;
			syncAppBadge(0);
		};
	}, "dsh-client-notify: in-progress app icon badge");
}
