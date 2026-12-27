import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceSnapshot,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import type { InjectFace } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import { workspaceTitleOf } from "@deepseek-ai/dsh-util-workspace-path";
import type { KeyboardEvent, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type KanbanSearchRole, searchRequestSchema } from "../search.ts";
import { DONE_LANE_VISIBLE_LIMIT, type KanbanLane } from "../types.ts";
import { KanbanIcon } from "./KanbanIcon.tsx";
import type { KanbanJump } from "./KanbanMatchJump.tsx";
import {
	type KanbanSearchEventMatch,
	KanbanSearchResults,
	type KanbanSessionMatches,
} from "./KanbanSearchResults.tsx";
import { KanbanSection } from "./KanbanSection.tsx";
import type {
	KanbanSearchMode,
	KanbanSearchViewStore,
} from "./search-state.ts";
import {
	filterKanbanSessionsByTitle,
	getStoredKanbanWorkspace,
	groupHandoffChains,
	isKanbanTransitionAllowed,
	isSessionInWorkspace,
	type KanbanBoard,
	setStoredKanbanWorkspace,
	sortKanbanSearchHits,
} from "./store.ts";
import { useStore } from "./use-kanban.ts";

export interface KanbanSearchApi {
	readonly searchSessions: TypertRemoteNamespaceMap["kanban"]["search"];
	readonly searchSessionEvents: TypertRemoteNamespaceMap["kanban"]["searchEvents"];
}

const EMPTY_SEARCH_STORE: ObservableSnapshot<KanbanSearchApi | undefined> = {
	getSnapshot: () => undefined,
	subscribe: () => () => {},
};

const SEARCH_MODE_OPTIONS: readonly {
	readonly label: string;
	readonly hint: string;
	readonly mode?: KanbanSearchMode;
}[] = [
	{ label: "Title", hint: "Filter the board by session title" },
	{ label: "Messages", hint: "Search prompts and replies", mode: "messages" },
	{ label: "User", hint: "Search only user messages", mode: "user" },
	{
		label: "Assistant",
		hint: "Search only assistant messages",
		mode: "assistant",
	},
];

export interface KanbanPaneInjected {
	readonly sessionsList: ObservableSnapshot<SessionListState>;
	readonly workspacesList: ObservableSnapshot<WorkspaceSnapshot>;
	readonly boardStore: ObservableSnapshot<KanbanBoard>;
	readonly searchSessions?: TypertRemoteNamespaceMap["kanban"]["search"];
	readonly searchSessionEvents?: TypertRemoteNamespaceMap["kanban"]["searchEvents"];
	readonly searchStore?: ObservableSnapshot<KanbanSearchApi | undefined>;
	readonly searchViewStore: KanbanSearchViewStore;
	readonly searchResultLimit: number;
	readonly currentSessionId?: SessionId;
	readonly selectPanel: (id: string | null) => void;
	readonly fillStatus?: (ids: readonly SessionId[]) => void;
	readonly startTask: (workspaceId?: WorkspaceId) => Promise<void>;
	readonly prepareTask: (
		prompt: string,
		workspaceId?: WorkspaceId,
	) => Promise<void>;
	readonly startPreparedTask: (id: SessionId, prompt: string) => Promise<void>;
	readonly selectSession: (id: SessionId) => void;
	readonly openSessionLink: (ownerId: SessionId, id: SessionId) => void;
	readonly markDone: (id: SessionId) => Promise<void>;
	readonly reopen: (id: SessionId) => Promise<void>;
	readonly deleteSession: (id: SessionId) => Promise<void>;
	readonly holdSession: (id: SessionId) => Promise<void>;
	readonly unholdSession: (id: SessionId) => Promise<void>;
	readonly pinSession: (id: SessionId) => Promise<void>;
	readonly unpinSession: (id: SessionId) => Promise<void>;
}

export type KanbanPaneProps = InjectFace<KanbanPaneInjected> & {
	readonly renderPreview: (
		id: SessionId,
		jump: KanbanJump | undefined,
	) => ReactNode;
};

