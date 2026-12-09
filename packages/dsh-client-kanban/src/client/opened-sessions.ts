/**
 * Purpose: Own when the user opened each session, and what follows a closed one.
 * Contract:
 * - Inputs: Session workspace, session/workspace/status stores and the active panel.
 * - Outputs: A persisted observable `id -> openedAt` map and the workspace's next-view answer.
 * - Throws / Errors: Storage errors are ignored; workspace errors propagate.
 */
import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import { departedAtOf, deriveKanbanBoard, isDeparted } from "./store.ts";

export const OPENED_STORAGE_KEY = "dsh-client-kanban:opened:v2";

type Opened = ReadonlyMap<SessionId, number>;

function readStored(fallback: Opened): Opened {
	try {
		const value: unknown = JSON.parse(
			localStorage.getItem(OPENED_STORAGE_KEY) ?? "{}",
		);
		if (typeof value !== "object" || value === null) return fallback;
		return new Map(
			Object.entries(value).filter(
				(entry): entry is [SessionId, number] => typeof entry[1] === "number",
			),
		);
	} catch {
		return fallback;
	}
}

export function createOpenedStore() {
	let entries = readStored(new Map());
	let unsaved = false;
	const listeners = new Set<() => void>();
	const publish = (next: Opened) => {
		entries = next;
		for (const listener of listeners) listener();
	};
	/** A write starts from storage, so another window's entries survive it. */
	const write = (change: (next: Map<SessionId, number>) => boolean) => {
		// edge case: after a failed save, storage is behind this page's list
		const next = new Map(unsaved ? entries : readStored(entries));
		if (!change(next)) return;
		try {
			localStorage.setItem(
				OPENED_STORAGE_KEY,
				JSON.stringify(Object.fromEntries(next)),
			);
			unsaved = false;
		} catch {
			// storage isolation: the list still works for this page
			unsaved = true;
		}
		publish(next);
	};
	return {
		getSnapshot: () => entries,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		reload: () => publish(readStored(entries)),
		open: (id: SessionId, openedAt: number) =>
			write((next) => {
				next.set(id, openedAt);
				return true;
			}),
		remove: (matches: (id: SessionId, openedAt: number) => boolean) =>
			write((next) => {
				const size = next.size;
				for (const [id, openedAt] of next)
					if (matches(id, openedAt)) next.delete(id);
				return next.size !== size;
			}),
	};
}

export function trackOpenedSessions({
	tabs,
	opened,
	panel,
	sessionsList,
	workspacesList,
	sessionStatus,
}: {
	readonly tabs: Pick<
		ISessionTabs,
		"getSnapshot" | "subscribe" | "close" | "setNextView" | "onSelect"
	>;
	readonly opened: ReturnType<typeof createOpenedStore>;
	readonly panel: ObservableSnapshot<{ readonly activePanelId: string | null }>;
	readonly sessionsList: ObservableSnapshot<SessionListState>;
	readonly workspacesList: ObservableSnapshot<WorkspaceSnapshot>;
	readonly sessionStatus: ObservableSnapshot<SessionStatusSnapshot>;
}): () => void {
	/** The rows when the shown session was last among them. */
	let lastRows: readonly SessionId[] = [];
	let syncing = false;

	const recordOf = (id: SessionId) =>
		sessionsList.getSnapshot().byId[id]?.projectionValues?.kanban;

	const read = () => {
		const list = sessionsList.getSnapshot();
		const workspaces = workspacesList.getSnapshot();
		const board = deriveKanbanBoard(
			list,
			workspaces.items,
			sessionStatus.getSnapshot(),
			Date.now(),
			opened.getSnapshot(),
		);
		return {
			live: board.liveSessionIds,
			rows: board.sidebarSessions.map((session) => session.id),
			isGone: (id: SessionId) =>
				workspaces.archivedSessionIds.includes(id) ||
				(list.phase === "ready" && list.byId[id] === undefined),
		};
	};

	tabs.setNextView((closedId) => {
		const { rows, isGone } = read();
		// edge case: a finished or deleted row has already left; use the order the user last saw
		const order =
			[rows, lastRows].find((ids) => ids.includes(closedId)) ?? rows;
		const index = order.indexOf(closedId);
		const next = [...order.slice(index + 1), ...order.slice(0, index)].find(
			(id) => rows.includes(id) && !isGone(id),
		);
		return next === undefined ? { panelId: "kanban" } : { sessionId: next };
	});

	const update = () => {
		const { selectedId: shown, native } = tabs.getSnapshot();
		const { live, rows } = read();
		const { archivedSessionIds } = workspacesList.getSnapshot();
		const departed = (id: SessionId, openedAt: number | undefined) =>
			!live.has(id) && isDeparted(recordOf(id), openedAt);
		// edge case: another window can list a session this one has not received, so a missing one is kept
		opened.remove(
			(id, openedAt) =>
				archivedSessionIds.includes(id) || departed(id, openedAt),
		);
		if (shown === undefined) return;
		if (rows.includes(shown)) lastRows = rows;
		// edge case: the board, settings and the native view must not be moved; returning syncs again
		if (native || panel.getSnapshot().activePanelId !== "session-tabs") return;
		if (!departed(shown, opened.getSnapshot().get(shown))) return;
		tabs.close(shown);
	};

	const sync = () => {
		// edge case: pruning and closing publish updates while the closed session still reads as shown
		if (syncing) return;
		syncing = true;
		try {
			update();
		} finally {
			syncing = false;
		}
	};

	const offs = [
		tabs.onSelect((id) => {
			const departedAt = departedAtOf(recordOf(id));
			// edge case: a Done time from a device whose clock runs ahead must not block opening
			opened.open(
				id,
				departedAt === undefined
					? Date.now()
					: Math.max(Date.now(), departedAt + 1),
			);
		}),
		tabs.subscribe(sync),
		panel.subscribe(sync),
		sessionsList.subscribe(sync),
		workspacesList.subscribe(sync),
		sessionStatus.subscribe(sync),
		opened.subscribe(sync),
	];
	sync();
	return () => {
		for (const off of offs) off();
		tabs.setNextView(undefined);
	};
}
