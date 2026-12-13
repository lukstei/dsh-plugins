/**
 * Purpose: The Sidecar card as one session panel section, in the session tabs panel and the native Session panel.
 * Contract:
 * - Inputs: the `sidecar` projection (the wire view) and the panel's owner props.
 * - Outputs: source-turn timeline rows, the current Request and Outcome, scoped failure notices, and the
 *   options button in its own row wherever the panel does not draw it in the section title.
 * - Errors: a failed jump is shown under its row, a failed update at the end of the card; card text renders as plain text.
 */
import {
	IconBranchOutlineRegular,
	IconCheckOutlineRegular,
	IconChevronDownOutlineRegular,
	IconChevronRightOutlineRegular,
	IconGoalOutlineRegular,
	IconQueueOutlineRegular,
	IconUserOutlineRegular,
	IconWarningTriangleOutlineRegular,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type {} from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-kanban/client-contract";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { quoteToComposer } from "@lukstei/dsh-util/client/quote.ts";
import { SessionActivityDot } from "@lukstei/dsh-util/client/SessionActivityDot.tsx";
import {
	sessionActivityOf,
	sessionAlertLabel,
	subagentPendingInteraction,
} from "@lukstei/dsh-util/client/session-activity.ts";
import { activeSubagentParentIds } from "@lukstei/dsh-util/hack/subagent-hierarchy";
import { shortSha } from "@lukstei/dsh-util/review";
import type {
	SidecarCard,
	SidecarCommit,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { formatAge } from "@lukstei/dsh-util/time";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { type ReactNode, useEffect, useId, useState } from "react";
import { ReplyIcon } from "./ReplyIcon.tsx";
import { RowOptionsMenu } from "./RowOptionsMenu.tsx";
import type { SidecarRevealOutcome, SidecarRevealTarget } from "./reveal.ts";
import { useRowVisibility } from "./row-visibility.ts";

/** The glyph of each row kind, with the label that names it; the Ladle story draws its legend from here. */
export const ROW_ICONS = {
	goal: { Icon: IconGoalOutlineRegular, label: "Goal" },
	question: { Icon: IconQueueOutlineRegular, label: "Goal refinement" },
	openProblem: {
		Icon: IconWarningTriangleOutlineRegular,
		label: "Open problem",
	},
	resolvedProblem: { Icon: IconCheckOutlineRegular, label: "Resolved problem" },
	commit: { Icon: IconBranchOutlineRegular, label: "Commit" },
	request: { Icon: IconUserOutlineRegular, label: "Request" },
} as const;

export type SidecarSectionProps = PropsRuntime<"sessionTabs.panel.section"> & {
	revealTurn: (target: SidecarRevealTarget) => Promise<SidecarRevealOutcome>;
	/** Whether this surface can open another session's window (the tabs workspace can). */
	canOpenForeign: boolean;
	/** Whether the panel draws the options button in the section title row instead of the card. */
	optionsInTitleRow: boolean;
	/** Opens a commit's review window; absent where no review window can open. */
	openReview?: ((scope: PresentedReviewScope) => void) | undefined;
};

/** One row's jump wiring: where the turn lives, and the surface action that shows it. */
interface RowJump {
	readonly target: SidecarRevealTarget;
	readonly foreign: boolean;
	readonly revealTurn: SidecarSectionProps["revealTurn"];
}

/** What pressing a row does instead of jumping to its turn. */
interface RowAction {
	readonly title: string;
	readonly run: () => void;
}

/** The current time, refreshed every minute so a stale card's age keeps counting. */
function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

/**
 * Render one plain-text row with a 16px leading glyph. The text wraps to three
 * lines unless `full` or `lines` is set. A row that knows its turn is a button that jumps to it;
 * when its text is clamped, a trailing chevron lifts the clamp instead.
 * @param props.text - the row's text.
 * @param props.icon - the row's icon; it carries the row's kind.
 * @param props.label - the icon's accessible name; never drawn as text.
 * @param props.full - always show the whole text, with no clamp.
 * @param props.lines - clamp to this many lines with an ellipsis and offer no expand control.
 * @param props.jump - the turn this row jumps to, when it has one.
 * @param props.action - a press action that takes precedence over the jump.
 * @param props.done - render the resolved style, e.g. a problem that was fixed.
 * @param props.nextStep - render the row as a next step of this kind: leading reply icon, emphasized when required.
 * @param props.system - render the card's own copy, not a model-written entry.
 * @returns the native panel row.
 */
function TextRow({
	text,
	icon,
	label,
	full,
	lines,
	jump,
	action,
	done,
	nextStep,
	system,
}: {
	text: string;
	icon?: ReactNode;
	label?: string;
	full?: boolean;
	lines?: 2;
	jump?: RowJump | undefined;
	action?: RowAction | undefined;
	done?: boolean;
	nextStep?: "required" | "optional";
	system?: boolean;
}) {
	const [element, setElement] = useState<HTMLSpanElement | null>(null);
	// The expanded text's own string: a patch that replaces the text folds the row.
	const [openText, setOpenText] = useState<string | null>(null);
	const [clamped, setClamped] = useState(false);
	const [busy, setBusy] = useState(false);
	const [jumpFailed, setJumpFailed] = useState(false);
	const expanded = full === true || openText === text;
	useEffect(() => {
		// While expanded the whole text shows, so there is nothing to measure.
		if (element === null || expanded || text.length === 0) return;
		const measure = (): void => {
			setClamped(element.scrollHeight > element.clientHeight + 1);
		};
		measure();
		// A narrower card or a new patch re-decides whether the clamp still cuts.
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => {
			observer.disconnect();
		};
	}, [element, expanded, text]);
	const leading =
		icon === undefined ? null : (
			<span
				data-row-part="icon"
				{...(label === undefined
					? { "aria-hidden": true }
					: { role: "img", "aria-label": label, title: label })}
			>
				{icon}
			</span>
		);
	const content =
		text.length === 0 ? null : (
			<span
				ref={setElement}
				data-row-part="content"
				data-expanded={expanded ? "true" : undefined}
				data-lines={lines}
				className={system === true ? "dsh-sidecar-system" : undefined}
			>
				{text}
			</span>
		);
	// The accessible label already says "Required next step", so the pill is decoration.
	const tag =
		nextStep === "required" ? (
			<span data-row-part="tag" aria-hidden="true">
				Required
			</span>
		) : null;
	const jumpable = jump !== undefined || action !== undefined;
	const toggle = () => setOpenText(expanded ? null : text);
	const press = () => {
		// edge case: a press that finishes a selection inside the row must not navigate.
		if (!selectionClearOf(element)) return;
		if (action !== undefined) {
			action.run();
			return;
		}
		if (jump === undefined) return;
		setJumpFailed(false);
		setBusy(true);
		void jump
			.revealTurn(jump.target)
			.then((outcome) => {
				setJumpFailed(outcome === "not-found" || outcome === "failed");
			})
			.finally(() => setBusy(false));
	};
	const title =
		action !== undefined
			? action.title
			: jump === undefined
				? undefined
				: jump.foreign
					? `Go to turn ${jump.target.turn} in the session it came from`
					: `Go to turn ${jump.target.turn}`;
	const body = jumpable ? (
		<button
			type="button"
			data-row-part="body"
			data-jump=""
			aria-busy={busy || undefined}
			aria-label={
				title === undefined
					? undefined
					: `${label === undefined ? "" : `${label} `}${text}. ${title}`
			}
			title={title}
			onClick={press}
		>
			{leading}
			{content}
			{tag}
		</button>
	) : (
		<span data-row-part="body">
			{leading}
			{content}
			{tag}
		</span>
	);
	const disclosure =
		full !== true && lines === undefined && (clamped || expanded) ? (
			<button
				type="button"
				data-row-part="trailing"
				className="dsh-sidecar-expand"
				aria-expanded={expanded}
				aria-label={expanded ? "Show less" : "Show full text"}
				title={expanded ? "Show less" : "Show full text"}
				onClick={toggle}
			>
				{expanded ? (
					<IconChevronDownOutlineRegular size={14} />
				) : (
					<IconChevronRightOutlineRegular size={14} />
				)}
			</button>
		) : null;
	return (
		<>
			<div
				data-session-panel-row=""
				data-done={done ? "" : undefined}
				data-next-step={nextStep}
			>
				{body}
				{disclosure}
			</div>
			{jumpFailed && (
				<p className="dsh-sidecar-error" role="status">
					Couldn’t show that turn. Try again.
				</p>
			)}
		</>
	);
}

/**
 * Render a row whose text is still being written. The row keeps its kind's glyph and the
 * loading dots stand in for the text, which assistive technology reads as "loading".
 * @param props.label - the row's kind, e.g. "Request".
 * @param props.icon - the leading glyph the row keeps.
 * @param props.title - optional hover title on the leading glyph.
 * @returns the native panel row.
 */
function LoadingRow({
	label,
	icon,
	title,
}: {
	label: string;
	icon: ReactNode;
	title?: string;
}) {
	return (
		<div data-session-panel-row="">
			<span data-row-part="body">
				<span data-row-part="icon" aria-hidden="true" title={title}>
					{icon}
				</span>
				<span data-row-part="content">
					<span className="dsh-sidecar-loading-dots" aria-hidden="true">
						<span />
						<span />
						<span />
					</span>
					<span className="dsh-sidecar-sr-only">{label}, loading</span>
				</span>
			</span>
		</div>
	);
}

/** A press that ends a selection inside the row must not navigate; reading the text wins. */
function selectionClearOf(element: Element | null): boolean {
	if (element === null || typeof document === "undefined") return true;
	const selection = document.getSelection();
	if (selection === null || selection.isCollapsed) return true;
	return !selection.containsNode(element, true);
}

/** The jump target a row may use on this surface; absent when nothing can show it. */
function resolveTarget(
	entry: {
		readonly session?: string | undefined;
		readonly turn?: number | undefined;
	},
	sessionId: SessionId,
	canOpenForeign: boolean,
):
	| { readonly target: SidecarRevealTarget; readonly foreign: boolean }
	| undefined {
	const { turn } = entry;
	// edge case: cards seeded before the source session was recorded hold negative turns.
	if (turn === undefined || turn < 1) return undefined;
	if (entry.session === undefined || entry.session === sessionId) {
		return { target: { session: sessionId, turn }, foreign: false };
	}
	if (!canOpenForeign) return undefined;
	return { target: { session: entry.session, turn }, foreign: true };
}

function Disclosure({
	label,
	expanded,
	toggle,
}: {
	label: string;
	expanded: boolean;
	toggle: () => void;
}) {
	return (
		<div data-session-panel-row="">
			<button
				type="button"
				data-row-part="body"
				aria-expanded={expanded}
				onClick={toggle}
			>
				<span data-row-part="icon" aria-hidden="true">
					{expanded ? (
						<IconChevronDownOutlineRegular size={14} />
					) : (
						<IconChevronRightOutlineRegular size={14} />
					)}
				</span>
				<span data-row-part="content">{label}</span>
			</button>
		</div>
	);
}

type TimelineEntry = SidecarCard["timeline"][number];
type Problem = SidecarCard["problems"][number];
type CommitRow = SidecarCommit & { readonly kind: "commit" };
type TimelineRow =
	| TimelineEntry
	| (Problem & { readonly kind: "problem" })
	| CommitRow;

function isResolvedProblem(entry: TimelineRow): boolean {
	return entry.kind === "problem" && entry.resolvedTurn !== undefined;
}

const RECENT_TURNS = 5;

/** Turn numbers are local to a source session, including after a handoff. */
function orderedTurns(card: SidecarCard, commits: readonly SidecarCommit[]) {
	const sessions = new Map<string | undefined, Map<number, TimelineRow[]>>();
	const unlocated: TimelineRow[] = [];
	const entries: TimelineRow[] = [
		...card.timeline,
		...card.problems.map((problem) => ({
			...problem,
			kind: "problem" as const,
		})),
		...commits.map((commit) => ({ ...commit, kind: "commit" as const })),
	];
	for (const entry of entries) {
		const { session, turn } = entry;
		if (
			turn === undefined ||
			turn < 1 ||
			(entry.kind === "problem" && entry.unlocated)
		) {
			unlocated.push(entry);
			continue;
		}
		let turns = sessions.get(session);
		if (turns === undefined) {
			turns = new Map();
			sessions.set(session, turns);
		}
		const rows = turns.get(turn);
		if (rows === undefined) turns.set(turn, [entry]);
		else rows.push(entry);
	}
	const inherited = new Set([...(card.sessionOrder ?? []), ...sessions.keys()]);
	inherited.delete(undefined);
	const turns = [...inherited, undefined].flatMap((session) =>
		[...(sessions.get(session) ?? [])]
			.sort(([a], [b]) => a - b)
			.map(([turn, entries]) => ({ session, turn, entries })),
	);
	return { unlocated, turns };
}

export function SidecarSection({
	useProjection,
	useSessions,
	useSessionStatus,
	sessionId,
	inputActions,
	presentation,
	dismissOverlay,
	revealTurn,
	canOpenForeign,
	optionsInTitleRow,
	openReview,
}: SidecarSectionProps) {
	const card = useProjection("sidecar");
	const sessionsById = useSessions((state) => state.byId);
	const statuses = useSessionStatus((state) => state);
	const [pastGoalsOpen, setPastGoalsOpen] = useState(false);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [resolvedOpen, setResolvedOpen] = useState(false);
	const now = useMinuteClock();
	const visible = useRowVisibility();
	const headingId = useId();
	if (card === null || card === undefined) return null;
	const goals = card.timeline.filter(({ kind }) => kind === "goal");
	const currentGoal = goals.at(-1);
	const pastGoals = goals.slice(0, -1);
	// Keep the existing turn cutoff for other rows, even when a turn held only a goal.
	const { unlocated, turns } = orderedTurns(
		card,
		visible.commits ? card.commits : [],
	);
	const current = card.current;
	// The live group is the session's newest human turn, so a row lands there even while the
	// live block still describes an older turn.
	const liveIndex =
		card.liveTurn === null
			? -1
			: turns.findIndex(
					({ session, turn }) =>
						session === undefined && turn === card.liveTurn,
				);
	const currentRows = liveIndex === -1 ? undefined : turns[liveIndex];
	const history =
		liveIndex === -1
			? turns
			: [...turns.slice(0, liveIndex), ...turns.slice(liveIndex + 1)];
	const cutoff = Math.max(0, history.length - RECENT_TURNS);
	const currentEntries = currentRows === undefined ? [] : currentRows.entries;
	const earlierAll = [
		...unlocated,
		...history.slice(0, cutoff).flatMap(({ entries }) => entries),
	];
	const recentAll = history.slice(cutoff).flatMap(({ entries }) => entries);
	// Resolved problems leave the timeline and share one expandable line.
	const resolved = [...earlierAll, ...recentAll, ...currentEntries].filter(
		isResolvedProblem,
	);
	const earlier = earlierAll.filter(
		(entry) => entry.kind !== "goal" && !isResolvedProblem(entry),
	);
	const recent = recentAll.filter(
		(entry) => entry.kind !== "goal" && !isResolvedProblem(entry),
	);
	const currentOpen = currentEntries.filter(
		(entry) => entry.kind !== "goal" && !isResolvedProblem(entry),
	);
	const openEarlier = earlier.filter(
		(entry) => entry.kind === "problem",
	).length;
	const hasTimelineRows =
		currentGoal !== undefined ||
		earlier.length + resolved.length + recent.length > 0 ||
		currentOpen.length > 0;
	// A card whose only rows were hidden commits still holds the control that brings them back.
	const hiddenCommits = visible.commits ? 0 : card.commits.length;
	const failures =
		card.failures?.turn === current?.turn ? card.failures : undefined;
	if (
		!hasTimelineRows &&
		hiddenCommits === 0 &&
		current === null &&
		card.error === null
	) {
		return null;
	}
	// Read only when something renders: the fold walks the status map for inherited requests.
	const summary = sessionsById[sessionId];
	const status = statuses.get(sessionId);
	const activity = sessionActivityOf({
		session: summary,
		status,
		marks: summary?.projectionValues?.kanban,
		hasActiveSubagent: activeSubagentParentIds(sessionsById).has(sessionId),
		subagentInteraction: subagentPendingInteraction(
			sessionsById,
			statuses,
			sessionId,
		),
	});
	const jumpOf = (entry: {
		readonly session?: string | undefined;
		readonly turn?: number | undefined;
	}): RowJump | undefined => {
		const resolved = resolveTarget(entry, sessionId, canOpenForeign);
		return resolved === undefined ? undefined : { ...resolved, revealTurn };
	};
	const row = (entry: TimelineRow, index: number) => {
		const jump =
			entry.kind === "problem" && entry.unlocated ? undefined : jumpOf(entry);
		if (entry.kind === "commit") {
			return (
				<TextRow
					key={`${entry.session ?? ""}:commit:${entry.id}`}
					text={entry.subject}
					label="Commit"
					lines={2}
					icon={<ROW_ICONS.commit.Icon size={14} />}
					jump={jump}
					action={
						openReview === undefined
							? undefined
							: {
									title: `Open review of ${shortSha(entry.sha)}`,
									run: () => openReview(entry.scope),
								}
					}
				/>
			);
		}
		if (entry.kind === "problem") {
			const resolved = entry.resolvedTurn !== undefined;
			return (
				<TextRow
					key={entry.id}
					text={entry.text}
					label={resolved ? "Resolved problem" : "Open problem"}
					icon={
						resolved ? (
							<ROW_ICONS.resolvedProblem.Icon size={14} />
						) : (
							<ROW_ICONS.openProblem.Icon size={14} />
						)
					}
					done={resolved}
					jump={jump}
				/>
			);
		}
		const goal = entry.kind === "goal";
		return (
			<TextRow
				key={`${entry.session ?? ""}:${entry.turn}:${entry.kind}:${index}`}
				text={entry.text}
				label={goal ? ROW_ICONS.goal.label : ROW_ICONS.question.label}
				icon={
					goal ? (
						<ROW_ICONS.goal.Icon size={14} />
					) : (
						<ROW_ICONS.question.Icon size={14} />
					)
				}
				jump={jump}
			/>
		);
	};
	const instruction = current?.instruction;
	const outcome = current?.outcome;
	const running = summary?.running === true || status?.running === true;
	// A completed turn keeps writing its outcome after it stopped running; the host's marker
	// is the only signal that the row still waits for that summary.
	const awaitingOutcome =
		card.awaitingOutcome === true && failures?.["turn-end"] === undefined;
	const active = running || activity.state === "active";
	// The host marks the admitted revisions, so a turn with no request summary, no failure and
	// work in flight is exactly the window where the request is still being written.
	const awaitingSummary =
		current !== null &&
		current.instruction === null &&
		card.awaitingRequest === true &&
		failures?.instruction === undefined &&
		(active || awaitingOutcome);
	const outcomeMissing = outcome === null || outcome === undefined;
	const outcomeLoading =
		outcomeMissing &&
		activity.alert === undefined &&
		!active &&
		awaitingOutcome;
	// A blocked session names what it waits for; a running turn keeps only the activity dot,
	// and a finished turn without an outcome or in-flight summary names the missing outcome.
	const agentText = outcomeMissing
		? activity.alert !== undefined
			? sessionAlertLabel(activity.alert)
			: active
				? ""
				: "No outcome"
		: outcome.text;
	// A turn without an outcome shows the card's own copy, never a model-written entry.
	const agentSystem = outcomeMissing;
	const neverUpdated =
		card.updatedAt === 0 ||
		(card.error !== null &&
			card.language === null &&
			card.timeline.length === 0 &&
			current === null);
	const freshness = neverUpdated
		? "No successful update yet"
		: `Last successful update ${formatAge(card.updatedAt, now)}`;

	return (
		<div data-sidecar-card="">
			{optionsInTitleRow ? null : <RowOptionsMenu />}
			{hasTimelineRows ? (
				<section className="dsh-sidecar-timeline" aria-label="Timeline">
					{pastGoals.length === 0 ? null : (
						<>
							<Disclosure
								label={`Past goals (${pastGoals.length})`}
								expanded={pastGoalsOpen}
								toggle={() => setPastGoalsOpen((open) => !open)}
							/>
							{pastGoalsOpen
								? pastGoals.map((goal, index) => row(goal, index))
								: null}
						</>
					)}
					{currentGoal === undefined
						? null
						: row(currentGoal, pastGoals.length)}
					{earlier.length === 0 ? null : (
						<Disclosure
							label={
								historyOpen
									? "Hide earlier"
									: openEarlier === 0
										? "Show earlier"
										: `Show earlier (${openEarlier} open ${openEarlier === 1 ? "problem" : "problems"})`
							}
							expanded={historyOpen}
							toggle={() => setHistoryOpen((open) => !open)}
						/>
					)}

					{historyOpen
						? earlier.map((entry, index) => row(entry, index))
						: null}
					{resolved.length === 0 ? null : (
						<>
							<Disclosure
								label={`${resolved.length} resolved ${resolved.length === 1 ? "problem" : "problems"}`}
								expanded={resolvedOpen}
								toggle={() => setResolvedOpen((open) => !open)}
							/>
							{resolvedOpen
								? resolved.map((entry, index) => row(entry, index))
								: null}
						</>
					)}
					{recent.map((entry, index) => row(entry, index))}
					{currentOpen.map((entry, index) => row(entry, index))}
				</section>
			) : null}
			{current === null ? null : (
				<section
					className="dsh-sidecar-live"
					aria-labelledby={`${headingId}-turn`}
					key={current.turn}
				>
					<h3 id={`${headingId}-turn`} className="dsh-sidecar-heading">
						Turn
					</h3>
					{instruction ? (
						<TextRow
							label="Request"
							full
							text={instruction.text}
							icon={<ROW_ICONS.request.Icon size={14} />}
						/>
					) : awaitingSummary ? (
						<LoadingRow
							label="Request"
							icon={<ROW_ICONS.request.Icon size={14} />}
						/>
					) : failures?.instruction !== undefined || running ? null : (
						<TextRow
							label="Request"
							full
							system
							text="No request summary"
							icon={<ROW_ICONS.request.Icon size={14} />}
						/>
					)}
					{outcomeLoading ? (
						<LoadingRow
							label={`Outcome, ${activity.label}`}
							title={`Outcome, ${activity.label}`}
							icon={<SessionActivityDot state={activity.state} />}
						/>
					) : (
						<TextRow
							label={`Outcome, ${activity.label}`}
							full
							system={agentSystem}
							text={agentText}
							icon={<SessionActivityDot state={activity.state} />}
						/>
					)}
					{current.nextSteps === undefined ? null : (
						<>
							<p className="dsh-sidecar-heading">Next steps</p>
							{current.nextSteps.map((step) => (
								<TextRow
									key={`${current.turn}:next:${step.kind}:${step.text}`}
									text={step.text}
									label={
										step.kind === "required"
											? "Required next step"
											: "Optional next step"
									}
									full
									nextStep={step.kind}
									icon={<ReplyIcon />}
									action={{
										title: "Quote in reply box",
										run: () => {
											quoteToComposer({ text: step.quote }, inputActions);
											if (presentation === "overlay") dismissOverlay();
										},
									}}
								/>
							))}
						</>
					)}
				</section>
			)}
			{failures?.instruction === undefined ? null : (
				<p className="dsh-sidecar-failure" role="status">
					Request summary unavailable.
				</p>
			)}
			{failures?.["turn-end"] === undefined ? null : (
				<p className="dsh-sidecar-failure" role="status">
					Outcome summary unavailable.
				</p>
			)}
			{card.error === null ? null : (
				<p className="dsh-sidecar-failure" role="status">
					Couldn’t update this card.
				</p>
			)}
			{failures === undefined && card.error === null ? null : (
				<p className="dsh-sidecar-note">{freshness}.</p>
			)}
		</div>
	);
}
