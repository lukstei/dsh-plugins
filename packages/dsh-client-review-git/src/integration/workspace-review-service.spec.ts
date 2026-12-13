import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { test } from "vitest";
import { WorkspaceReviewService } from "../workspace-review-service.ts";

const signal = new AbortController().signal;

function gitIn(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
	}).trim();
}

/** A repository whose HEAD commit modifies one file and adds another. */
function createRepository(): { repository: string; sha: string } {
	const workspace = realpathSync(mkdtempSync(join(tmpdir(), "dsh-review-")));
	const repository = join(workspace, "repo");
	mkdirSync(repository);
	gitIn(repository, "init", "--initial-branch=main");
	gitIn(repository, "config", "user.name", "Diff Test");
	gitIn(repository, "config", "user.email", "diff@example.test");
	writeFileSync(join(repository, "kept.txt"), "before\n");
	gitIn(repository, "add", ".");
	gitIn(repository, "commit", "-m", "Initial");
	gitIn(repository, "branch", "feature");
	gitIn(repository, "update-ref", "refs/remotes/origin/main", "HEAD");
	gitIn(
		repository,
		"symbolic-ref",
		"refs/remotes/origin/HEAD",
		"refs/remotes/origin/main",
	);
	writeFileSync(join(repository, "kept.txt"), "after\n");
	writeFileSync(join(repository, "added.txt"), "fresh\n");
	gitIn(repository, "add", ".");
	gitIn(repository, "commit", "-m", "Change one file and add another");
	return { repository, sha: gitIn(repository, "rev-parse", "HEAD") };
}

function commitScope(repository: string, sha: string): PresentedReviewScope {
	return {
		kind: "commit",
		repository,
		commit: {
			sha,
			subject: "Change one file and add another",
			author: "Diff Test",
			date: "2026-12-01T10:00:00+00:00",
		},
	};
}

test("view returns the presented commit's diff and file returns both sides", async () => {
	const { repository, sha } = createRepository();
	const ctx = new Context();
	const fiber = ctx.plugin(WorkspaceReviewService);
	await fiber.await();
	try {
		const scope = commitScope(repository, sha);
		const view = await ctx.workspaceReview.view("session-1", scope, signal);
		assert.equal(view.kind, "diff");
		assert.deepEqual(
			view.view.diffs.map((file) => [file.path, file.status]),
			[
				["added.txt", "added"],
				["kept.txt", "modified"],
			],
		);
		assert.deepEqual(view.view.summary, {
			files: 2,
			added: 2,
			deleted: 1,
		});

		const contents = await ctx.workspaceReview.file(
			"session-1",
			view.view.snapshot,
			"kept.txt",
			signal,
		);
		assert.deepEqual(contents, {
			kind: "text",
			before: "before\n",
			after: "after\n",
		});
	} finally {
		await fiber.dispose();
		rmSync(repository, { recursive: true, force: true });
	}
});

test("file rejects a path outside the presented comparison", async () => {
	const { repository, sha } = createRepository();
	const ctx = new Context();
	const fiber = ctx.plugin(WorkspaceReviewService);
	await fiber.await();
	try {
		const view = await ctx.workspaceReview.view(
			"session-1",
			commitScope(repository, sha),
			signal,
		);
		assert.equal(view.kind, "diff");
		await assert.rejects(
			ctx.workspaceReview.file(
				"session-1",
				view.view.snapshot,
				"untouched.txt",
				signal,
			),
			/File must belong to this comparison/,
		);
	} finally {
		await fiber.dispose();
		rmSync(repository, { recursive: true, force: true });
	}
});

test("view rejects a scope the client mangled", async () => {
	const { repository, sha } = createRepository();
	const ctx = new Context();
	const fiber = ctx.plugin(WorkspaceReviewService);
	await fiber.await();
	try {
		const valid = commitScope(repository, sha);
		// type-safe: the wire carries JSON, so the erased scope type promises nothing about the payload.
		const mangled = {
			...valid,
			commit: { sha, subject: "Change one file and add another" },
		} as unknown as PresentedReviewScope;
		await assert.rejects(
			ctx.workspaceReview.view("session-1", mangled, signal),
			(error: unknown) => error instanceof Error && error.name === "ZodError",
		);
	} finally {
		await fiber.dispose();
		rmSync(repository, { recursive: true, force: true });
	}
});

test("the service loads on a Context that provides no session services", async () => {
	const ctx = new Context();
	const fiber = ctx.plugin(WorkspaceReviewService);
	await fiber.await();
	try {
		assert.equal(
			ctx.workspaceReview.typertRemote.serviceKey,
			"workspaceReview",
		);
	} finally {
		await fiber.dispose();
	}
});