/**
 * Purpose: Render the full interactive Kanban board container with workspace filtering and 4-column lane layout.
 * Contract:
 * - Inputs: KanbanPaneProps injected with observable session/workspace stores and operational dispatchers.
 * - Outputs: Rendered JSX element for the Kanban board view.
 * - Throws / Errors: Never throws.
 */
export function KanbanPane({
	sessionsList,
	workspacesList,
	boardStore,
	searchSessions: injectedSearchSessions,
	searchSessionEvents: injectedSearchSessionEvents,
	searchStore,
	searchViewStore,
	searchResultLimit,
	renderPreview,
	currentSessionId,
	fillStatus,
	startTask,
	prepareTask,
	startPreparedTask,
	selectSession,
	openSessionLink,
	markDone,
	reopen,
	deleteSession,
	holdSession,
	unholdSession,
	pinSession,
	unpinSession,
}: KanbanPaneProps) {
	const [userWorkspaceId, setUserWorkspaceId] = useState<string | null>(() =>
		getStoredKanbanWorkspace(),
	);
	const [isStarting, setIsStarting] = useState(false);
	const [isPreparingTask, setIsPreparingTask] = useState(false);
	const [isRecycleOver, setIsRecycleOver] = useState(false);
	const [activeDragSourceLane, setActiveDragSourceLane] = useState<
		KanbanLane | undefined
	>();
	const [searchQuery, setSearchQuery] = useState(
		() => searchViewStore.getSnapshot().query,
	);
	const [searchMode, setSearchMode] = useState<KanbanSearchMode | undefined>(
		() => searchViewStore.getSnapshot().mode,
	);
	const searchRole = searchMode === "messages" ? undefined : searchMode;
	const [searchState, setSearchState] = useState<
		| { status: "pending" }
		| {
				status: "indexing";
				query: string;
				role: KanbanSearchRole | undefined;
				scope: string;
				workspaceId: WorkspaceId | "ungrouped" | undefined;
		  }
		| {
				status: "settled";
				query: string;
				role: KanbanSearchRole | undefined;
				scope: string;
				workspaceId: WorkspaceId | "ungrouped" | undefined;
				result: Awaited<ReturnType<KanbanSearchApi["searchSessions"]>>;
		  }
	>({ status: "pending" });
	const [eventSearch, setEventSearch] = useState<{
		readonly query: string;
		readonly role: KanbanSearchRole | undefined;
		readonly sessionId: SessionId;
		readonly items: readonly KanbanSearchEventMatch[];
		readonly nextCursor?: number;
		readonly complete: boolean;
		readonly error?: string;
	} | null>(null);
	const [loadMoreRequest, setLoadMoreRequest] = useState<{
		readonly query: string;
		readonly role: KanbanSearchRole | undefined;
		readonly sessionId: SessionId;
		readonly cursor: number;
		readonly baseItems: readonly KanbanSearchEventMatch[];
	} | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleStorage = () => {
			setUserWorkspaceId(getStoredKanbanWorkspace());
		};
		window.addEventListener("dsh-kanban-workspace-change", handleStorage);
		window.addEventListener("storage", handleStorage);
		return () => {
			window.removeEventListener("dsh-kanban-workspace-change", handleStorage);
			window.removeEventListener("storage", handleStorage);
		};
	}, []);

	const handleDragStart = useCallback(
		(_id: SessionId, sourceLane: KanbanLane) => {
			setActiveDragSourceLane(sourceLane);
		},
		[],
	);

	const handleDragEnd = useCallback(() => {
		setActiveDragSourceLane(undefined);
	}, []);

	const liveSearch = useStore(searchStore ?? EMPTY_SEARCH_STORE);
	const searchSessions = injectedSearchSessions ?? liveSearch?.searchSessions;
	const searchSessionEvents =
		injectedSearchSessionEvents ?? liveSearch?.searchSessionEvents;
	const text = searchQuery.trim();
	const isContentMode =
		searchMode !== undefined && searchSessions !== undefined;
	// edge case: stays empty in title mode, which keeps every content search effect idle
	const query = isContentMode ? text : "";
	const titleFilter = isContentMode ? "" : text;
	const board = useStore(boardStore);
	const listSnapshot = useStore(sessionsList);

	const handleSelectWorkspace = (id: string) => {
		setUserWorkspaceId(id);
		setStoredKanbanWorkspace(id);
	};

	// Default to user's saved selection if valid; otherwise default to current session's workspace or most recent workspace
	const isUngroupedSelected = userWorkspaceId === "ungrouped";

	const selectedWorkspace = useMemo(() => {
		if (isUngroupedSelected) return null;
		if (
			userWorkspaceId !== null &&
			board.workspaces.some((w) => w.workspaceId === userWorkspaceId)
		) {
			return (
				board.workspaces.find((w) => w.workspaceId === userWorkspaceId) ?? null
			);
		}
		if (currentSessionId) {
			const match = board.workspaces.find((w) =>
				w.sessionIds.includes(currentSessionId),
			);
			if (match) return match;
		}
		return board.workspaces[0] ?? null;
	}, [
		isUngroupedSelected,
		userWorkspaceId,
		currentSessionId,
		board.workspaces,
	]);

	const effectiveWorkspaceId = isUngroupedSelected
		? "ungrouped"
		: selectedWorkspace?.workspaceId;

	const handleStartTask = async () => {
		if (isStarting) return;
		setIsStarting(true);
		try {
			await startTask(effectiveWorkspaceId as WorkspaceId | undefined);
		} finally {
			setIsStarting(false);
		}
	};

	const handlePrepareTask = async (prompt: string) => {
		try {
			await prepareTask(
				prompt,
				effectiveWorkspaceId as WorkspaceId | undefined,
			);
		} finally {
			setIsPreparingTask(false);
		}
	};

	const workspacePhase = useStore(workspacesList).phase;

	const workspaceCounts = board.workspaceCounts;
	const { workspaces } = board;

	// Partition sessions into lanes using their projectionValues.kanban records
	const partitioned = useMemo(() => {
		return board.partition(
			effectiveWorkspaceId as WorkspaceId | "ungrouped" | undefined,
		);
	}, [board, effectiveWorkspaceId]);

	// edge case: a title match on any member shows its whole chain
	const doneChains = useMemo(
		() =>
			groupHandoffChains(partitioned.done, listSnapshot.byId).filter(
				(chain) => filterKanbanSessionsByTitle(chain, titleFilter).length > 0,
			),
		[partitioned, listSnapshot, titleFilter],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: liveSearch announces the Remote behind fillStatus, which mounts after the pane
	useEffect(() => {
		// edge case: before the workspaces arrive, every session would look like part of this view
		if (!fillStatus || workspacePhase !== "ready") return;
		// edge case: chain members can lie outside the view, and their cards need a status too
		const chainMembers = new Set(
			doneChains.flat().map((session) => session.id),
		);
		fillStatus(
			listSnapshot.ids.filter((id) => {
				const summary = listSnapshot.byId[id];
				if (
					summary === undefined ||
					summary.origin === "subagent" ||
					summary.projectionValues?.kanban !== undefined
				)
					return false;
				if (chainMembers.has(id)) return true;
				if (selectedWorkspace)
					return isSessionInWorkspace(summary, selectedWorkspace);
				return !(
					isUngroupedSelected &&
					board.workspaces.some((workspace) =>
						isSessionInWorkspace(summary, workspace),
					)
				);
			}),
		);
	}, [
		selectedWorkspace,
		isUngroupedSelected,
		board.workspaces,
		listSnapshot,
		doneChains,
		workspacePhase,
		liveSearch,
		fillStatus,
	]);

	const shown = useMemo(() => {
		// edge case: a Done session is shown with its chain, even when only a relative matches
		const chained = new Set(doneChains.flat().map((session) => session.id));
		return {
			todo: filterKanbanSessionsByTitle(partitioned.todo, titleFilter),
			active: filterKanbanSessionsByTitle(partitioned.active, titleFilter),
			review: filterKanbanSessionsByTitle(partitioned.review, titleFilter),
			done: partitioned.done.filter((session) => chained.has(session.id)),
		};
	}, [partitioned, titleFilter, doneChains]);

	// edge case: built from the unfiltered lanes, so a title filter never narrows a content search
	const searchScope = JSON.stringify(
		partitioned.todo
			.concat(partitioned.active, partitioned.review, partitioned.done)
			.map((session) => session.id)
			.sort(),
	);

	useEffect(() => {
		setSearchState({ status: "pending" });
		if (query === "" || searchSessions === undefined) return;
		const controller = new AbortController();
		const sessionIds = searchRequestSchema.shape.sessionIds.parse(
			JSON.parse(searchScope),
		);
		let retryDelay = 500;
		const run = (continuation: boolean) => {
			void searchSessions(
				{
					query,
					sessionIds,
					role: searchRole,
					...(continuation ? { continuation: true } : {}),
				},
				controller.signal,
			).then((result) => {
				if (controller.signal.aborted) return;
				// edge case: wait for full index coverage so the board shows all results or none
				if (
					result.ok &&
					!result.value.complete &&
					result.value.progress?.state === "indexing"
				) {
					setSearchState({
						status: "indexing",
						query,
						role: searchRole,
						scope: searchScope,
						workspaceId: effectiveWorkspaceId,
					});
					timer = setTimeout(() => run(true), retryDelay);
					retryDelay = Math.min(retryDelay * 2, 4000);
					return;
				}
				setSearchState({
					status: "settled",
					query,
					role: searchRole,
					scope: searchScope,
					workspaceId: effectiveWorkspaceId,
					result,
				});
			});
		};
		let timer = setTimeout(() => run(false), 250);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [query, searchRole, searchSessions, searchScope, effectiveWorkspaceId]);

	const isIndexing =
		searchState.status === "indexing" &&
		searchState.query === query &&
		searchState.role === searchRole &&
		searchState.workspaceId === effectiveWorkspaceId &&
		searchState.scope === searchScope;

	const searchResult =
		searchState.status === "settled" &&
		searchState.query === query &&
		searchState.role === searchRole &&
		searchState.workspaceId === effectiveWorkspaceId &&
		searchState.scope === searchScope
			? searchState.result
			: undefined;

	const searchHits = useMemo(() => {
		if (
			searchResult === undefined ||
			!searchResult.ok ||
			!searchResult.value.complete
		)
			return [];
		const byId = new Map(
			(["todo", "active", "review", "done"] as const).flatMap((lane) =>
				partitioned[lane].map((session) => [session.id, { session, lane }]),
			),
		);
		return sortKanbanSearchHits(
			searchResult.value.items.flatMap((item) => {
				const entry = byId.get(item.sessionId);
				return entry === undefined
					? []
					: [{ ...entry, snippet: item.snippet, highlights: item.highlights }];
			}),
		);
	}, [searchResult, partitioned]);

	const [focusedId, setFocusedId] = useState<SessionId | undefined>(
		() => searchViewStore.getSnapshot().focusedId,
	);
	const focusedHit =
		searchHits.find((hit) => hit.session.id === focusedId) ?? searchHits[0];
	const focusedHitId = focusedHit?.session.id;
	// edge case: opening a result unmounts the pane, so the effective focus has to live outside it
	useEffect(() => {
		searchViewStore.set({
			query: searchQuery,
			focusedId: focusedHitId,
			workspaceId: effectiveWorkspaceId,
			mode: searchMode,
		});
	}, [
		searchQuery,
		focusedHitId,
		effectiveWorkspaceId,
		searchMode,
		searchViewStore,
	]);
	// edge case: arrowing through results must not open every session, so the preview trails focus
	const [previewId, setPreviewId] = useState<SessionId | undefined>();
	useEffect(() => {
		const timer = setTimeout(() => setPreviewId(focusedHitId), 150);
		return () => clearTimeout(timer);
	}, [focusedHitId]);

	const [jump, setJump] = useState<KanbanJump | undefined>();
	// edge case: selecting a session alone must open it at its own reading position
	// biome-ignore lint/correctness/useExhaustiveDependencies: all three are reset triggers
	useEffect(() => setJump(undefined), [focusedHitId, query, searchRole]);

	useEffect(() => {
		setLoadMoreRequest(null);
		if (
			query === "" ||
			searchSessionEvents === undefined ||
			previewId === undefined ||
			previewId !== focusedHitId ||
			searchResult === undefined ||
			!searchResult.ok
		) {
			return;
		}
		const controller = new AbortController();
		void searchSessionEvents(
			{ query, role: searchRole, sessionId: previewId },
			controller.signal,
		).then((result) => {
			if (controller.signal.aborted) return;
			if (result.ok) {
				setEventSearch({
					query,
					role: searchRole,
					sessionId: previewId,
					items: result.value.items,
					nextCursor: result.value.complete
						? result.value.nextCursor
						: undefined,
					complete: result.value.complete,
				});
			} else {
				setEventSearch({
					query,
					role: searchRole,
					sessionId: previewId,
					items: [],
					complete: true,
					error: result.error.message,
				});
			}
		});
		return () => {
			controller.abort();
		};
	}, [
		query,
		searchRole,
		previewId,
		focusedHitId,
		searchResult,
		searchSessionEvents,
	]);

	useEffect(() => {
		if (
			loadMoreRequest === null ||
			searchSessionEvents === undefined ||
			loadMoreRequest.query !== query ||
			loadMoreRequest.role !== searchRole ||
			previewId === undefined ||
			loadMoreRequest.sessionId !== previewId ||
			previewId !== focusedHitId
		) {
			return;
		}
		const { cursor, baseItems } = loadMoreRequest;
		const controller = new AbortController();
		void searchSessionEvents(
			{ query, role: searchRole, sessionId: previewId, cursor },
			controller.signal,
		).then((result) => {
			if (controller.signal.aborted) return;
			setLoadMoreRequest(null);
			if (result.ok) {
				const seen = new Set(baseItems.map((item) => item.seq));
				const appended = result.value.items.filter(
					(item) => !seen.has(item.seq),
				);
				setEventSearch({
					query,
					role: searchRole,
					sessionId: previewId,
					items: result.value.complete ? [...baseItems, ...appended] : [],
					nextCursor: result.value.complete
						? result.value.nextCursor
						: undefined,
					complete: result.value.complete,
				});
			} else {
				setEventSearch({
					query,
					role: searchRole,
					sessionId: previewId,
					items: baseItems,
					nextCursor: cursor,
					complete: true,
					error: result.error.message,
				});
			}
		});
		return () => {
			controller.abort();
		};
	}, [
		loadMoreRequest,
		query,
		searchRole,
		previewId,
		focusedHitId,
		searchSessionEvents,
	]);

	const activeEventSearch =
		eventSearch !== null &&
		eventSearch.query === query &&
		eventSearch.role === searchRole &&
		eventSearch.sessionId === focusedHitId
			? eventSearch
			: undefined;

	const sessionMatches: KanbanSessionMatches | undefined =
		focusedHitId === undefined
			? undefined
			: {
					loading: activeEventSearch === undefined,
					loadingMore:
						loadMoreRequest !== null &&
						loadMoreRequest.query === query &&
						loadMoreRequest.role === searchRole &&
						loadMoreRequest.sessionId === focusedHitId,
					items: activeEventSearch?.items ?? [],
					hasMore: activeEventSearch?.nextCursor !== undefined,
					complete: activeEventSearch?.complete ?? true,
					error: activeEventSearch?.error,
					onLoadMore: () => {
						if (
							activeEventSearch === undefined ||
							activeEventSearch.nextCursor === undefined ||
							loadMoreRequest !== null
						) {
							return;
						}
						setLoadMoreRequest({
							query,
							role: searchRole,
							sessionId: activeEventSearch.sessionId,
							cursor: activeEventSearch.nextCursor,
							baseItems: activeEventSearch.items,
						});
					},
				};

	const clearSearch = () => {
		setSearchQuery("");
		setSearchMode(undefined);
	};

	const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (text === "") return;
		if (event.key === "Escape") {
			clearSearch();
			return;
		}
		if (query === "") return;
		if (event.key === "Enter" && focusedHitId !== undefined) {
			selectSession(focusedHitId);
			return;
		}
		const step =
			event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
		if (step === 0 || searchHits.length === 0) return;
		event.preventDefault();
		const index = searchHits.findIndex(
			(hit) => hit.session.id === focusedHitId,
		);
		const next = Math.min(Math.max(index + step, 0), searchHits.length - 1);
		setFocusedId(searchHits[next].session.id);
	};

	const isSearching = query !== "";
	let searchMessage = "";
	if (isSearching && searchResult !== undefined) {
		if (!searchResult.ok) {
			searchMessage = `Search failed: ${searchResult.error.message}`;
		} else if (!searchResult.value.complete) {
			searchMessage =
				"Search is unavailable because the session index is incomplete.";
		} else if (searchResult.value.hasMore) {
			searchMessage = `Search limited to ${searchResultLimit} sessions in this workspace. Narrow your query.`;
		} else if (searchHits.length === 0) {
			searchMessage = "No matching sessions in this workspace.";
		}
	} else if (
		titleFilter !== "" &&
		Object.values(shown).every((lane) => lane.length === 0)
	) {
		searchMessage =
			searchSessions === undefined
				? "No matching titles."
				: "No matching titles. Select Messages to search their contents.";
	}

	const handleDropSession = async (
		sessionId: SessionId,
		targetLane: KanbanLane,
	) => {
		setActiveDragSourceLane(undefined);
		const summary = listSnapshot.byId[sessionId];
		const record = summary?.projectionValues?.kanban;
		if (!summary || !record) return;

		const sourceLane = board.getLane(sessionId);
		if (!isKanbanTransitionAllowed(sourceLane, targetLane)) return;

		if (targetLane === "todo") {
			await holdSession(sessionId);
		} else if (targetLane === "review") {
			if (sourceLane === "done") {
				await reopen(sessionId);
			} else {
				await unholdSession(sessionId);
			}
		} else if (targetLane === "active") {
			if (summary.blank) {
				await startPreparedTask(sessionId, record.prompt ?? "");
			} else if (record.heldAt !== undefined) {
				await unholdSession(sessionId);
			}
		} else if (targetLane === "done") {
			await markDone(sessionId);
		}
	};

	const handleTogglePin = useCallback(
		async (sessionId: SessionId) => {
			const summary = listSnapshot.byId[sessionId];
			const record = summary?.projectionValues?.kanban;
			if (!record) return;
			if (record.pinnedAt !== undefined) {
				await unpinSession(sessionId);
			} else {
				await pinSession(sessionId);
			}
		},
		[listSnapshot.byId, pinSession, unpinSession],
	);

	return (
		<div className="dsh-kanban-pane">
			<div className="dsh-kanban-topbar">
				<div className="dsh-kanban-topbar-left">
					<div className="dsh-kanban-title" title="Kanban">
						<KanbanIcon size={18} />
					</div>
					{workspaces.length > 0 && (
						<div className="dsh-kanban-workspace-scroll">
							{workspaces.map((ws) => {
								const label =
									ws.title || workspaceTitleOf(ws.path) || ws.workspaceId;
								const counts = workspaceCounts.get(ws.workspaceId);
								const running = counts ? counts.running : 0;
								const inReview = counts ? counts.inReview : 0;
								const alerts = counts ? counts.alerts : 0;
								return (
									<button
										key={ws.workspaceId}
										type="button"
										onClick={() => handleSelectWorkspace(ws.workspaceId)}
										className={`dsh-kanban-ws-btn ${effectiveWorkspaceId === ws.workspaceId ? "active" : ""}`}
										title={ws.path}
									>
										<span>{label}</span>
										{(running > 0 || inReview > 0 || alerts > 0) && (
											<span className="dsh-kanban-ws-badges">
												{running > 0 && (
													<span
														className="dsh-kanban-ws-badge dsh-kanban-ws-badge-top"
														title={`${running} running`}
													>
														{running}
													</span>
												)}
												{alerts > 0 && (
													<span
														className="dsh-kanban-ws-badge dsh-kanban-ws-badge-alert"
														title={`${alerts} requiring attention`}
													>
														{alerts}
													</span>
												)}
												{inReview > 0 && (
													<span
														className="dsh-kanban-ws-badge dsh-kanban-ws-badge-bottom"
														title={`${inReview} in review`}
													>
														{inReview}
													</span>
												)}
											</span>
										)}
									</button>
								);
							})}
							{(isUngroupedSelected ||
								Object.values(listSnapshot.byId).some(
									(s) =>
										s && !workspaces.some((w) => isSessionInWorkspace(s, w)),
								)) && (
								<button
									type="button"
									onClick={() => handleSelectWorkspace("ungrouped")}
									className={`dsh-kanban-ws-btn ${effectiveWorkspaceId === "ungrouped" ? "active" : ""}`}
									title="Other Sessions"
								>
									<span>Other Sessions</span>
								</button>
							)}
						</div>
					)}
				</div>
			</div>

			<div className="dsh-kanban-controls">
				<button
					type="button"
					className="dsh-kanban-btn-start"
					onClick={handleStartTask}
					disabled={isStarting}
					title="Start task immediately with native prompt input"
				>
					{isStarting ? "Starting..." : "+ Start task"}
				</button>
				<button
					type="button"
					className="dsh-kanban-btn-prepare"
					onClick={() => setIsPreparingTask(true)}
					title="Prepare task with prompt"
				>
					Prepare task
				</button>
				<div className="dsh-kanban-search-box">
					<svg
						className="dsh-kanban-search-icon"
						width="14"
						height="14"
						viewBox="0 0 16 16"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
						strokeLinejoin="round"
						aria-hidden="true"
					>
						<circle cx="7" cy="7" r="4.5" />
						<path d="M10.5 10.5L14 14" />
					</svg>
					<input
						type="search"
						className="dsh-kanban-search-input"
						placeholder="Search sessions..."
						value={searchQuery}
						onChange={(e) => {
							setSearchQuery(e.target.value);
							// edge case: an emptied query hides the mode control, so it must return to titles
							if (e.target.value.trim() === "") setSearchMode(undefined);
						}}
						onKeyDown={handleSearchKeyDown}
						aria-label="Search sessions"
					/>
				</div>
				{text !== "" && searchSessions !== undefined && (
					<fieldset
						className="dsh-kanban-search-roles"
						aria-label="Search scope"
					>
						{SEARCH_MODE_OPTIONS.map(({ label, hint, mode }) => (
							<button
								key={label}
								type="button"
								className={`dsh-kanban-search-role ${searchMode === mode ? "is-active" : ""}`}
								aria-pressed={searchMode === mode}
								title={hint}
								onClick={() => setSearchMode(mode)}
							>
								{label}
							</button>
						))}
					</fieldset>
				)}
			</div>

			{searchMessage && (
				<div className="dsh-kanban-search-status" role="status">
					{searchMessage}
				</div>
			)}

			<div
				className="dsh-kanban-scroll"
				aria-busy={isSearching && searchResult === undefined}
			>
				{isSearching ? (
					<KanbanSearchResults
						hits={searchHits}
						query={query}
						focusedId={focusedHitId}
						initialScrollTop={searchViewStore.getResultsScrollTop()}
						onResultsScroll={(scrollTop) =>
							searchViewStore.setResultsScrollTop(scrollTop)
						}
						matches={sessionMatches}
						preview={
							previewId !== undefined && previewId === focusedHitId
								? renderPreview(previewId, jump)
								: null
						}
						onJump={(seq) => {
							// edge case: an implicit first-row selection would follow a re-sort and drop the jump
							setFocusedId(focusedHitId);
							setJump({ seq, query });
						}}
						searching={searchResult === undefined}
						searchingLabel={isIndexing ? "Indexing sessions…" : undefined}
						hasError={
							searchResult !== undefined &&
							(!searchResult.ok || !searchResult.value.complete)
						}
						onFocus={setFocusedId}
						onOpen={selectSession}
						onClear={clearSearch}
					/>
				) : (
					<div className="dsh-kanban-board">
						<KanbanSection
							lane="todo"
							title="To Do"
							sessions={shown.todo}
							selectedSessionId={currentSessionId}
							isPreparing={isPreparingTask}
							activeDragSourceLane={activeDragSourceLane}
							getAlert={board.getAlert}
							onSelect={selectSession}
							onOpenLink={openSessionLink}
							onDropSession={handleDropSession}
							onDragStart={handleDragStart}
							onDragEnd={handleDragEnd}
							onSubmitPrepare={handlePrepareTask}
							onCancelPrepare={() => setIsPreparingTask(false)}
						/>

						<KanbanSection
							lane="active"
							title="Active"
							sessions={shown.active}
							selectedSessionId={currentSessionId}
							activeDragSourceLane={activeDragSourceLane}
							getAlert={board.getAlert}
							onSelect={selectSession}
							onOpenLink={openSessionLink}
							onDropSession={handleDropSession}
							onDragStart={handleDragStart}
							onDragEnd={handleDragEnd}
						/>

						<KanbanSection
							lane="review"
							title="Review"
							sessions={shown.review}
							selectedSessionId={currentSessionId}
							activeDragSourceLane={activeDragSourceLane}
							getAlert={board.getAlert}
							onSelect={selectSession}
							onOpenLink={openSessionLink}
							onDropSession={handleDropSession}
							onDragStart={handleDragStart}
							onDragEnd={handleDragEnd}
						/>

						<KanbanSection
							lane="done"
							title="Done"
							sessions={shown.done}
							chains={doneChains}
							expandChains={titleFilter !== ""}
							getLane={board.getLane}
							visibleLimit={DONE_LANE_VISIBLE_LIMIT}
							selectedSessionId={currentSessionId}
							activeDragSourceLane={activeDragSourceLane}
							getAlert={board.getAlert}
							onSelect={selectSession}
							onOpenLink={openSessionLink}
							onDropSession={handleDropSession}
							onDragStart={handleDragStart}
							onDragEnd={handleDragEnd}
							onTogglePin={handleTogglePin}
						/>
					</div>
				)}
			</div>

			{activeDragSourceLane !== undefined && (
				<div
					className={`dsh-kanban-recycle-bin ${isRecycleOver ? "is-drag-over" : ""}`}
					onDragOver={(e) => {
						e.preventDefault();
						e.dataTransfer.dropEffect = "move";
						if (!isRecycleOver) setIsRecycleOver(true);
					}}
					onDragLeave={() => setIsRecycleOver(false)}
					onDrop={async (e) => {
						e.preventDefault();
						setIsRecycleOver(false);
						setActiveDragSourceLane(undefined);
						const rawId = e.dataTransfer.getData("text/plain");
						const sessionId = rawId as SessionId;
						if (sessionId && listSnapshot.byId[sessionId]) {
							await deleteSession(sessionId);
						}
					}}
				>
					<span>🗑️</span>
					<span>Drop here to remove from board</span>
				</div>
			)}
		</div>
	);
}
