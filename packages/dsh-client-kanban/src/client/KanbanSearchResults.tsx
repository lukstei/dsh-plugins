import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { SessionActivityDot } from "@lukstei/dsh-util/client/SessionActivityDot.tsx";
import { formatAge } from "@lukstei/dsh-util/time";
import { type ReactNode, useCallback, useRef, useState } from "react";
import type { KanbanHighlightSpan } from "../search.ts";
import type { KanbanLane } from "../types.ts";
import { KanbanLoading } from "./KanbanLoading.tsx";
import { getKanbanSessionTitle, getSessionTurnStart } from "./store.ts";

export interface KanbanSearchHit {
	readonly session: SessionSummary;
	readonly lane: KanbanLane;
	readonly snippet: string;
	readonly highlights: readonly KanbanHighlightSpan[];
}

export interface KanbanSearchEventMatch {
	readonly seq: number;
	readonly type: "user/message" | "assistant/message";
	readonly time: number;
	readonly snippet: string;
	readonly highlights: readonly KanbanHighlightSpan[];
}

export interface KanbanSessionMatches {
	readonly loading: boolean;
	readonly loadingMore: boolean;
	readonly items: readonly KanbanSearchEventMatch[];
	readonly hasMore: boolean;
	readonly complete: boolean;
	readonly error?: string;
	readonly onLoadMore: () => void;
}

const LANE_LABELS: Record<KanbanLane, string> = {
	todo: "To Do",
	active: "Active",
	review: "Review",
	done: "Done",
};

const MATCH_ROLE_LABELS: Record<KanbanSearchEventMatch["type"], string> = {
	"user/message": "User",
	"assistant/message": "Assistant",
};

/** Wrap provider UTF-16 highlight intervals in <mark> without disturbing offsets. */
function highlightSpans(
	text: string,
	highlights: readonly KanbanHighlightSpan[],
): ReactNode[] {
	if (highlights.length === 0) return [text];
	const parts: ReactNode[] = [];
	let end = 0;
	for (const span of highlights) {
		const from = Math.max(end, Math.min(span.start, text.length));
		const to = Math.max(from, Math.min(span.end, text.length));
		if (to <= from) continue;
		parts.push(text.slice(end, from));
		parts.push(<mark key={from}>{text.slice(from, to)}</mark>);
		end = to;
	}
	parts.push(text.slice(end));
	return parts;
}

function ChevronIcon({ expanded }: { readonly expanded: boolean }) {
	return (
		<svg
			width="12"
			height="12"
			viewBox="0 0 12 12"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			className={`dsh-kanban-chevron ${expanded ? "is-expanded" : ""}`}
		>
			<polyline points="4.25 2.5 7.75 6 4.25 9.5" />
		</svg>
	);
}

/**
 * Purpose: Replace the board while searching with a newest-first session list, the selected session's collapsible matches inside it, beside a read-only conversation preview.
 * Contract:
 * - Inputs: Ranked hits, the raw query key, the focused hit, optional per-session match list/pagination, the preview body, search/error flags, optional loading label, focus/open/jump/clear callbacks, the results list's remembered scroll offset (`initialScrollTop`) and a scroll reporter (`onResultsScroll`).
 * - Outputs: A spinner while searching; then focusable session rows with matching-message excerpts under the focused one (a click requests a preview jump), and a preview pane with an "Open session" action. The rows list applies `initialScrollTop` when it mounts and reports its own `scrollTop` as it scrolls.
 * - Throws / Errors: Never throws.
 */
