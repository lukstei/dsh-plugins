/**
 * Purpose: Toolbar occupant that reports the shown session's background jobs,
 * the counterpart of the native Session island's background-jobs part that the
 * embedded pane does not render.
 * Contract:
 * - Inputs: the bound session and the client job roster injected by the plugin.
 * - Outputs: a pill with the active/total count, and a menu listing the rows by
 *   state, label, kind, elapsed time, and progress; choosing a row opens the
 *   session's native view, where output and stop live.
 * - Throws / Errors: Never throws; renders nothing while the roster is empty.
 */
import type {
	JobsSnapshot,
	JobView,
} from "@deepseek-ai/dsh-api-job-controller/client";
import type { ObservableSnapshot } from "@deepseek-ai/dsh-client-store";
import {
	Button,
	IconChevronDownOutlineRegular,
	IconLayersOutlineRegular,
	Menu,
	StateDot,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	InjectFace,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
	isJobLive,
	jobDotState,
	jobPillCopy,
	jobRowMeta,
	nextJobActivityAt,
	orderedJobs,
} from "./jobs-view.ts";
import { sessionTabsStore } from "./session-tabs-store.ts";

/** Stable empty roster so a session with no jobs keeps one array identity. */
const NO_ROWS: readonly JobView[] = [];

export interface SessionJobsInjected {
	/** The client job rosters, one entry per watched session. */
	readonly jobs: ObservableSnapshot<JobsSnapshot>;
	/** Keep one session's roster current; returns the release. */
	readonly watchRows: (sessionId: SessionId) => () => void;
}

export type SessionJobsPillProps = PropsRuntime<"sessionTabs.toolbar.actions"> &
	InjectFace<SessionJobsInjected>;

/**
 * Purpose: Show the shown session's background jobs left of the subagent pill,
 * so the pills appearing and disappearing do not shift the actions beside them.
 * Contract:
 * - Inputs: the session runtime props and the injected job roster.
 * - Outputs: the trigger and its job menu, or nothing while the session has no jobs.
 * - Throws / Errors: Never throws.
 */
export function SessionJobsPill({
	sessionId,
	jobs,
	watchRows,
}: SessionJobsPillProps) {
	// The injected roster is a class instance whose methods are not bound, so
	// subscribe through closures instead of detached method references.
	const snapshot = useSyncExternalStore(
		useCallback((notify: () => void) => jobs.subscribe(notify), [jobs]),
		useCallback(() => jobs.getSnapshot(), [jobs]),
	);
	const [open, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	// The roster only flows while someone holds it; the service reference-counts.
	useEffect(() => watchRows(sessionId), [watchRows, sessionId]);
	const rawRows = snapshot.rows[sessionId] ?? NO_ROWS;
	const rows = orderedJobs(rawRows);
	const live = rows.some(isJobLive);
	// The toolbar outlives a session switch, so the `now` sample can predate the
	// roster on screen. The copy reads the later of the sample and the real
	// clock, so its first frame is already correct.
	const clock = Math.max(now, Date.now());
	// Re-sample on open: the mount-time sample would render a stale first frame.
	useEffect(() => {
		if (!open || !live) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [open, live]);
	// The label holds the ongoing count back for a short entry delay and for a
	// short linger after settlement, so commands that finish in a few hundred
	// milliseconds never flip it. The roster cannot wake us when a threshold
	// passes, so tick the clock at the next boundary.
	useEffect(() => {
		// One job always renders `1 job` and follows isJobLive in its tooltip, so
		// no boundary can change the copy; the menu's interval owns its clock.
		if (rawRows.length < 2) return;
		const nextAt = nextJobActivityAt(rawRows, clock);
		if (nextAt === undefined) return;
		const timer = setTimeout(
			() => {
				// Bump past the boundary even when the timer fires in the same
				// millisecond, or React would bail out and the effect stop re-arming.
				setNow((current) => Math.max(current + 1, Date.now()));
			},
			Math.max(0, nextAt - Date.now()),
		);
		return () => clearTimeout(timer);
	}, [rawRows, clock]);
	// Hiding returns null without unmounting, so a dropped roster must clear the
	// trigger or the menu reopens by itself once the roster comes back.
	useEffect(() => {
		if (rows.length === 0) setOpen(false);
	}, [rows.length]);
	if (rows.length === 0) return null;
	const copy = jobPillCopy(rows, clock);
	return (
		<Menu
			open={open}
			portal
			compact
			align="end"
			listClassName="dsh-tabs-jobs-menu"
			onClose={() => setOpen(false)}
			onSelect={() => {
				setOpen(false);
				sessionTabsStore.openNative();
			}}
			items={rows.map((job) => ({
				id: job.id,
				icon: <StateDot state={jobDotState(job)} />,
				label: (
					<span className="dsh-tabs-job-menu-item">
						<span className="dsh-tabs-job-menu-title" title={job.label}>
							{job.label}
						</span>
						<span className="dsh-tabs-job-menu-meta">
							{jobRowMeta(job, now)}
						</span>
					</span>
				),
			}))}
			anchor={
				<Button
					variant="ghost"
					size="sm"
					className={`dsh-tabs-jobs-pill dsh-pin${open ? " is-active" : ""}`}
					title={copy.tooltip}
					aria-label={`Background jobs: ${copy.label}`}
					aria-haspopup="menu"
					aria-expanded={open}
					onClick={(event) => {
						event.stopPropagation();
						setOpen((value) => !value);
					}}
				>
					<IconLayersOutlineRegular size={12} />
					<span className="dsh-tabs-jobs-text">{copy.label}</span>
					<IconChevronDownOutlineRegular size={12} />
				</Button>
			}
		/>
	);
}
