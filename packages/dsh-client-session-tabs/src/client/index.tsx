/** Client plugin entrypoint for the DSH session workspace. */
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {} from "@deepseek-ai/dsh-api-job-controller/client";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type {} from "@deepseek-ai/dsh-api-workspace-files/remote";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { clientSessionService } from "@lukstei/dsh-util/hack/client-sessions";
import "./contract.ts";
import "./dsh.d.ts";
import { SessionJobsPill } from "./JobsPill.tsx";
import { SessionNativeViewAction } from "./NativeViewAction.tsx";
import { handOffToSidebar, installNavigation } from "./navigation.ts";
import {
	PANEL_SECTION_SLOT,
	projectSections,
	sessionPanelStore,
} from "./panel-store.ts";
import {
	BackToSessionsHeaderAction,
	SessionPaneContent,
	type SessionPaneServices,
	SessionTabsView,
	TabOverlayContent,
	type TabOverlayServices,
} from "./SessionTabs.tsx";
import { SessionTitle } from "./SessionTitle.tsx";
import { SessionPanelToggle } from "./SidePanel.tsx";
import { SessionSubagentPill } from "./SubagentPill.tsx";
import { sessionTabsStore } from "./session-tabs-store.ts";
import { registerSessionTabsStyles } from "./styles.ts";

export type {
	ISessionTabs,
	NextView,
	SessionTabsState,
	TabOverlay,
} from "./contract.ts";
export {
	SessionTabsStore,
	sessionTabsStore,
} from "./session-tabs-store.ts";

export const name = "dsh-client-session-tabs";

export const inject = [
	"slots",
	"sessions",
	"uiWorkspace",
	"layout",
	"workspaces",
] as const;

const PLUGIN_ID = "dsh-client-session-tabs";

