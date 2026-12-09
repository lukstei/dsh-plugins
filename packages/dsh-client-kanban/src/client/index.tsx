/** Client plugin entrypoint for DSH Kanban. */
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {
	ISessions,
	SessionBinding,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceId } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type {} from "@deepseek-ai/dsh-api-workspace-files/remote";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
import { fileAddressFor } from "@deepseek-ai/dsh-util-workspace-path";
import type { z } from "zod";
import {
	type fillStatusResultSchema,
	SEARCH_RESULT_LIMIT,
	searchRemote,
} from "../search.ts";
import type { KanbanPayload } from "../types.ts";
import "./dsh.d.ts";
import type {} from "@lukstei/dsh-client-favicon/client-contract";
import type {} from "@lukstei/dsh-client-notify/client-contract";
import { InFlightSidebar } from "./InFlightSidebar.tsx";
import { KanbanIcon } from "./KanbanIcon.tsx";
import { KanbanMain } from "./KanbanMain.tsx";
import type { KanbanSearchApi } from "./KanbanPane.tsx";
import { KanbanPaneStatus, KanbanTitleStatus } from "./KanbanPaneStatus.tsx";
import { KanbanSessionPreview } from "./KanbanSessionPreview.tsx";
import { KanbanStatusDot } from "./KanbanStatusDot.tsx";
import { KanbanTransitionDropdown } from "./KanbanTransitionDropdown.tsx";
import { createNavigation } from "./navigation.ts";
import { OPENED_STORAGE_KEY, trackOpenedSessions } from "./opened-sessions.ts";
import { ScratchFilesMenu } from "./ScratchFilesMenu.tsx";
import { TitleSessionLinks } from "./SessionLinks.tsx";
import { loadScratchFiles } from "./scratch-files.ts";
import { KanbanSearchViewStore } from "./search-state.ts";
import { sidebarModeStore } from "./sidebar-mode.ts";
import {
	deriveKanbanBoard,
	extractActiveSubagentParentIds,
	getStoredKanbanWorkspace,
	isSessionRelevantToSidebar,
	resolveKanbanStartSession,
	shouldSeedKanbanDraft,
} from "./store.ts";
import { registerKanbanStyles } from "./styles.ts";

/** Further requests for a session whose status the host could not fill. */
const STATUS_RETRY_LIMIT = 3;

export const inject = [
	"slots",
	"uiWorkspace",
	"sessions",
	"workspaces",
	"uiSession",
	"uiSession.sessionStatus",
	"layout",
] as const;

async function sendKanbanCommand(
	session: { command: (line: string) => Promise<unknown> },
	payload: KanbanPayload,
): Promise<void> {
	await session.command(`/kanban ${JSON.stringify(payload)}`);
}

function readStoredDraftText(id: SessionId): string | undefined {
	if (typeof localStorage === "undefined") return undefined;
	try {
		const existing = localStorage.getItem(`dsh.conversation.${id}`);
		if (!existing) return undefined;
		const parsed: unknown = JSON.parse(existing);
		if (typeof parsed !== "object" || parsed === null || !("draft" in parsed)) {
			return undefined;
		}
		if (typeof parsed.draft === "string") return parsed.draft;
		if (
			typeof parsed.draft === "object" &&
			parsed.draft !== null &&
			"text" in parsed.draft &&
			typeof parsed.draft.text === "string"
		) {
			return parsed.draft.text;
		}
		return undefined;
	} catch {
		return undefined;
	}
}

function clearSessionDraft(id: SessionId): void {
	if (typeof localStorage === "undefined") return;
	try {
		const key = `dsh.conversation.${id}`;
		const existing = localStorage.getItem(key);
		if (!existing) return;
		const parsed = JSON.parse(existing);
		if (typeof parsed !== "object" || parsed === null) return;
		localStorage.setItem(
			key,
			JSON.stringify({
				...parsed,
				draft: "",
			}),
		);
	} catch {
		// ignore storage failures
	}
}

/**
 * Purpose: Register Kanban UI views, session actions, and optional scoped search.
 * Contract:
 * - Inputs: Cordis client context providing slots, uiWorkspace, sessions, workspaces, uiSession, uiSession.sessionStatus, and layout services.
 * - Outputs: void; search activates asynchronously as an optional nested plugin when remote.kanban is available.
 * - Throws / Errors: Fails fast if required services are missing.
 */
