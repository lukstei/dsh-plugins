import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { type ReactNode, useState } from "react";
import type { KanbanLane } from "../types.ts";
import { KanbanStatusDot } from "./KanbanStatusDot.tsx";
import {
	formatRelativeTime,
	getKanbanSessionTitle,
	getSessionRecency,
} from "./store.ts";

export interface KanbanSearchHit {
	readonly session: SessionSummary;
	readonly lane: KanbanLane;
	readonly snippet: string;
}

export interface KanbanSearchEventMatch {
	readonly seq: number;
	readonly type: "user/message" | "assistant/message";
	readonly time: number;
	readonly snippet: string;
}

export interface KanbanSessionMatches {
	readonly loading: boolean;
	readonly loadingMore: boolean;
	readonly items: readonly KanbanSearchEventMatch[];
	readonly hasMore: boolean;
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
	"user/message": "You",
	"assistant/message": "Assistant",
};

const escapeRegExp = (text: string): string =>
	text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeSnippet = (text: string): string =>
	text.replace(/\s+/g, " ").trim();

/** Wrap every query term occurrence in <mark>; terms are literal, case-insensitive. */
function highlight(text: string, query: string) {
	const terms = query.split(/\s+/).filter((term) => term !== "");
	if (terms.length === 0) return text;
	const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
	// edge case: split with one capture group puts matches at odd indexes
	return text.split(pattern).map((part, index) =>
		index % 2 === 1 ? (
			// biome-ignore lint/suspicious/noArrayIndexKey: static derived text
			<mark key={index}>{part}</mark>
		) : (
			part
		),
	);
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
 * Purpose: Replace the board while searching with a newest-first session list beside a collapsible match disclosure and read-only conversation preview.
 * Contract:
 * - Inputs: Ranked hits, the raw query for highlighting, the focused hit, optional per-session match list/pagination, the preview body, search/error flags, and focus/open/clear callbacks.
 * - Outputs: Focusable session rows alongside a preview pane with collapsible, expandable matching-message excerpts and an "Open session" action.
 * - Throws / Errors: Never throws.
 */
export function KanbanSearchResults({
	hits,
	query,
	focusedId,
	matches,
	preview,
	searching,
	hasError,
	onFocus,
	onOpen,
	onClear,
}: {
	readonly hits: readonly KanbanSearchHit[];
	readonly query: string;
	readonly focusedId?: SessionId;
	readonly matches?: KanbanSessionMatches;
	readonly preview: ReactNode;
	readonly searching?: boolean;
	readonly hasError?: boolean;
	readonly onFocus: (id: SessionId) => void;
	readonly onOpen: (id: SessionId) => void;
	readonly onClear?: () => void;
}) {
	const [matchesExpanded, setMatchesExpanded] = useState(true);
	const [expandedMatches, setExpandedMatches] = useState<ReadonlySet<string>>(
		() => new Set(),
	);

	const toggleMatch = (key: string) => {
		setExpandedMatches((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	if (hits.length === 0) {
		if (searching || hasError || onClear === undefined) return null;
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
	const matchItems = matches?.items ?? [];
	const showFallbackSnippet = matchItems.length === 0 && focused !== undefined;
	const matchCountLabel =
		matches && !matches.loading && matchItems.length > 0
			? ` (${matchItems.length}${matches.hasMore ? "+" : ""})`
			: "";

	return (
		<div className="dsh-kanban-results-layout">
			<div className="dsh-kanban-results-col">
				<div className="dsh-kanban-results-head">
					<span className="dsh-kanban-results-count">
						{hits.length} {hits.length === 1 ? "session" : "sessions"}
					</span>
					<span className="dsh-kanban-results-hint">↑↓ navigate · ↵ open</span>
				</div>
				<ul className="dsh-kanban-results" aria-label="Search results">
					{hits.map(({ session, lane, snippet }) => (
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
										<KanbanStatusDot state={lane} />
										{LANE_LABELS[lane]} ·{" "}
										{formatRelativeTime(getSessionRecency(session))}
									</span>
								</span>
								<span className="dsh-kanban-result-snippet">
									{highlight(normalizeSnippet(snippet), query)}
								</span>
							</button>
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
								<KanbanStatusDot state={focused.lane} />
								<span>{LANE_LABELS[focused.lane]}</span>
								<span aria-hidden="true">·</span>
								<span>
									{formatRelativeTime(getSessionRecency(focused.session))}
								</span>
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
					<div className="dsh-kanban-preview-matches">
						<button
							type="button"
							className="dsh-kanban-preview-matches-toggle"
							aria-expanded={matchesExpanded}
							onClick={() => setMatchesExpanded((open) => !open)}
						>
							<span className="dsh-kanban-preview-matches-title">
								<ChevronIcon expanded={matchesExpanded} />
								<span>Matching messages{matchCountLabel}</span>
							</span>
							{matches?.loading && (
								<span className="dsh-kanban-preview-matches-status">
									Loading…
								</span>
							)}
						</button>
						{matchesExpanded && (
							<div className="dsh-kanban-preview-matches-body">
								<ul
									className="dsh-kanban-preview-matches-list"
									aria-label="Matching messages"
								>
									{matchItems.map((match) => {
										const matchKey = `${focused.session.id}:${match.seq}`;
										const isExpanded = expandedMatches.has(matchKey);
										return (
											<li
												key={match.seq}
												className="dsh-kanban-preview-match-item"
											>
												<button
													type="button"
													className={`dsh-kanban-preview-match ${isExpanded ? "is-expanded" : ""}`}
													aria-expanded={isExpanded}
													onClick={() => toggleMatch(matchKey)}
												>
													<span className="dsh-kanban-preview-match-meta">
														<span
															className={`dsh-kanban-preview-role is-${match.type === "user/message" ? "user" : "assistant"}`}
														>
															{MATCH_ROLE_LABELS[match.type]}
														</span>
														<span className="dsh-kanban-preview-match-time">
															{formatRelativeTime(match.time)}
														</span>
													</span>
													<span
														className={`dsh-kanban-preview-match-snippet ${isExpanded ? "is-expanded" : ""}`}
													>
														{highlight(
															isExpanded
																? match.snippet.trim()
																: normalizeSnippet(match.snippet),
															query,
														)}
													</span>
												</button>
											</li>
										);
									})}
									{showFallbackSnippet && (
										<li className="dsh-kanban-preview-match-item">
											<div className="dsh-kanban-preview-match is-static">
												<span className="dsh-kanban-preview-match-snippet">
													{highlight(normalizeSnippet(focused.snippet), query)}
												</span>
											</div>
										</li>
									)}
								</ul>
								{matches?.error !== undefined && (
									<div
										className="dsh-kanban-preview-matches-error"
										role="status"
									>
										Could not load all matches: {matches.error}
									</div>
								)}
								{matches?.hasMore && (
									<button
										type="button"
										className="dsh-kanban-btn-more-matches"
										disabled={matches.loadingMore}
										onClick={matches.onLoadMore}
									>
										{matches.loadingMore ? "Loading…" : "Show more matches"}
									</button>
								)}
							</div>
						)}
					</div>
					<div className="dsh-kanban-preview-body">
						{preview ?? (
							<div className="dsh-kanban-preview-loading" role="status">
								Loading preview…
							</div>
						)}
					</div>
				</section>
			)}
		</div>
	);
}
