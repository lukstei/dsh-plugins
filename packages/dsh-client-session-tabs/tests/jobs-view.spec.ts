import type { JobView } from "@deepseek-ai/dsh-api-job-controller/client";
import { describe, expect, it } from "vitest";
import {
	formatJobDuration,
	isJobLive,
	jobDotState,
	jobPillCopy,
	jobRowMeta,
	jobStateLabel,
	orderedJobs,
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
		expect(jobPillCopy([live])).toEqual({
			label: "1 job",
			tooltip: "Background job running: pnpm build. Click to inspect.",
		});
		expect(jobPillCopy([live, done])).toEqual({
			label: "1/2 jobs",
			tooltip: "1 active of 2 background jobs. Click to inspect.",
		});
		expect(jobPillCopy([done, done]).label).toBe("2 jobs");
		expect(jobPillCopy([done, done]).tooltip).toBe(
			"2 background jobs finished. Click to inspect.",
		);
	});
});
