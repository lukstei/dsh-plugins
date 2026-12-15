/**
 * Purpose: Pure view logic for the toolbar's background-jobs pill: ordering,
 * dot semantics, and the compact copy, kept free of React so it can be tested
 * without a renderer.
 * Contract:
 * - Inputs: the client job projections (`JobView`) and a clock sample.
 * - Outputs: sorted rows, a status-dot state, a duration, and pill copy.
 * - Throws / Errors: Never throws.
 */
import type { JobView } from "@deepseek-ai/dsh-api-job-controller/client";
import type { StateDotState } from "@deepseek-ai/dsh-client-ui-primitives";

/** A job that has not settled yet; `stopping` still counts as ongoing work. */
export const isJobLive = (job: JobView): boolean =>
	job.status === "running" || job.status === "stopping";

/** How long a job runs before the pill's label counts it as ongoing. */
export const JOB_PILL_ACTIVE_AFTER_MS = 500;

/**
 * How long an announced job stays counted after it settles. Without it, a job
 * that crosses the entry threshold and ends right away would blink the label.
 */
export const JOB_PILL_ACTIVE_LINGER_MS = 1_000;

/**
 * Whether a job may appear as a pill/menu row at `now`: settled rows always
 * show, while live rows wait out the entry delay so a short-lived foreground
 * job never mounts the pill or enters an open menu.
 */
export const isJobVisible = (job: JobView, now: number): boolean =>
	!isJobLive(job) || now >= job.startedAt + JOB_PILL_ACTIVE_AFTER_MS;

/** The rows shown in the pill and its menu at `now`. */
export const visibleJobs = (
	jobs: readonly JobView[],
	now: number,
): readonly JobView[] => jobs.filter((job) => isJobVisible(job, now));

/** The window in which the pill's label counts one job as ongoing. */
interface JobActivityWindow {
	/** Epoch ms the label starts counting the job. */
	readonly activatesAt: number;
	/** Epoch ms the label stops counting it; absent while the job can still run. */
	readonly expiresAt?: number;
}

/**
 * The label's counting window for one job, or undefined when it never
 * qualifies because it settled inside the entry delay. A settled job's window
 * still starts at its entry crossing, so a settle frame that arrives ahead of
 * the clock sample does not drop the count.
 */
const jobActivityWindow = (job: JobView): JobActivityWindow | undefined => {
	const activatesAt = job.startedAt + JOB_PILL_ACTIVE_AFTER_MS;
	if (isJobLive(job)) return { activatesAt };
	if (
		job.finishedAt === undefined ||
		job.finishedAt - job.startedAt < JOB_PILL_ACTIVE_AFTER_MS
	) {
		return undefined;
	}
	return { activatesAt, expiresAt: job.finishedAt + JOB_PILL_ACTIVE_LINGER_MS };
};

/** Whether the pill's label shows one job as ongoing at `now`. */
const isAnnouncedActive = (job: JobView, now: number): boolean => {
	const window = jobActivityWindow(job);
	return (
		window !== undefined &&
		now >= window.activatesAt &&
		(window.expiresAt === undefined || now < window.expiresAt)
	);
};

/**
 * Epoch ms when the label's ongoing set changes without a new roster frame:
 * the next window start or end. The caller arms one timer for this instant
 * instead of polling.
 */
export const nextJobActivityAt = (
	jobs: readonly JobView[],
	now: number,
): number | undefined => {
	let next: number | undefined;
	for (const job of jobs) {
		const window = jobActivityWindow(job);
		if (window === undefined) continue;
		for (const at of [window.activatesAt, window.expiresAt]) {
			if (at === undefined || at <= now) continue;
			if (next === undefined || at < next) next = at;
		}
	}
	return next;
};

/**
 * Status marker semantics, matching the native Background jobs section:
 * `stopping` and `killed` ended (or are ending) on request, and so does a
 * completed job that reported a nonzero exit code; `failed` means the job
 * itself broke.
 */
export const jobDotState = (job: JobView): StateDotState => {
	switch (job.status) {
		case "running":
			return "ongoing";
		case "stopping":
			return "warning";
		case "completed":
			return job.exitCode === undefined || job.exitCode === 0
				? "done"
				: "warning";
		case "killed":
			return "warning";
		case "failed":
			return "error";
	}
};

/** The qualifier beside the state: live progress, the terminal reason, or the status word. */
export const jobStateLabel = (job: JobView): string => {
	if (job.progress !== undefined) return job.progress;
	if (job.detail !== undefined) return job.detail;
	switch (job.status) {
		case "running":
			return "running";
		case "stopping":
			return "stopping";
		case "completed":
			return "completed";
		case "killed":
			return "killed";
		case "failed":
			return "failed";
	}
};

/**
 * Live rows first, the most recently started first, then settled rows
 * newest-first. Two rows that settled in the same millisecond fall back to
 * start order, so the sort never depends on the registry's map iteration.
 */
export const orderedJobs = (jobs: readonly JobView[]): readonly JobView[] =>
	[...jobs].sort((left, right) => {
		const liveLeft = isJobLive(left);
		if (liveLeft !== isJobLive(right)) return liveLeft ? -1 : 1;
		if (liveLeft) return right.startedAt - left.startedAt;
		const finished =
			(right.finishedAt ?? right.startedAt) -
			(left.finishedAt ?? left.startedAt);
		return finished !== 0 ? finished : left.startedAt - right.startedAt;
	});

/**
 * Elapsed time in at most two adjacent units. A job that outlives an hour is
 * already exceptional, so hours is the widest unit, as in the native section.
 */
export const formatJobDuration = (elapsedMs: number): string => {
	const total = Math.max(0, Math.floor(elapsedMs / 1_000));
	const seconds = total % 60;
	const minutes = Math.floor(total / 60) % 60;
	const hours = Math.floor(total / 3_600);
	if (hours > 0) return `${hours}h ${minutes}m`;
	if (minutes > 0) return `${minutes}m ${seconds}s`;
	return `${seconds}s`;
};

/** The muted second line of one menu row: kind, elapsed time, and state. */
export const jobRowMeta = (job: JobView, now: number): string =>
	`${job.kind} · ${formatJobDuration((job.finishedAt ?? now) - job.startedAt)} · ${jobStateLabel(job)}`;

export interface JobPillCopy {
	/** The pill's visible text, mirroring the subagent pill's grammar. */
	readonly label: string;
	/** What the trigger says on hover: the count and how to inspect it. */
	readonly tooltip: string;
}

/**
 * Trigger copy for one session's visible roster. Only jobs that kept the
 * pill's entry delay count in the numerator, so short commands never flip it.
 * The single-job tooltip stays truthful, because its label cannot change
 * either way, and a multi-job roster says "finished" only once nothing is
 * live.
 */
export const jobPillCopy = (
	jobs: readonly JobView[],
	now: number,
): JobPillCopy => {
	const total = jobs.length;
	const active = jobs.filter((job) => isAnnouncedActive(job, now)).length;
	const label =
		total === 1
			? "1 job"
			: active > 0
				? `${active}/${total} jobs`
				: `${total} jobs`;
	const single = total === 1 ? jobs[0] : undefined;
	const tooltip =
		single !== undefined
			? `${isJobLive(single) ? "Background job running" : "Background job finished"}: ${single.label}. Click to inspect.`
			: active > 0
				? `${active} active of ${total} background jobs. Click to inspect.`
				: jobs.some(isJobLive)
					? `${total} background jobs. Click to inspect.`
					: `${total} background jobs finished. Click to inspect.`;
	return { label, tooltip };
};
