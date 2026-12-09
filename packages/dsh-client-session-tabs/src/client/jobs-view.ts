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

/** Trigger copy for one session's roster; only ongoing jobs count in the numerator. */
export const jobPillCopy = (jobs: readonly JobView[]): JobPillCopy => {
	const total = jobs.length;
	const active = jobs.filter(isJobLive).length;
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
				: `${total} background jobs finished. Click to inspect.`;
	return { label, tooltip };
};