export function apply(ctx: ClientContext): void {
	const sessions = clientSessionService<ISessions>(ctx.sessions, [
		"list",
		"retain",
	]);

	const getActiveSessionId = (): SessionId | undefined => {
		if (ctx.layout.panelInfo.getSnapshot().activePanelId !== null) {
			return undefined;
		}
		const list = sessions.list.getSnapshot();
		return list.ids.find((id) => (list.byId[id]?.retainedBy.mainView ?? 0) > 0);
	};

	// edge case: captured before installNavigation patches it, or the native fallback would select a pane again
	const openNativeSession = ctx.uiWorkspace.openSession.bind(ctx.uiWorkspace);
	sessionTabsStore.setCallbacks(
		// smell: upstream brands MainPanelId and exports no factory; the panel key we register can only be admitted by casting to that brand.
		(id) => ctx.layout.selectPanel(id as MainPanelId),
		openNativeSession,
		() => sessions,
		() => ctx.layout.panelInfo.getSnapshot().activePanelId,
	);

	ctx.provide("sessionTabs", sessionTabsStore);

	ctx.effect(
		() => registerSessionTabsStyles(PLUGIN_ID),
		"session-workspace: styles",
	);

	// The side panel's roster is the section list's registrations; the toggle and
	// the card read the same store, so a section appearing shows the button.
	ctx.effect(() => {
		const syncSections = (): void => {
			sessionPanelStore.setSections(
				projectSections(ctx.slots.entriesOfSlot(PANEL_SECTION_SLOT)),
			);
		};
		syncSections();
		return ctx.slots.subscribe(PANEL_SECTION_SLOT, syncSections);
	}, "session-workspace: panel sections");

	ctx.effect(
		() => () => {
			sessionPanelStore.dispose();
		},
		"session-workspace: panel lifecycle",
	);

	// The pane and its layout are always available; only the windows below depend on file/server services.
	ctx.plugin({
		inject: ["slots", "uiWorkspace", "sessions", "workspaces"],
		apply(paneCtx) {
			const paneSessions = clientSessionService<ISessions>(paneCtx.sessions, [
				"list",
				"retain",
			]);
			// edge case: a Workspace picked in a pane hero opens as the main Session and takes the draft, as the native hero does.
			const paneServices: SessionPaneServices = {
				openWorkspace: (workspaceId, adopt) =>
					paneCtx.uiWorkspace.openWorkspace(workspaceId, adopt),
			};

			paneCtx.effect(
				() =>
					paneCtx.slots.registerFactory(
						{
							name: "sessionTabs.title",
							scope: "session",
							inline: true,
							children: {
								"sessionTabs.title.status": {
									kind: "single",
									scope: "session",
									inline: true,
								},
								"sessionTabs.tab.status": {
									kind: "single",
									scope: "session",
									inline: true,
								},
								"sessionTabs.title.prefix": {
									kind: "list",
									scope: "session",
									inline: true,
								},
								"sessionTabs.title.suffix": {
									kind: "list",
									scope: "session",
									inline: true,
								},
							},
							slots: { status: { scope: "session", inline: true } },
						},
						SessionTitle,
					),
				"session-workspace: title",
			);

			// Registration precedes hydration: a re-applied fiber restores a ready
			// session list synchronously, and selecting the panel before it exists throws.
			paneCtx.effect(() => {
				return paneCtx.slots.inject("main", () => {
					const unregisterMain = paneCtx.slots.register(
						{
							name: "main",
							key: "session-tabs",
							children: {
								"sessionTabs.pane": { kind: "single", scope: "session" },
								"sessionTabs.overlay": { kind: "single", scope: "session" },
								"sessionTabs.toolbar.actions": {
									kind: "list",
									scope: "session",
								},
								"sessionTabs.panel.section": {
									kind: "list",
									scope: "session",
								},
								"sessionTabs.panel.section.actions": {
									kind: "keyed",
									scope: "session",
								},
							},
						},
						SessionTabsView,
					);
					const unregisterPane = paneCtx.slots.register(
						{
							name: "sessionTabs.pane",
							inject: () => paneServices,
						},
						SessionPaneContent,
					);
					return () => {
						unregisterPane();
						unregisterMain();
					};
				});
			}, "session-workspace: pane");

			// The toolbar's own chrome registers as entries of the same ordered list
			// the plugins contribute to: the subagent pill (which owns the subagent
			// status slot) and the native-view button. The jobs pill orders itself
			// ahead of both, the plugins' actions after the pill.
			paneCtx.effect(() => {
				const releaseSubagents = paneCtx.slots.inject(
					"sessionTabs.toolbar.actions",
					() =>
						paneCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "subagent-menu",
								order: -5,
								children: {
									"sessionTabs.subagent.status": {
										kind: "single",
										scope: "session",
									},
								},
							},
							SessionSubagentPill,
						),
				);
				const releaseNativeView = paneCtx.slots.inject(
					"sessionTabs.toolbar.actions",
					() =>
						paneCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "native-view",
								// last: the plugins' actions order themselves in between
								order: 100,
							},
							SessionNativeViewAction,
						),
				);
				// The side panel's toggle sits between the plugins' actions and the
				// native-view button; it draws only while a section is registered.
				const releasePanel = paneCtx.slots.inject(
					"sessionTabs.toolbar.actions",
					() =>
						paneCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "session-panel",
								order: 90,
							},
							SessionPanelToggle,
						),
				);
				return () => {
					releasePanel();
					releaseNativeView();
					releaseSubagents();
				};
			}, "session-workspace: toolbar entries");

			// Hydrate the persisted session once the session list is ready; the panel exists by now.
			paneCtx.effect(() => {
				const archivedSessionIds = (): Set<SessionId> =>
					new Set(paneCtx.workspaces.list.getSnapshot().archivedSessionIds);
				const syncSessions = () => {
					sessionTabsStore.syncSessions(paneSessions, archivedSessionIds());
				};

				let hydrated = false;
				const attemptHydration = () => {
					if (hydrated) {
						syncSessions();
						return;
					}
					const snapshot = paneSessions.list.getSnapshot();
					// edge case: a pending workspace list does not yet say what is archived
					if (
						snapshot.phase !== "ready" ||
						paneCtx.workspaces.list.getSnapshot().phase !== "ready"
					) {
						return;
					}
					hydrated = true;
					sessionTabsStore.hydrate(paneSessions, archivedSessionIds());
					syncSessions();
				};
				attemptHydration();
				const unsubscribers = [
					paneSessions.list.subscribe(attemptHydration),
					paneCtx.workspaces.list.subscribe(attemptHydration),
				];
				return () => {
					for (const unsubscribe of unsubscribers) unsubscribe();
				};
			}, "session-workspace: hydrate on session readiness");
		},
	});

	// Background jobs are an optional capability: without the job controller the
	// pill stays away while the pane and its other toolbar actions keep working.
	ctx.plugin({
		inject: ["slots", "jobs"],
		apply(jobsCtx) {
			// One stable inject face, so the roster effect does not restart per render.
			const injected = {
				jobs: jobsCtx.jobs.state,
				watchRows: (sessionId: SessionId) => jobsCtx.jobs.watchRows(sessionId),
			};
			jobsCtx.effect(
				() =>
					jobsCtx.slots.inject("sessionTabs.toolbar.actions", () =>
						jobsCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "background-jobs",
								// Leading entry: its presence must not move the subagent
								// pill or the action buttons.
								order: -10,
								inject: () => injected,
							},
							SessionJobsPill,
						),
					),
				"session-workspace: background jobs",
			);
		},
	});

	// Window occupants need the workspace file read API and the right sidebar; without them the windows stay idle.
	ctx.plugin({
		inject: [
			"slots",
			"uiWorkspace",
			"remote",
			"remote:workspaceFiles",
			"sidebarRight",
		],
		apply(overlayCtx) {
			const overlayServices = (): TabOverlayServices => ({
				openWorkspace: (workspaceId, adopt) =>
					overlayCtx.uiWorkspace.openWorkspace(workspaceId, adopt),
				readFile: (sessionId, path, offset, signal) =>
					overlayCtx.remote.workspaceFiles.read(
						sessionId,
						{ path },
						{ offset },
						signal,
					),
				readBytes: (sessionId, path, signal) =>
					overlayCtx.remote.workspaceFiles.readBytes(
						sessionId,
						{ path },
						{},
						signal,
					),
				statFile: (sessionId, path, signal) =>
					overlayCtx.remote.workspaceFiles.stat(sessionId, { path }, signal),
				openInSidebar: (hostId, address) =>
					handOffToSidebar(overlayCtx.sidebarRight, hostId, () =>
						overlayCtx.sidebarRight.openResource(address),
					),
			});
			overlayCtx.effect(
				() =>
					overlayCtx.slots.inject("sessionTabs.overlay", () =>
						overlayCtx.slots.register(
							{
								name: "sessionTabs.overlay",
								inject: overlayServices,
							},
							TabOverlayContent,
						),
					),
				"session-workspace: pane window",
			);
		},
	});

	// Route pane-originated navigation into windows instead of the Sidebar.
	ctx.plugin({
		inject: [
			"uiWorkspace",
			"sidebarRight",
			"layout",
			"workspaces",
			"conversation",
		],
		apply(routingCtx) {
			routingCtx.effect(
				() => installNavigation(routingCtx, sessions, getActiveSessionId),
				"session-workspace: navigation",
			);
		},
	});

	ctx.effect(
		() => () => {
			sessionTabsStore.dispose();
		},
		"session-workspace: store lifecycle",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("conversation.session.header.utilities", () =>
				ctx.slots.register(
					{
						name: "conversation.session.header.utilities",
						id: "session-tabs-restore",
						order: 100,
					},
					BackToSessionsHeaderAction,
				),
			),
		"session-workspace: restore control",
	);
}