export function KanbanSearchResults({
	hits,
	query,
	focusedId,
	matches,
	preview,
	searching,
	searchingLabel,
	hasError,
	onFocus,
	onOpen,
	onJump,
	onClear,
	initialScrollTop,
	onResultsScroll,
}: {
	readonly hits: readonly KanbanSearchHit[];
	readonly query: string;
	readonly focusedId?: SessionId;
	readonly matches?: KanbanSessionMatches;
	readonly preview: ReactNode;
	readonly searching?: boolean;
	readonly searchingLabel?: string;
	readonly hasError?: boolean;
	readonly onFocus: (id: SessionId) => void;
	readonly onOpen: (id: SessionId) => void;
	readonly onJump: (seq: number) => void;
	readonly onClear?: () => void;
	readonly initialScrollTop: number;
	readonly onResultsScroll: (scrollTop: number) => void;
}) {
	// edge case: keyed by query so a new search reopens the list
	const [collapsedQuery, setCollapsedQuery] = useState<string>();
	// edge case: the list remounts when a result opens, so its offset has to come from outside
	const attachedResults = useRef<HTMLUListElement | null>(null);
	const attachResults = useCallback(
		(node: HTMLUListElement | null) => {
			// a re-attached callback must not move a list the user has since scrolled
			if (node === null || node === attachedResults.current) return;
			attachedResults.current = node;
			node.scrollTop = initialScrollTop;
		},
		[initialScrollTop],
	);
	const matchesExpanded = collapsedQuery !== query;
	if (hits.length === 0) {
		if (searching) {
			return (
				<KanbanLoading
					label={searchingLabel ?? "Searching session contents…"}
				/>
			);
		}
		if (hasError || onClear === undefined) return null;
		return (
			<div className="dsh-kanban-results-empty">
				<p className="dsh-kanban-results-empty-hint">
					Try another keyword, switch workspace above, or return to the board.
				</p>
				<button
					type="button"
					className="dsh-kanban-btn-prepare"
					onClick={onClear}
				>
					Clear search
				</button>
			</div>
		);
	}

	const focused = hits.find((hit) => hit.session.id === focusedId);
	// edge case: the row keeps its snippet until the matches arrive, so selecting a session reflows once
	const loaded =
		matches !== undefined &&
		!matches.loading &&
		(matches.items.length > 0 ||
			matches.error !== undefined ||
			!matches.complete)
			? matches
			: undefined;
	const visibleMatches = loaded?.complete ? loaded.items : [];
	const showsMatches = matchesExpanded && visibleMatches.length > 0;
	const matchList = loaded !== undefined && (
		<div className="dsh-kanban-preview-matches">
			<button
				type="button"
				className="dsh-kanban-preview-matches-toggle"
				aria-expanded={matchesExpanded}
				onClick={() => setCollapsedQuery(matchesExpanded ? query : undefined)}
			>
				<span className="dsh-kanban-preview-matches-title">
					<ChevronIcon expanded={matchesExpanded} />
					<span>
						Matching messages
						{visibleMatches.length > 0 &&
							` (${visibleMatches.length}${loaded.hasMore ? "+" : ""})`}
					</span>
				</span>
			</button>
			{!loaded.complete && (
				<div className="dsh-kanban-preview-matches-error" role="status">
					Matching messages are unavailable because this session's index is
					incomplete.
				</div>
			)}
			{matchesExpanded && (
				<div className="dsh-kanban-preview-matches-body">
					<ul
						className="dsh-kanban-preview-matches-list"
						aria-label="Matching messages"
					>
						{visibleMatches.map((match) => (
							<li key={match.seq} className="dsh-kanban-preview-match-item">
								<button
									type="button"
									className="dsh-kanban-preview-match"
									onClick={() => onJump(match.seq)}
								>
									<span className="dsh-kanban-preview-match-meta">
										<span
											className={`dsh-kanban-preview-role is-${match.type === "user/message" ? "user" : "assistant"}`}
										>
											{MATCH_ROLE_LABELS[match.type]}
										</span>
										<span className="dsh-kanban-preview-match-time">
											{formatAge(match.time)}
										</span>
									</span>
									<span className="dsh-kanban-preview-match-snippet">
										{highlightSpans(match.snippet, match.highlights)}
									</span>
								</button>
							</li>
						))}
					</ul>
					{loaded.error !== undefined && (
						<div className="dsh-kanban-preview-matches-error" role="status">
							Could not load all matches: {loaded.error}
						</div>
					)}
					{loaded.complete && loaded.hasMore && (
						<button
							type="button"
							className="dsh-kanban-btn-more-matches"
							disabled={loaded.loadingMore}
							onClick={loaded.onLoadMore}
						>
							{loaded.loadingMore ? "Loading…" : "Show more matches"}
						</button>
					)}
				</div>
			)}
		</div>
	);

	return (
		<div className="dsh-kanban-results-layout">
			<div className="dsh-kanban-results-col">
				<div className="dsh-kanban-results-head">
					<span className="dsh-kanban-results-count">
						{hits.length} {hits.length === 1 ? "session" : "sessions"}
					</span>
					<span className="dsh-kanban-results-hint">↑↓ navigate · ↵ open</span>
				</div>
				<ul
					ref={attachResults}
					className="dsh-kanban-results"
					aria-label="Search results"
					onScroll={(event) => onResultsScroll(event.currentTarget.scrollTop)}
				>
					{hits.map(({ session, lane, snippet, highlights }) => (
						<li key={session.id}>
							<button
								type="button"
								className={`dsh-kanban-result ${session.id === focusedId ? "is-focused" : ""}`}
								aria-current={session.id === focusedId}
								onClick={() => onFocus(session.id)}
								onDoubleClick={() => onOpen(session.id)}
							>
								<span className="dsh-kanban-result-head">
									<span className="dsh-kanban-result-title">
										{getKanbanSessionTitle(session)}
									</span>
									<span className="dsh-kanban-result-meta">
										<SessionActivityDot state={lane} />
										{LANE_LABELS[lane]} ·{" "}
										{formatAge(getSessionTurnStart(session))}
									</span>
								</span>
								{!(session.id === focusedId && showsMatches) && (
									<span className="dsh-kanban-result-snippet">
										{highlightSpans(snippet, highlights)}
									</span>
								)}
							</button>
							{session.id === focusedId && matchList}
						</li>
					))}
				</ul>
			</div>
			{focused !== undefined && (
				<section className="dsh-kanban-preview" aria-label="Session preview">
					<div className="dsh-kanban-preview-head">
						<div className="dsh-kanban-preview-identity">
							<span className="dsh-kanban-preview-title">
								{getKanbanSessionTitle(focused.session)}
							</span>
							<span className="dsh-kanban-preview-meta">
								<SessionActivityDot state={focused.lane} />
								<span>{LANE_LABELS[focused.lane]}</span>
								<span aria-hidden="true">·</span>
								<span>{formatAge(getSessionTurnStart(focused.session))}</span>
							</span>
						</div>
						<button
							type="button"
							className="dsh-kanban-btn-open-session"
							onClick={() => onOpen(focused.session.id)}
						>
							<span>Open session</span>
							<kbd className="dsh-kanban-kbd">↵</kbd>
						</button>
					</div>
					<div className="dsh-kanban-preview-body">
						{preview ?? <KanbanLoading label="Loading preview…" />}
					</div>
				</section>
			)}
		</div>
	);
}
