/** Page-lifetime memory of the board search, so leaving the board and returning keeps it. */
import type { WorkspaceId } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { KanbanSearchRole } from "../search.ts";

/** What the query searches besides titles; `messages` is both roles. Unset filters the board by title. */
export type KanbanSearchMode = "messages" | KanbanSearchRole;

export interface KanbanSearchView {
	readonly query: string;
	readonly focusedId?: SessionId;
	readonly workspaceId?: WorkspaceId | "ungrouped";
	readonly mode?: KanbanSearchMode;
}

const EMPTY_SEARCH_VIEW: KanbanSearchView = { query: "" };

/**
 * Purpose: Hold the board search query, focused result, workspace identity and results scroll offset across pane remounts without writing storage.
 * Contract:
 * - Inputs: `set` receives the current query, focused session and workspace; a query that is empty after trimming clears the focus.
 * - Outputs: `getSnapshot` returns the latest view; `getResultsScrollTop` the offset of its result list. `set` resets that offset when the trimmed query or the workspace changes, `setResultsScrollTop` records a new one. A fresh page or module load starts empty.
 * - Throws / Errors: Never throws.
 */
export class KanbanSearchViewStore {
	private view: KanbanSearchView = EMPTY_SEARCH_VIEW;
	private resultsScrollTop = 0;

	getSnapshot = (): KanbanSearchView => this.view;

	set = (next: KanbanSearchView): void => {
		const query = next.query.trim();
		// edge case: a cleared search must not resurrect the session or the mode it last used
		const mode = query === "" ? undefined : next.mode;
		const view =
			query === "" || next.focusedId === undefined
				? { query: next.query, workspaceId: next.workspaceId, mode }
				: {
						query: next.query,
						focusedId: next.focusedId,
						workspaceId: next.workspaceId,
						mode,
					};
		// edge case: a changed query, mode or workspace is a different result list, so the old pixel offset does not apply
		if (
			query !== this.view.query.trim() ||
			mode !== this.view.mode ||
			next.workspaceId !== this.view.workspaceId
		) {
			this.resultsScrollTop = 0;
		}
		this.view = view;
	};

	getResultsScrollTop = (): number => this.resultsScrollTop;

	setResultsScrollTop = (scrollTop: number): void => {
		this.resultsScrollTop = scrollTop;
	};
}