export function apply(ctx: ClientContext): void {
	const pluginId = "dsh-client-kanban";
	ctx.provide("sidebarMode", sidebarModeStore);
	// type-safe: the shared Context also merges the host SessionStore into `sessions`; the client service is ISessions.
	const sessions = ctx.sessions as unknown as ISessions;
	const workspaces = ctx.workspaces;
	const uiSession = ctx.uiSession;

	let clearLiveDraft: ((binding: SessionBinding) => void) | undefined;
	ctx.plugin({
		inject: ["conversation"],
		apply(convCtx) {
			clearLiveDraft = (binding) => {
				convCtx.conversation.input.requestDraftInitialization(binding, {
					prompt: "",
					whenDraftExists: "replace",
				});
			};
			return () => {
				clearLiveDraft = undefined;
			};
		},
	});

	let searchApi: KanbanSearchApi | undefined;
	let remoteFillStatus:
		| ((
				sessionIds: SessionId[],
		  ) => Promise<RemoteResult<z.output<typeof fillStatusResultSchema>>>)
		| undefined;
	const searchListeners = new Set<() => void>();
	const searchStore: ObservableSnapshot<KanbanSearchApi | undefined> = {
		getSnapshot: () => searchApi,
		subscribe: (listener) => {
			searchListeners.add(listener);
			return () => searchListeners.delete(listener);
		},
	};
	const notifySearchListeners = () => {
		for (const listener of searchListeners) listener();
	};

	ctx.plugin({
		inject: ["remote"],
		async apply(remoteCtx) {
			await remoteCtx.remote.$mount(searchRemote);
			remoteCtx.plugin({
				inject: ["remote.kanban"],
				apply(searchCtx) {
					searchApi = {
						searchSessions: searchCtx.remote.kanban.search.bind(
							searchCtx.remote.kanban,
						),
						searchSessionEvents: searchCtx.remote.kanban.searchEvents.bind(
							searchCtx.remote.kanban,
						),
					};
					mountId += 1;
					const disposal = new AbortController();
					remoteFillStatus = (sessionIds) =>
						searchCtx.remote.kanban.fillStatus({ sessionIds }, disposal.signal);
					notifySearchListeners();
					return () => {
						disposal.abort();
						mountId += 1;
						remoteFillStatus = undefined;
						searchApi = undefined;
						clearPending([...activeIds, ...statusFailures.keys()]);
						statusFailures.clear();
						notifySearchListeners();
					};
				},
			});
		},
	});

	let mountId = 0;
	const requestedStatus = new Set<SessionId>();
	const activeIds = new Set<SessionId>();
	const statusFailures = new Map<SessionId, number>();
	const clearPending = (sessionIds: readonly SessionId[]) => {
		for (const id of sessionIds) {
			requestedStatus.delete(id);
			activeIds.delete(id);
		}
	};
	let fills = Promise.resolve();
	const fillStatus = (ids: readonly SessionId[]) => {
		if (remoteFillStatus === undefined) return;
		const sessionIds = ids.filter((id) => !requestedStatus.has(id));
		if (sessionIds.length === 0) return;
		for (const id of sessionIds) {
			requestedStatus.add(id);
			activeIds.add(id);
		}
		const enqueuedMount = mountId;
		// edge case: DSH shares one in-flight list request, so overlapping fills could reload a list read before their save
		fills = fills.then(async () => {
			if (enqueuedMount !== mountId) return;
			const remote = remoteFillStatus;
			if (remote === undefined) {
				clearPending(sessionIds);
				return;
			}
			try {
				const result = await remote(sessionIds);
				if (enqueuedMount !== mountId) return;
				if (!result.ok) {
					clearPending(sessionIds);
					console.warn("[Kanban] Failed to fill session statuses:", result);
					return;
				}
				await sessions.refresh();
				if (enqueuedMount !== mountId) return;
				const failed = new Set(result.value.failed);
				const byId = sessions.list.getSnapshot().byId;
				// edge case: refresh() may join an earlier in-flight session.list started before the server saved
				const stillMissing = sessionIds.some((id) => {
					if (failed.has(id)) return false;
					const summary = byId[id];
					return (
						summary !== undefined &&
						summary.formatStatus !== "migration-required" &&
						summary.projectionValues?.kanban === undefined
					);
				});
				if (stillMissing) await sessions.refresh();
				if (enqueuedMount !== mountId) return;
				for (const id of sessionIds) activeIds.delete(id);
				// edge case: forgotten only after the reloads above, or those would request it again at once;
				// the limit stops a log that always fails from looping
				for (const id of failed) {
					const failures = (statusFailures.get(id) ?? 0) + 1;
					statusFailures.set(id, failures);
					if (failures <= STATUS_RETRY_LIMIT) requestedStatus.delete(id);
				}
			} catch (err: unknown) {
				if (enqueuedMount === mountId) clearPending(sessionIds);
				console.warn("[Kanban] Failed to fill session statuses:", err);
			}
		});
	};

	// Register stylesheet with automatic cleanup on plugin disposal
	ctx.effect(() => registerKanbanStyles(ctx, pluginId), "kanban: styles");

	const getActiveSessionId = (): SessionId | undefined => {
		const listSnapshot = sessions.list.getSnapshot();
		return listSnapshot.ids.find(
			(id) => (listSnapshot.byId[id]?.retainedBy.mainView ?? 0) > 0,
		);
	};

	const navigation = createNavigation((id) => {
		void ctx.uiWorkspace.openSession(id);
	});
	// Page-lifetime, plugin-owned: the pane unmounts when a search result opens.
	const searchViewStore = new KanbanSearchViewStore();

	// Fill missing statuses of sessions relevant to the in-flight sidebar
	ctx.effect(() => {
		const fillMissing = () => {
			const snapshot = sessions.list.getSnapshot();
			const context = {
				activeSessionId: getActiveSessionId(),
				shownSessionId: navigation.getSnapshot().selectedId,
				sessionStatus: uiSession.sessionStatus.getSnapshot(),
				activeSubagentParentIds: extractActiveSubagentParentIds(snapshot.byId),
			};
			fillStatus(
				snapshot.ids.filter((id) => {
					const summary = snapshot.byId[id];
					return (
						summary !== undefined &&
						summary.origin !== "subagent" &&
						summary.projectionValues?.kanban === undefined &&
						(navigation.opened.getSnapshot().has(id) ||
							isSessionRelevantToSidebar(id, summary, context))
					);
				}),
			);
		};

		fillMissing();
		const offSearch = searchStore.subscribe(fillMissing);
		const offSessions = sessions.list.subscribe(fillMissing);
		const offStatus = uiSession.sessionStatus.subscribe(fillMissing);
		const offNavigation = navigation.subscribe(fillMissing);
		return () => {
			offSearch();
			offSessions();
			offStatus();
			offNavigation();
		};
	}, "kanban: fill missing statuses");
	ctx.effect(() => {
		const onStorage = (event: StorageEvent) => {
			if (event.key === OPENED_STORAGE_KEY) navigation.opened.reload();
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, "kanban: opened sessions of other windows");
	ctx.plugin({
		inject: ["sessionTabs"],
		apply(tabsCtx) {
			const tabs = tabsCtx.sessionTabs;
			tabsCtx.effect(() => navigation.connect(tabs), "kanban: tab navigation");
			tabsCtx.effect(
				() =>
					trackOpenedSessions({
						tabs,
						opened: navigation.opened,
						panel: ctx.layout.panelInfo,
						sessionsList: sessions.list,
						workspacesList: workspaces.list,
						sessionStatus: uiSession.sessionStatus,
					}),
				"kanban: opened sessions",
			);
			tabsCtx.effect(
				() =>
					tabsCtx.slots.inject("sessionTabs.tab.status", () =>
						tabsCtx.slots.register(
							{
								name: "sessionTabs.tab.status",
								inject: () => ({
									sessionsList: sessions.list,
									workspacesList: workspaces.list,
									sessionStatus: uiSession.sessionStatus,
									navigation,
								}),
							},
							KanbanPaneStatus,
						),
					),
				"kanban: shown session status",
			);

			tabsCtx.effect(
				() =>
					tabsCtx.slots.inject("sessionTabs.title.status", () =>
						tabsCtx.slots.register(
							{
								name: "sessionTabs.title.status",
								inject: () => ({
									sessionsList: sessions.list,
									workspacesList: workspaces.list,
									sessionStatus: uiSession.sessionStatus,
								}),
							},
							KanbanTitleStatus,
						),
					),
				"kanban: window session status",
			);

			tabsCtx.effect(
				() =>
					tabsCtx.slots.inject("sessionTabs.subagent.status", () =>
						tabsCtx.slots.register(
							{ name: "sessionTabs.subagent.status" },
							KanbanStatusDot,
						),
					),
				"kanban: subagent status",
			);

			tabsCtx.effect(
				() =>
					tabsCtx.slots.inject("sessionTabs.title.suffix", () =>
						tabsCtx.slots.register(
							{
								name: "sessionTabs.title.suffix",
								id: "kanban.session-links",
								inject: () => ({
									openLink: (id: SessionId, open: (id: SessionId) => void) =>
										followLink(id, () => open(id)),
								}),
							},
							TitleSessionLinks,
						),
					),
				"kanban: title session links",
			);
		},
	});

	// The scratch menu needs the workspace file listing; without it the toolbar action stays away.
	// Cordis admits the `remote` property access by its own inject name, so the nested
	// `remote.workspaceFiles` alone would throw "cannot get property remote without inject".
	ctx.plugin({
		inject: ["sessionTabs", "remote", "remote.workspaceFiles"],
		apply(scratchCtx) {
			scratchCtx.effect(
				() =>
					scratchCtx.slots.inject("sessionTabs.toolbar.actions", () =>
						scratchCtx.slots.register(
							{
								name: "sessionTabs.toolbar.actions",
								id: "kanban.scratch-files",
								order: 11,
								inject: (shownId) => ({
									loadScratch: (ownerId: SessionId, signal: AbortSignal) =>
										loadScratchFiles(
											ownerId,
											(path, requestSignal) =>
												scratchCtx.remote.workspaceFiles.list(
													ownerId,
													path,
													requestSignal,
												),
											signal,
										),
									openFile: (ownerId: SessionId, path: string) =>
										scratchCtx.sessionTabs.open(shownId, {
											kind: "file",
											address: fileAddressFor(ownerId, undefined, path),
											ownerSessionId: ownerId,
											path,
										}),
								}),
							},
							ScratchFilesMenu,
						),
					),
				"kanban: scratch files menu",
			);
		},
	});

	// edge case: stable identity, or the preview effect would re-hold the session on every inject
	const retainSession = (id: SessionId) =>
		sessions.retain(id, {
			source: "kanbanPreview",
			facets: { conversation: true },
		});

	const startTask = async (workspaceId?: WorkspaceId) => {
		const newId = await sessions.create(
			workspaceId ? { workspaceId } : undefined,
		);
		await sessions.using(newId, { source: "kanban" }, async (reference) => {
			await sendKanbanCommand(reference.binding.session, {
				action: "init",
				createdAt: Date.now(),
			});
		});
		navigation.select(newId);
	};

	// Route native "New session" button / Cmd+N through Kanban startTask while Kanban sidebar is open
	ctx.effect(() => {
		const uiWorkspace = ctx.uiWorkspace;
		const originalStartSession = uiWorkspace.startSession;
		let disposed = false;
		const startSession = (
			workspaceId?: Parameters<typeof originalStartSession>[0],
			options?: Parameters<typeof originalStartSession>[1],
		) => {
			// edge case: a wrapper installed on top of this one keeps calling it after disposal
			if (disposed) {
				originalStartSession.call(uiWorkspace, workspaceId, options);
				return;
			}
			const decision = resolveKanbanStartSession({
				sidebarMode: sidebarModeStore.getSnapshot(),
				hasArgs: workspaceId !== undefined || options !== undefined,
				activePanelId: ctx.layout.panelInfo.getSnapshot().activePanelId,
				activeSessionId:
					navigation.getSnapshot().selectedId ?? getActiveSessionId(),
				sessionsById: sessions.list.getSnapshot().byId,
				workspaces: workspaces.list.getSnapshot().items,
				sessionStatus: uiSession.sessionStatus.getSnapshot(),
				storedWorkspaceId: getStoredKanbanWorkspace(),
			});
			if (decision.action === "passthrough") {
				originalStartSession.call(uiWorkspace, workspaceId, options);
				return;
			}
			if (decision.action === "skip") {
				return;
			}
			void startTask(decision.workspaceId).catch((err: unknown) => {
				console.warn("[Kanban] Failed to start session:", err);
			});
		};
		uiWorkspace.startSession = startSession;
		return () => {
			disposed = true;
			// edge case: the service proxy wraps reads, so only the own property tells whether this wrapper is current
			if (
				Object.getOwnPropertyDescriptor(uiWorkspace, "startSession")?.value ===
				startSession
			) {
				uiWorkspace.startSession = originalStartSession;
			}
		};
	}, "kanban: startSession");

	const followLink = (id: SessionId, open: () => void) => {
		seedDraft(id);
		try {
			open();
		} catch (error) {
			// edge case: a collected link can name a deleted or foreign session
			console.error(error);
			window.alert(error instanceof Error ? error.message : String(error));
		}
	};
	const stackLinked = (ownerId: SessionId, id: SessionId) =>
		followLink(id, () => navigation.openLinked(ownerId, id));

	const seedDraft = (id: SessionId) => {
		if (typeof localStorage !== "undefined") {
			try {
				const summary = sessions.list.getSnapshot().byId[id];
				const record = summary?.projectionValues?.kanban;
				const isRunning = Boolean(
					summary?.running ||
						uiSession.sessionStatus.getSnapshot().get(id)?.running,
				);
				const key = `dsh.conversation.${id}`;
				const existing = localStorage.getItem(key);

				if (shouldSeedKanbanDraft(summary, record, isRunning)) {
					let shouldSeed = !existing;
					if (existing) {
						try {
							const parsed = JSON.parse(existing);
							if (!parsed.draft) shouldSeed = true;
						} catch {
							shouldSeed = true;
						}
					}
					if (shouldSeed) {
						localStorage.setItem(
							key,
							JSON.stringify({
								draft: record?.prompt,
								view: null,
								viewRequest: null,
							}),
						);
					}
				} else if (
					isRunning &&
					record?.prompt &&
					readStoredDraftText(id) === record.prompt
				) {
					// edge case: clear draft when running to remove unsubmitted draft leftover from prepareTask
					clearSessionDraft(id);
				}
			} catch {
				// ignore storage failures
			}
		}
	};

	// Factory for KanbanPane injected dependencies
	const createKanbanProps = (
		activeSessionId: SessionId | undefined,
		openSession: (id: SessionId) => void,
	) => ({
		sessionsList: sessions.list,
		workspacesList: workspaces.list,
		sessionStatus: uiSession.sessionStatus,
		currentSessionId: activeSessionId ?? getActiveSessionId(),
		searchStore,
		searchViewStore,
		searchResultLimit: SEARCH_RESULT_LIMIT,
		retainSession,
		selectPanel: (id: string | null) => ctx.layout.selectPanel(id as never),
		fillStatus,
		startTask,
		prepareTask: async (prompt: string, workspaceId?: WorkspaceId) => {
			const trimmedPrompt = prompt.trim();
			const firstLine = trimmedPrompt.split("\n")[0].trim();
			const newId = await sessions.create(
				workspaceId ? { workspaceId } : undefined,
			);
			await sessions.using(newId, { source: "kanban" }, async (reference) => {
				if (firstLine) {
					await reference.binding.session.rename(firstLine);
				}
				await sendKanbanCommand(reference.binding.session, {
					action: "init",
					createdAt: Date.now(),
					...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
				});
			});
			if (typeof localStorage !== "undefined" && trimmedPrompt) {
				try {
					localStorage.setItem(
						`dsh.conversation.${newId}`,
						JSON.stringify({
							draft: trimmedPrompt,
							view: null,
							viewRequest: null,
						}),
					);
				} catch {
					// ignore storage failures
				}
			}
			await sessions.refreshProjections(newId);
			await sessions.refresh();
		},
		startPreparedTask: async (id: SessionId, prompt: string) => {
			const stored = readStoredDraftText(id);
			const trimmed = (stored !== undefined && stored.trim()) || prompt.trim();
			if (trimmed) {
				const accepted = await sessions.using(
					id,
					{ source: "kanban" },
					async (reference) => {
						const result = await reference.binding.session.prompt(
							[{ type: "text", text: trimmed }],
							"queue",
						);
						if (!result.ok) {
							console.warn(
								"[Kanban] Failed to start prepared task:",
								result.error,
							);
							return false;
						}
						if (clearLiveDraft !== undefined) {
							clearLiveDraft(reference.binding);
						}
						return true;
					},
				);
				if (accepted) {
					clearSessionDraft(id);
				}
			}
		},
		selectSession: (id: SessionId) => {
			seedDraft(id);
			openSession(id);
		},
		openSessionLink: (ownerId: SessionId, id: SessionId) => {
			seedDraft(ownerId);
			openSession(ownerId);
			stackLinked(ownerId, id);
		},
		markDone: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "done",
					doneAt: Date.now(),
				});
			});
		},
		reopen: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "reopen",
					reopenedAt: Date.now(),
				});
			});
			await sessions.refreshProjections(id);
			await sessions.refresh();
		},
		deleteSession: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "delete",
					deletedAt: Date.now(),
				});
			});
			navigation.close(id);
		},
		holdSession: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "hold",
					heldAt: Date.now(),
				});
			});
			await sessions.refreshProjections(id);
			await sessions.refresh();
		},
		unholdSession: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "unhold",
					unheldAt: Date.now(),
				});
			});
			await sessions.refreshProjections(id);
			await sessions.refresh();
		},
		pinSession: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "pin",
					pinnedAt: Date.now(),
				});
			});
			await sessions.refreshProjections(id);
			await sessions.refresh();
		},
		unpinSession: async (id: SessionId) => {
			await sessions.using(id, { source: "kanban" }, async (reference) => {
				await sendKanbanCommand(reference.binding.session, {
					action: "unpin",
					unpinnedAt: Date.now(),
				});
			});
			await sessions.refreshProjections(id);
			await sessions.refresh();
		},
		navigation,
	});

	// Register global main panel view (root-scoped, session-independent)
	ctx.effect(() => {
		return ctx.slots.inject("main", () =>
			ctx.slots.register(
				{
					name: "main",
					key: "kanban",
					children: { "kanban.preview": { kind: "single", scope: "session" } },
					inject: () => createKanbanProps(undefined, navigation.select),
				},
				KanbanMain,
			),
		);
	}, "kanban: main view");

	ctx.effect(
		() =>
			ctx.slots.inject("main", () =>
				ctx.slots.register({ name: "kanban.preview" }, KanbanSessionPreview),
			),
		"kanban: session preview",
	);

	// Register Kanban transition dropdown in prompt bar tools
	ctx.effect(() => {
		const kanbanActions = createKanbanProps(undefined, navigation.select);
		return ctx.slots.inject("conversation.input.left", () =>
			ctx.slots.register(
				{
					name: "conversation.input.left",
					id: "kanban.transition-dropdown",
					order: 90,
					inject: () => ({
						holdSession: kanbanActions.holdSession,
						unholdSession: kanbanActions.unholdSession,
						markDone: kanbanActions.markDone,
						reopen: kanbanActions.reopen,
						startPreparedTask: kanbanActions.startPreparedTask,
					}),
				},
				KanbanTransitionDropdown,
			),
		);
	}, "kanban: input transition dropdown");

	// Register global top sidebar icon: shown when Kanban bar is closed, hidden when open
	ctx.effect(() => {
		let unregisterPanelIcon: (() => void) | null = null;

		const syncPanelIcon = () => {
			const mode = sidebarModeStore.getSnapshot();
			if (mode !== "kanban") {
				if (!unregisterPanelIcon) {
					unregisterPanelIcon = ctx.slots.register(
						{
							name: "sidebar.panellist",
							id: "kanban",
							order: 20,
							label: () => "Kanban",
						},
						KanbanIcon,
					);
				}
			} else {
				if (unregisterPanelIcon) {
					unregisterPanelIcon();
					unregisterPanelIcon = null;
				}
			}
		};

		syncPanelIcon();
		const unsubscribe = sidebarModeStore.subscribe(syncPanelIcon);

		return () => {
			unsubscribe();
			if (unregisterPanelIcon) {
				unregisterPanelIcon();
				unregisterPanelIcon = null;
			}
		};
	}, "kanban: sidebar icon");

	// Sync main panel selection to sidebar mode: opening kanban main panel opens kanban sidebar
	ctx.effect(() => {
		const syncPanelSelection = () => {
			const info = ctx.layout.panelInfo.getSnapshot();
			if (info.activePanelId === "kanban") {
				sidebarModeStore.setMode("kanban");
			}
		};
		syncPanelSelection();
		return ctx.layout.panelInfo.subscribe(syncPanelSelection);
	}, "kanban: sync layout to sidebar mode");

	// Reactive sidebar view mode switcher: shadows sidebar.workspaces only when in "kanban" mode
	ctx.effect(() => {
		let unregisterSidebar: (() => void) | null = null;

		const syncSidebarRegistration = () => {
			const mode = sidebarModeStore.getSnapshot();
			if (mode === "kanban") {
				if (!unregisterSidebar) {
					unregisterSidebar = ctx.slots.register(
						{
							name: "sidebar.workspaces",
							priority: -10,
							inject: () => ({
								...createKanbanProps(undefined, navigation.select),
								isWorkspaceOnScreen: () =>
									ctx.layout.panelInfo.getSnapshot().activePanelId ===
									"session-tabs",
							}),
						},
						InFlightSidebar,
					);
				}
			} else {
				if (unregisterSidebar) {
					unregisterSidebar();
					unregisterSidebar = null;
				}
			}
		};

		// Initial sync
		syncSidebarRegistration();

		// Listen to mode changes
		const unsubscribe = sidebarModeStore.subscribe(syncSidebarRegistration);

		return () => {
			unsubscribe();
			if (unregisterSidebar) {
				unregisterSidebar();
				unregisterSidebar = null;
			}
		};
	}, "kanban: sidebar mode controller");

	// Suppress generic command cards for /kanban commands
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.commandview", () =>
				ctx.slots.register(
					{
						name: "conversation.chat.commandview",
						key: "kanban",
					},
					() => null,
				),
			),
		"kanban: commandview",
	);

	ctx.plugin({
		inject: ["faviconBadge"],
		apply(badgeCtx) {
			badgeCtx.effect(() => {
				const update = () => {
					const board = deriveKanbanBoard(
						sessions.list.getSnapshot(),
						workspaces.list.getSnapshot().items,
						uiSession.sessionStatus.getSnapshot(),
					);
					badgeCtx.faviconBadge.setBadge({
						reviewCount: board.totalCounts.inReview,
					});
				};
				update();
				const offList = sessions.list.subscribe(update);
				const offStatus = uiSession.sessionStatus.subscribe(update);
				const offWorkspaces = workspaces.list.subscribe(update);
				return () => {
					offList();
					offStatus();
					offWorkspaces();
					badgeCtx.faviconBadge.setBadge({ reviewCount: 0 });
				};
			}, "kanban: favicon review count");
		},
	});

	ctx.plugin({
		inject: ["appBadge"],
		apply(badgeCtx) {
			badgeCtx.effect(() => {
				const update = () => {
					const board = deriveKanbanBoard(
						sessions.list.getSnapshot(),
						workspaces.list.getSnapshot().items,
						uiSession.sessionStatus.getSnapshot(),
					);
					badgeCtx.appBadge.setRecentReviewCount(
						board.totalCounts.recentInReview,
					);
				};
				update();
				const offList = sessions.list.subscribe(update);
				const offStatus = uiSession.sessionStatus.subscribe(update);
				const offWorkspaces = workspaces.list.subscribe(update);
				// edge case: sessions age out of the recent window without any store event.
				const timer = setInterval(update, 60_000);
				return () => {
					clearInterval(timer);
					offList();
					offStatus();
					offWorkspaces();
					badgeCtx.appBadge.setRecentReviewCount(0);
				};
			}, "kanban: app badge recent review count");
		},
	});
}
