import type { JobView } from "@deepseek-ai/dsh-api-job-controller/client";
import { describe, expect, it } from "vitest";
import {
	formatJobDuration,
	isJobLive,
	isJobVisible,
	JOB_PILL_ACTIVE_AFTER_MS,
	JOB_PILL_ACTIVE_LINGER_MS,
	jobDotState,
	jobPillCopy,
	jobRowMeta,
	jobStateLabel,
	nextJobActivityAt,
	orderedJobs,
	visibleJobs,
} from "../src/client/jobs-view.ts";

const job = ({
	id,
	...rest
}: Omit<Partial<JobView>, "id"> & { id: string }): JobView => ({
	kind: "bash",
	label: "pnpm build",
	status: "running",
	startedAt: 1_000,
	output: { total: 0, earliest: 0 },
	...rest,
	id: id as JobView["id"],
});

describe("background jobs view logic", () => {
	it("counts only running and stopping jobs as live", () => {
		expect(isJobLive(job({ id: "a" }))).toBe(true);
		expect(isJobLive(job({ id: "a", status: "stopping" }))).toBe(true);
		expect(isJobLive(job({ id: "a", status: "completed" }))).toBe(false);
		expect(isJobLive(job({ id: "a", status: "killed" }))).toBe(false);
		expect(isJobLive(job({ id: "a", status: "failed" }))).toBe(false);
	});

	it("maps job status to the shared dot states, including nonzero exits", () => {
		expect(jobDotState(job({ id: "a" }))).toBe("ongoing");
		expect(jobDotState(job({ id: "a", status: "stopping" }))).toBe("warning");
		expect(jobDotState(job({ id: "a", status: "killed" }))).toBe("warning");
		expect(jobDotState(job({ id: "a", status: "failed" }))).toBe("error");
		expect(jobDotState(job({ id: "a", status: "completed" }))).toBe("done");
		expect(
			jobDotState(job({ id: "a", status: "completed", exitCode: 0 })),
		).toBe("done");
		expect(
			jobDotState(job({ id: "a", status: "completed", exitCode: 2 })),
		).toBe("warning");
	});

	it("prefers live progress over the terminal reason and the status word", () => {
		expect(jobStateLabel(job({ id: "a", progress: "3/10" }))).toBe("3/10");
		expect(
			jobStateLabel(
				job({ id: "a", status: "completed", detail: "exit code: 3" }),
			),
		).toBe("exit code: 3");
		expect(jobStateLabel(job({ id: "a", status: "killed" }))).toBe("killed");
	});

	it("orders live jobs newest first, then settled jobs newest first", () => {
		const olderLive = job({ id: "live-old", startedAt: 10 });
		const newerLive = job({ id: "live-new", startedAt: 20 });
		const olderDone = job({
			id: "done-old",
			status: "completed",
			startedAt: 1,
			finishedAt: 5,
		});
		const newerDone = job({
			id: "done-new",
			status: "completed",
			startedAt: 1,
			finishedAt: 50,
		});
		expect(
			orderedJobs([olderDone, olderLive, newerDone, newerLive]).map(
				(item) => item.id,
			),
		).toEqual(["live-new", "live-old", "done-new", "done-old"]);
	});

	it("formats durations with at most two adjacent units", () => {
		expect(formatJobDuration(0)).toBe("0s");
		expect(formatJobDuration(32_400)).toBe("32s");
		expect(formatJobDuration(125_000)).toBe("2m 5s");
		expect(formatJobDuration(3_725_000)).toBe("1h 2m");
	});

	it("builds the row meta line from kind, elapsed time and state", () => {
		expect(jobRowMeta(job({ id: "a", startedAt: 68_000 }), 100_000)).toBe(
			"bash · 32s · running",
		);
		expect(
			jobRowMeta(
				job({
					id: "a",
					status: "failed",
					startedAt: 68_000,
					finishedAt: 100_000,
					detail: "exit code: 2",
				}),
				200_000,
			),
		).toBe("bash · 32s · exit code: 2");
	});

	it("mirrors the subagent pill's label grammar and names the ongoing count", () => {
		const live = job({ id: "a" });
		const done = job({ id: "b", status: "completed", finishedAt: 2_000 });
		expect(jobPillCopy([live], 3_500)).toEqual({
			label: "1 job",
			tooltip: "Background job running: pnpm build. Click to inspect.",
		});
		expect(jobPillCopy([live, done], 3_500)).toEqual({
			label: "1/2 jobs",
			tooltip: "1 active of 2 background jobs. Click to inspect.",
		});
		expect(jobPillCopy([done, done], 10_000).label).toBe("2 jobs");
		expect(jobPillCopy([done, done], 10_000).tooltip).toBe(
			"2 background jobs finished. Click to inspect.",
		);
	});

	it("holds a live job out of the count until the entry delay", () => {
		const live = job({ id: "live", startedAt: 1_000 });
		const done = job({
			id: "done",
			status: "completed",
			startedAt: 0,
			finishedAt: 100,
		});

		expect(
			jobPillCopy([live, done], 1_000 + JOB_PILL_ACTIVE_AFTER_MS - 1).label,
		).toBe("2 jobs");
		expect(
			jobPillCopy([live, done], 1_000 + JOB_PILL_ACTIVE_AFTER_MS).label,
		).toBe("1/2 jobs");
	});

	it("shows a live row only after the entry delay and settled rows at once", () => {
		const live = job({ id: "live", startedAt: 1_000 });
		const settled = job({
			id: "settled",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 1_100,
		});
		const nowInsideDelay = 1_000 + JOB_PILL_ACTIVE_AFTER_MS - 1;

		expect(isJobVisible(live, nowInsideDelay)).toBe(false);
		expect(isJobVisible(live, 1_000 + JOB_PILL_ACTIVE_AFTER_MS)).toBe(true);
		expect(isJobVisible(settled, 1_050)).toBe(true);
		expect(visibleJobs([live, settled], nowInsideDelay)).toEqual([settled]);
		expect(visibleJobs([live, settled], 1_500)).toEqual([live, settled]);
	});

	it("keeps an announced job counted through the linger after it settles", () => {
		const settled = job({
			id: "settled",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 3_000,
		});
		const done = job({
			id: "done",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 2_000,
		});

		expect(
			jobPillCopy([settled, done], 3_000 + JOB_PILL_ACTIVE_LINGER_MS - 1).label,
		).toBe("1/2 jobs");
		expect(
			jobPillCopy([settled, done], 3_000 + JOB_PILL_ACTIVE_LINGER_MS).label,
		).toBe("2 jobs");
	});

	it("keeps counting a settle frame that arrives ahead of the clock sample", () => {
		const settled = job({
			id: "settled",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 1_800,
		});
		const short = job({
			id: "short",
			status: "completed",
			startedAt: 0,
			finishedAt: 100,
		});

		// The render that first sees the settled row can still hold a sample
		// from before the settlement; the announced job must not drop out.
		expect(jobPillCopy([settled, short], 1_500).label).toBe("1/2 jobs");
	});

	it("never announces a job that settled inside the entry delay", () => {
		const short = job({
			id: "short",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 1_000 + JOB_PILL_ACTIVE_AFTER_MS - 1,
		});
		const done = job({
			id: "done",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 2_000,
		});

		expect(jobPillCopy([short, done], 3_500).label).toBe("2 jobs");
	});

	it("keeps the single-job tooltip truthful before the entry delay", () => {
		const live = job({ id: "live", startedAt: 1_000 });
		expect(jobPillCopy([live], 1_000).tooltip).toBe(
			"Background job running: pnpm build. Click to inspect.",
		);
	});

	it("keeps the multi-job tooltip neutral while a live job is inside the entry delay", () => {
		const live = job({ id: "live", startedAt: 1_000 });
		const short = job({
			id: "short",
			status: "completed",
			startedAt: 0,
			finishedAt: 100,
		});

		expect(jobPillCopy([live, short], 1_000)).toEqual({
			label: "2 jobs",
			tooltip: "2 background jobs. Click to inspect.",
		});
	});

	it("reports the next instant the pill's count changes on its own", () => {
		const live = job({ id: "live", startedAt: 1_000 });
		expect(nextJobActivityAt([live], 1_000)).toBe(
			1_000 + JOB_PILL_ACTIVE_AFTER_MS,
		);
		expect(nextJobActivityAt([live], 1_000 + JOB_PILL_ACTIVE_AFTER_MS)).toBe(
			undefined,
		);

		const settled = job({
			id: "settled",
			status: "completed",
			startedAt: 1_000,
			finishedAt: 3_000,
		});
		expect(nextJobActivityAt([settled], 3_500)).toBe(
			3_000 + JOB_PILL_ACTIVE_LINGER_MS,
		);
		expect(
			nextJobActivityAt([settled], 3_000 + JOB_PILL_ACTIVE_LINGER_MS),
		).toBe(undefined);
	});
});
