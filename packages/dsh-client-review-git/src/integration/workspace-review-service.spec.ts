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
import { MessageId, ToolCallId } from "@deepseek-ai/dsh-llm";
import { checkSessionLog } from "@deepseek-ai/dsh-session";
import {
	type SessionEvent,
	type SessionHeader,
	SessionId,
	SessionLogOffset,
	SessionSeq,
} from "@deepseek-ai/dsh-session/types";
import { ArraySessionData } from "@deepseek-ai/dsh-session-data";
import { Session } from "@deepseek-ai/dsh-session-store";
import type {} from "@deepseek-ai/dsh-working-directory";
import { test, vi } from "vitest";
import { WorkspaceReviewService } from "../workspace-review-service.ts";

function createSession(id: SessionId, header: SessionHeader) {
	return Session.fromData(
		new ArraySessionData(
			checkSessionLog(id, header, undefined, undefined, "snapshot"),
		),
		{ mode: "create" },
	);
}

function mockSessionStorage(
	ctx: Context,
	inspection: (
		id?: SessionId,
		signal?: AbortSignal,
	) =>
		| {
				meta: SessionHeader;
				events: readonly SessionEvent[];
		  }
		| Promise<{ meta: SessionHeader; events: readonly SessionEvent[] }>,
) {
	ctx.provide("sessions", { get: () => undefined });
	ctx.provide("sessionPersistence", {
		open: async (
			id: SessionId,
			_access: string,
			options?: { signal?: AbortSignal },
		) => {
			const current = await inspection(id, options?.signal);
			return {
				id,
				header: current.meta,
				inheritedEventCount: SessionLogOffset(0),
				access: "read" as const,
				read: async () => ({
					eventState: "frozen" as const,
					events: current.events,
				}),
				close: async () => {},
				[Symbol.asyncDispose]: async () => {},
			};
		},
	});
}

test.each([
	"first",
	"fifth",
	"sixth",
	"duplicates",
	"failed",
	"cwd",
	"changed-directory",
	"ignored-legacy-change",
	"environment-selected",
	"environment-returned",
	"environment-moved",
	"worktree",
	"missing-fifth",
	"missing-sixth",
	"ptc-write",
	"ptc-edit",
	"ptc-failed",
	"mixed-fifth",
	"mixed-sixth",
	"mixed-duplicates",
])(
	"nested repository discovery: %s",
	async (scenario) => {
		const workspace = realpathSync(
			mkdtempSync(join(tmpdir(), "dsh-nested-review-")),
		);
		const project = join(workspace, "project");
		mkdirSync(project);
		const git = (...args: string[]) =>
			execFileSync("git", args, {
				cwd: project,
				encoding: "utf8",
				stdio: ["pipe", "pipe", "pipe"],
			}).trim();
		git("init", "--initial-branch=main");
		git(
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.com",
			"commit",
			"--allow-empty",
			"-m",
			"Initial",
		);
		let repository = project;
		if (scenario === "worktree") {
			repository = join(workspace, "linked");
			git("worktree", "add", "-b", "linked", repository);
		}
		const events: SessionEvent[] = [];
		const edit = (path: string, failed = false) => {
			const callId = ToolCallId(`edit-${events.length}`);
			events.push({
				type: "tool/call",
				seq: SessionSeq(events.length),
				time: 0,
				data: { turn: 1, step: 1, callId, name: "edit", arguments: "{}" },
			});
			events.push({
				type: "tool/result",
				surfaceOp: "append",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					turn: 1,
					step: 1,
					message: {
						id: MessageId(`result-${events.length}`),
						source: { kind: "tool", callId },
						role: "tool",
						toolCallId: callId,
						content: [],
						isError: failed,
					},
					meta: { path },
				},
			});
		};
		const dispatch = (path: string, name: string, isError: boolean) => {
			events.push({
				type: "tool/ptc-dispatch",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					rootCallId: ToolCallId("run"),
					parentCallId: ToolCallId("run"),
					subCallId: ToolCallId(`sub-${events.length}`),
					name,
					arguments: {},
					content: [],
					isError,
					meta: { path },
				},
			});
		};
		if (scenario === "fifth" || scenario === "sixth")
			for (let i = 0; i < (scenario === "fifth" ? 4 : 5); i++)
				edit(join(workspace, `scratch-${i}.txt`));
		if (scenario === "duplicates")
			for (let i = 0; i < 6; i++) edit(join(workspace, "scratch.txt"));
		if (scenario === "missing-fifth" || scenario === "missing-sixth")
			for (let i = 0; i < (scenario === "missing-fifth" ? 4 : 5); i++)
				edit(join(workspace, `removed-${i}`, "file.txt"));
		if (scenario === "mixed-fifth" || scenario === "mixed-sixth")
			for (let i = 0; i < (scenario === "mixed-fifth" ? 4 : 5); i++) {
				const path = join(workspace, `scratch-${i}.txt`);
				if (i % 2 === 0) edit(path);
				else dispatch(path, "write", false);
			}
		if (scenario === "mixed-duplicates") {
			for (let i = 0; i < 6; i++) {
				edit(join(workspace, "scratch.txt"));
				dispatch(join(workspace, "scratch.txt"), "edit", false);
				dispatch(join(repository, "ignored.txt"), "edit", true);
			}
		}
		if (
			scenario === "ptc-write" ||
			scenario === "ptc-edit" ||
			scenario === "ptc-failed"
		)
			dispatch(
				join(repository, "new.txt"),
				scenario === "ptc-write" ? "write" : "edit",
				scenario === "ptc-failed",
			);
		else edit(join(repository, "new.txt"), scenario === "failed");
		if (scenario === "first") {
			const second = join(workspace, "second");
			mkdirSync(second);
			execFileSync("git", ["init", "--initial-branch=other"], { cwd: second });
			edit(join(second, "other.txt"));
		}
		if (scenario === "changed-directory")
			events.push({
				type: "workspace-root/change",
				seq: SessionSeq(events.length),
				time: 0,
				data: { cwd: workspace },
			});
		const changeRoot = (cwd: string, remote: boolean) =>
			events.push({
				type: "workspace-root/change",
				seq: SessionSeq(events.length),
				time: 0,
				data: remote
					? { cwd, environment: { id: "remote", cwd: "/remote" } }
					: { cwd },
			});
		if (scenario.startsWith("environment-")) changeRoot(workspace, true);
		if (scenario === "environment-returned") changeRoot(workspace, false);
		if (scenario === "environment-moved") {
			changeRoot(workspace, false);
			const moved = join(workspace, "moved");
			mkdirSync(moved);
			changeRoot(moved, false);
		}
		if (scenario === "ignored-legacy-change")
			events.push({
				type: "working-directory/change",
				seq: SessionSeq(events.length),
				time: 0,
				data: { cwd: join(workspace, "moved") },
			});
		writeFileSync(join(repository, "new.txt"), "new contents\n");
		const ctx = new Context();
		const resolveAgent = vi.fn();
		ctx.provide("sessionController", { resolveAgent });
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("owner"),
				createdAt: 0,
				isSeeded: false,
				cwd: scenario === "cwd" ? project : workspace,
			},
			events,
		}));
		const service = new WorkspaceReviewService(ctx);
		const signal = new AbortController().signal;
		try {
			const catalog = await service.catalog("owner", signal);
			if (
				scenario === "failed" ||
				scenario === "changed-directory" ||
				scenario === "environment-moved" ||
				scenario === "ptc-failed"
			) {
				assert.equal(catalog.kind, "unavailable");
			} else {
				assert.equal(catalog.kind, "git");
				assert.equal(catalog.repository.cwd, repository);
				if (scenario === "first") {
					assert.equal(catalog.repositories.length, 2);
					assert.equal(catalog.repositories[0].cwd, repository);
					assert.equal(catalog.repositories[1].cwd, join(workspace, "second"));
				} else {
					assert.equal(catalog.repositories.length, 1);
				}
				const view = await service.view(
					"owner",
					{ kind: "uncommitted", repository, stage: "unstaged" },
					signal,
				);
				assert.equal(view.kind, "diff");
				assert.equal(view.view.snapshot.repository, repository);
				assert.deepEqual(
					await service.file("owner", view.view.snapshot, "new.txt", signal),
					{ kind: "text", before: null, after: "new contents\n" },
				);
				const page = await service.commits(
					"owner",
					repository,
					scenario === "worktree" ? "linked" : "main",
					"main",
					0,
					signal,
				);
				assert.deepEqual(page.commits, []);
			}
			assert.equal(resolveAgent.mock.calls.length, 0);
		} finally {
			rmSync(workspace, {
				recursive: true,
				force: true,
				maxRetries: 5,
				retryDelay: 50,
			});
		}
	},
	15000,
);

test.each(["resolve", "ensure"])(
	"Git endpoints preserve original %s recovery failures",
	async (source) => {
		const workspace = mkdtempSync(join(tmpdir(), "dsh-review-errors-"));
		const failure = Object.assign(
			new Error("Recovery denied", { cause: new Error("Permission denied") }),
			{ code: "EACCES" },
		);
		const ctx = new Context();
		ctx.provide("sessionController", {
			resolveAgent: async () =>
				source === "resolve" ? { error: failure } : { agent: Symbol("owner") },
		});
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("owner"),
				createdAt: 0,
				isSeeded: false,
				cwd: join(workspace, "missing"),
			},
			events: [],
		}));
		ctx.provide("workingDirectory", {
			ensure: async () => {
				throw failure;
			},
		});
		const service = new WorkspaceReviewService(ctx);
		const signal = new AbortController().signal;
		try {
			const catalog = await service.catalog("owner", signal);
			assert.equal(catalog.kind, "unavailable");
			assert.equal(catalog.message, String(failure));
			const reads = [
				() => service.commits("owner", workspace, "main", "main", 0, signal),
				() =>
					service.view(
						"owner",
						{ kind: "uncommitted", repository: workspace, stage: "unstaged" },
						signal,
					),
				() =>
					service.view(
						"owner",
						{
							kind: "branch",
							repository: workspace,
							ref: "main",
							base: "main",
							revision: { kind: "all-commits" },
						},
						signal,
					),
				() =>
					service.file(
						"owner",
						{
							kind: "revision",
							repository: workspace,
							before: null,
							after: "head",
						},
						"file.txt",
						signal,
					),
			];
			for (const read of reads)
				await assert.rejects(read, (error: unknown) => error === failure);
		} finally {
			rmSync(workspace, { recursive: true, force: true });
		}
	},
);

test("catalog uses the Session's effective directory and reports unavailable Git without activating it", async () => {
	const ctx = new Context();
	const resolveAgent = vi.fn();
	const event: SessionEvent<"workspace-root/change"> = {
		type: "workspace-root/change",
		seq: SessionSeq(0),
		time: 0,
		data: { cwd: tmpdir() },
	};
	ctx.provide("sessionController", { resolveAgent });
	mockSessionStorage(ctx, () => ({
		meta: {
			version: 4,
			id: SessionId("owner"),
			createdAt: 0,
			isSeeded: false,
			cwd: "/original",
		},
		events: [event],
	}));
	const service = new WorkspaceReviewService(ctx);
	const result = await service.catalog("owner", new AbortController().signal);
	assert.equal(result.kind, "unavailable");
	assert.equal(result.cwd, tmpdir());
	assert.equal(resolveAgent.mock.calls.length, 0);
});

test.each(["recovered", "failed", "cancelled"])(
	"catalog missing-directory recovery: %s",
	async (outcome) => {
		const project = mkdtempSync(join(tmpdir(), "dsh-catalog-recovery-"));
		const missing = join(project, "removed-worktree");
		execFileSync("git", ["init", "--initial-branch=main"], { cwd: project });
		const ctx = new Context();
		const controller = new AbortController();
		const agent = Symbol("owner-agent");
		const resolveAgent = vi.fn(async () => ({ agent }));
		const ensure = vi.fn<Context["workingDirectory"]["ensure"]>(async () => {
			if (outcome === "failed") throw new Error("Original project unavailable");
			if (outcome === "cancelled") {
				controller.abort();
				controller.signal.throwIfAborted();
			}
			return project;
		});
		const event: SessionEvent<"workspace-root/change"> = {
			type: "workspace-root/change",
			seq: SessionSeq(0),
			time: 0,
			data: { cwd: missing },
		};
		ctx.provide("sessionController", { resolveAgent });
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("owner"),
				createdAt: 0,
				isSeeded: false,
				cwd: project,
			},
			events: [event],
		}));
		ctx.provide("workingDirectory", { ensure });
		const service = new WorkspaceReviewService(ctx);
		try {
			if (outcome === "cancelled")
				await assert.rejects(service.catalog("owner", controller.signal), {
					name: "AbortError",
				});
			else {
				const catalog = await service.catalog("owner", controller.signal);
				if (outcome === "recovered") {
					assert.equal(catalog.kind, "git");
					assert.equal(catalog.repository.cwd, realpathSync(project));
				} else {
					assert.equal(catalog.kind, "unavailable");
					assert.match(catalog.message, /Original project unavailable/);
				}
			}
			assert.deepEqual(resolveAgent.mock.calls, [["owner"]]);
			assert.deepEqual(ensure.mock.calls, [[agent, controller.signal]]);
		} finally {
			rmSync(project, {
				recursive: true,
				force: true,
				maxRetries: 5,
				retryDelay: 50,
			});
		}
	},
);

test("discovers multiple modified repositories in session history with path memoization", async () => {
	const workspace = realpathSync(
		mkdtempSync(join(tmpdir(), "dsh-multi-repo-review-")),
	);
	try {
		const repoA = join(workspace, "repo-a");
		const repoB = join(workspace, "repo-b");
		mkdirSync(join(repoA, "src", "client"), { recursive: true });
		mkdirSync(join(repoB, "pkg", "sub"), { recursive: true });
		execFileSync("git", ["init", "--initial-branch=main"], { cwd: repoA });
		execFileSync("git", ["init", "--initial-branch=feature"], { cwd: repoB });
		execFileSync(
			"git",
			[
				"-c",
				"user.name=T",
				"-c",
				"user.email=t@e.com",
				"commit",
				"--allow-empty",
				"-m",
				"init",
			],
			{ cwd: repoA },
		);
		execFileSync(
			"git",
			[
				"-c",
				"user.name=T",
				"-c",
				"user.email=t@e.com",
				"commit",
				"--allow-empty",
				"-m",
				"init",
			],
			{ cwd: repoB },
		);

		const events: SessionEvent[] = [];
		const edit = (path: string) => {
			const callId = ToolCallId(`call-${events.length}`);
			events.push({
				type: "tool/call",
				seq: SessionSeq(events.length),
				time: 0,
				data: { turn: 1, step: 1, callId, name: "write", arguments: "{}" },
			});
			events.push({
				type: "tool/result",
				surfaceOp: "append",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					turn: 1,
					step: 1,
					message: {
						id: MessageId(`res-${events.length}`),
						source: { kind: "tool", callId },
						role: "tool",
						toolCallId: callId,
						content: [],
						isError: false,
					},
					meta: { path },
				},
			});
		};

		edit(join(repoA, "src", "client", "app.tsx"));
		edit(join(repoA, "src", "client", "button.tsx"));
		edit(join(repoA, "src", "utils.ts"));
		edit(join(repoA, "package.json"));
		edit(join(repoB, "pkg", "sub", "main.go"));
		edit(join(repoB, "go.mod"));

		const ctx = new Context();
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("s1"),
				createdAt: 0,
				isSeeded: false,
				cwd: workspace,
			},
			events,
		}));
		const service = new WorkspaceReviewService(ctx);
		const signal = new AbortController().signal;
		const catalog = await service.catalog("s1", signal);
		assert.equal(catalog.kind, "git");
		assert.equal(catalog.repositories.length, 2);
		assert.equal(catalog.repositories[0].cwd, repoA);
		assert.equal(catalog.repositories[1].cwd, repoB);
	} finally {
		rmSync(workspace, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 50,
		});
	}
});

test("catalog remains available when a secondary repository fails to read", async () => {
	const workspace = realpathSync(
		mkdtempSync(join(tmpdir(), "dsh-resilient-review-")),
	);
	try {
		const repoA = join(workspace, "repo-a");
		const repoB = join(workspace, "repo-b");
		mkdirSync(repoA);
		mkdirSync(repoB);
		const gitA = (...args: string[]) =>
			execFileSync("git", args, {
				cwd: repoA,
				encoding: "utf8",
				stdio: ["pipe", "pipe", "pipe"],
			}).trim();
		gitA("init", "--initial-branch=main");
		gitA(
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.com",
			"commit",
			"--allow-empty",
			"-m",
			"Initial A",
		);

		const events: SessionEvent[] = [];
		const edit = (path: string) => {
			const callId = ToolCallId(`call-${events.length}`);
			events.push({
				type: "tool/call",
				seq: SessionSeq(events.length),
				time: 0,
				data: { turn: 1, step: 1, callId, name: "write", arguments: "{}" },
			});
			events.push({
				type: "tool/result",
				surfaceOp: "append",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					turn: 1,
					step: 1,
					message: {
						id: MessageId(`res-${events.length}`),
						source: { kind: "tool", callId },
						role: "tool",
						toolCallId: callId,
						content: [],
						isError: false,
					},
					meta: { path },
				},
			});
		};
		edit(join(repoA, "file.txt"));
		edit(join(repoB, "file.txt"));

		const ctx = new Context();
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("s1"),
				createdAt: 0,
				isSeeded: false,
				cwd: workspace,
			},
			events,
		}));
		const service = new WorkspaceReviewService(ctx);
		const signal = new AbortController().signal;
		const catalog = await service.catalog("s1", signal);
		assert.equal(catalog.kind, "git");
		assert.equal(catalog.repositories.length, 1);
		assert.equal(catalog.repositories[0].cwd, repoA);
	} finally {
		rmSync(workspace, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 50,
		});
	}
});

test("inspectSession reads from attached in-memory session when available without opening persistence", async () => {
	const ctx = new Context();
	const id = SessionId("attached-session");
	const header: SessionHeader = {
		version: 4,
		id,
		createdAt: 0,
		isSeeded: false,
		cwd: tmpdir(),
	};
	const session = createSession(id, header);
	ctx.provide("sessions", {
		get: (targetId: SessionId) =>
			targetId === session.id ? session : undefined,
	});
	const open = vi.fn();
	ctx.provide("sessionPersistence", { open });
	const service = new WorkspaceReviewService(ctx);
	const result = await service.catalog(
		session.id,
		new AbortController().signal,
	);
	assert.equal(result.kind, "unavailable");
	assert.equal(
		open.mock.calls.length,
		0,
		"Attached session must not call sessionPersistence.open",
	);
});

test("WorkspaceReviewService resolves injected services through Cordis plugin fiber without inject error", async () => {
	const root = new Context();
	const id = SessionId("test-session");
	const header: SessionHeader = {
		version: 4,
		id,
		createdAt: 0,
		isSeeded: false,
		cwd: tmpdir(),
	};
	const session = createSession(id, header);

	const app = root.plugin(function ProviderFiber(ctx) {
		ctx.provide("sessions", {
			get: (targetId: SessionId) =>
				targetId === session.id ? session : undefined,
		});
		ctx.provide("sessionPersistence", { open: vi.fn() });
		ctx.provide("sessionController", {});
		ctx.provide("workingDirectory", {});
	});
	await app.await();

	const pluginFiber = root.plugin(function HostFiber(ctx) {
		ctx.plugin(WorkspaceReviewService);
	});
	await pluginFiber.await();

	const signal = new AbortController().signal;
	const view = await root.workspaceReview.catalog(session.id, signal);
	assert.equal(view.kind, "unavailable");
});

test("resolve and review endpoints accept files, linked worktrees, and repositories outside the Session cwd", async () => {
	const workspace = mkdtempSync(join(tmpdir(), "dsh-resolve-"));
	const repository = join(workspace, "repo");
	const worktree = join(workspace, "linked");
	const separate = join(workspace, "separate");
	const nonGit = join(workspace, "non-git");
	mkdirSync(repository);
	mkdirSync(separate);
	mkdirSync(nonGit);
	const gitIn = (cwd: string, ...args: string[]): string =>
		execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: ["pipe", "pipe", "pipe"],
		}).trim();
	gitIn(repository, "init", "--initial-branch=main");
	gitIn(repository, "config", "user.name", "Diff Test");
	gitIn(repository, "config", "user.email", "diff@example.test");
	writeFileSync(join(repository, "initial.txt"), "initial\n");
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
	gitIn(repository, "worktree", "add", "-b", "linked-branch", worktree);
	writeFileSync(join(worktree, "worktree.txt"), "from worktree\n");
	gitIn(worktree, "add", ".");
	gitIn(
		worktree,
		"-c",
		"user.name=Diff Test",
		"-c",
		"user.email=diff@example.test",
		"commit",
		"-m",
		"Worktree change",
	);

	gitIn(separate, "init", "--initial-branch=main");
	gitIn(separate, "config", "user.name", "Diff Test");
	gitIn(separate, "config", "user.email", "diff@example.test");
	writeFileSync(join(separate, "sep.txt"), "sep\n");
	gitIn(separate, "add", ".");
	gitIn(separate, "commit", "-m", "Initial separate");
	gitIn(separate, "branch", "topic");
	gitIn(separate, "update-ref", "refs/remotes/origin/main", "HEAD");
	gitIn(
		separate,
		"symbolic-ref",
		"refs/remotes/origin/HEAD",
		"refs/remotes/origin/main",
	);

	const ctx = new Context();
	ctx.provide("sessionController", { resolveAgent: vi.fn() });
	mockSessionStorage(ctx, () => ({
		meta: {
			version: 4,
			id: SessionId("owner"),
			createdAt: 0,
			isSeeded: false,
			cwd: repository,
		},
		events: [],
	}));
	const service = new WorkspaceReviewService(ctx);
	const signal = new AbortController().signal;
	try {
		gitIn(repository, "checkout", "-q", "feature");
		const featureSha = gitIn(repository, "rev-parse", "feature");
		const featureDate = gitIn(
			repository,
			"show",
			"-s",
			"--format=%aI",
			featureSha,
		);
		const scope = await service.resolve(
			"owner",
			{ repository: "initial.txt", commit: featureSha },
			signal,
		);
		assert.deepEqual(scope, {
			kind: "branch",
			repository: realpathSync(repository),
			ref: "refs/heads/feature",
			base: { kind: "manual", ref: "refs/remotes/origin/main" },
			revision: {
				kind: "commit",
				commit: {
					sha: featureSha,
					subject: "Initial",
					author: "Diff Test",
					date: featureDate,
				},
			},
		});

		const worktreeScope = await service.resolve(
			"owner",
			{ repository: worktree, commit: gitIn(worktree, "rev-parse", "HEAD") },
			signal,
		);
		assert(worktreeScope.kind === "branch");
		assert.equal(worktreeScope.repository, realpathSync(worktree));
		assert.equal(worktreeScope.ref, "refs/heads/linked-branch");
		assert.deepEqual(worktreeScope.base, {
			kind: "manual",
			ref: "refs/remotes/origin/main",
		});
		const worktreeView = await service.view(
			"owner",
			{ ...worktreeScope, base: worktreeScope.base.ref },
			signal,
		);
		assert.equal(worktreeView.kind, "diff");
		assert.deepEqual(
			worktreeView.view.diffs.map((file) => file.path),
			["worktree.txt"],
		);
		const worktreeCommits = await service.commits(
			"owner",
			worktreeScope.repository,
			"refs/heads/linked-branch",
			"refs/remotes/origin/main",
			0,
			signal,
		);
		assert.equal(worktreeCommits.commits.length, 1);

		const separateScope = await service.resolve(
			"owner",
			{ repository: separate, commit: gitIn(separate, "rev-parse", "topic") },
			signal,
		);
		assert.equal(separateScope.repository, realpathSync(separate));

		await assert.rejects(
			service.resolve("owner", { repository: nonGit, commit: "HEAD" }, signal),
			/No Git repository/,
		);
	} finally {
		rmSync(workspace, { recursive: true, force: true });
	}
});

test("resolve and view work for an explicit repository even when the Session cwd is not a Git repository", async () => {
	const workspace = realpathSync(
		mkdtempSync(join(tmpdir(), "dsh-nongit-cwd-resolve-")),
	);
	const repo = join(workspace, "repo");
	mkdirSync(repo);
	const git = (...args: string[]): string =>
		execFileSync("git", args, {
			cwd: repo,
			encoding: "utf8",
			stdio: ["pipe", "pipe", "pipe"],
		}).trim();
	git("init", "--initial-branch=main");
	git("config", "user.name", "Diff Test");
	git("config", "user.email", "diff@example.test");
	writeFileSync(join(repo, "file.txt"), "hello\n");
	git("add", ".");
	git("commit", "-m", "Initial");
	git("checkout", "-b", "feature");
	writeFileSync(join(repo, "file.txt"), "updated\n");
	git("commit", "-am", "Feature");
	git("update-ref", "refs/remotes/origin/main", "main");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

	const ctx = new Context();
	ctx.provide("sessionController", { resolveAgent: vi.fn() });
	mockSessionStorage(ctx, () => ({
		meta: {
			version: 4,
			id: SessionId("owner"),
			createdAt: 0,
			isSeeded: false,
			cwd: workspace,
		},
		events: [],
	}));
	const service = new WorkspaceReviewService(ctx);
	const signal = new AbortController().signal;
	try {
		const catalog = await service.catalog("owner", signal);
		assert.equal(catalog.kind, "unavailable");
		const scope = await service.resolve(
			"owner",
			{ repository: repo, commit: git("rev-parse", "HEAD") },
			signal,
		);
		assert.equal(scope.kind, "branch");
		assert.equal(scope.repository, repo);
		const view = await service.view(
			"owner",
			{ ...scope, base: scope.base.ref },
			signal,
		);
		assert.equal(view.kind, "diff");
		assert.equal(view.view.diffs[0].path, "file.txt");
	} finally {
		rmSync(workspace, { recursive: true, force: true });
	}
});

test("discovers repositories from native and PTC apply_patch events", async () => {
	const workspace = realpathSync(
		mkdtempSync(join(tmpdir(), "dsh-apply-patch-review-")),
	);
	try {
		const initRepo = (name: string) => {
			const dir = join(workspace, name);
			mkdirSync(dir);
			execFileSync("git", ["init", "--initial-branch=main"], { cwd: dir });
			execFileSync(
				"git",
				[
					"-c",
					"user.name=Test",
					"-c",
					"user.email=test@example.com",
					"commit",
					"--allow-empty",
					"-m",
					"Initial",
				],
				{ cwd: dir },
			);
			return dir;
		};
		const repoAdd = initRepo("repo-add");
		const repoMeta = initRepo("repo-meta");
		const repoMoveSrc = initRepo("repo-move-src");
		const repoMoveDst = initRepo("repo-move-dst");
		const repoPartialCompleted = initRepo("repo-partial-completed");
		const repoPartialDst = initRepo("repo-partial-dst");
		const repoPtc = initRepo("repo-ptc");
		const repoIgnored = initRepo("repo-ignored");

		for (const [dir, file] of [
			[repoAdd, "added.txt"],
			[repoMeta, "updated.txt"],
			[repoMoveSrc, "moved-from.txt"],
			[repoMoveDst, "moved-to.txt"],
			[repoPartialDst, "partial-to.txt"],
			[repoPtc, "ptc-added.txt"],
		] as const) {
			writeFileSync(join(dir, file), "content\n");
		}

		const events: SessionEvent[] = [];
		const pushNativePatch = (
			text: string,
			diffs: { path: string; oldText: string | null; newText: string }[],
			options: { isError?: boolean; stopped?: boolean } = {},
		) => {
			const callId = ToolCallId(`patch-${events.length}`);
			events.push({
				type: "tool/call",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					turn: 1,
					step: 1,
					callId,
					name: "apply_patch",
					arguments: "{}",
				},
			});
			events.push({
				type: "tool/result",
				surfaceOp: "append",
				seq: SessionSeq(events.length),
				time: 0,
				data: {
					turn: 1,
					step: 1,
					message: {
						id: MessageId(`res-${events.length}`),
						source: { kind: "tool", callId },
						role: "tool",
						toolCallId: callId,
						content: [{ type: "text", text }],
						isError: options.isError ?? false,
					},
					meta: { diffs, stopped: options.stopped ?? false },
				},
			});
		};

		// 1. Creation only: upstream leaves `diffs` empty (`before === null`), path comes from `content`
		pushNativePatch(
			`Success. Updated the following files:\nA ${join(repoAdd, "added.txt")}`,
			[],
		);
		// 2. Update/delete: discovered via `meta.diffs` even with minimal text
		pushNativePatch("Success. No operations in patch.", [
			{
				path: join(repoMeta, "updated.txt"),
				oldText: "old",
				newText: "new",
			},
		]);
		// 3. Cross-repo move: source in `meta.diffs`, new destination in `content` (`M <dest>`)
		pushNativePatch(
			`Success. Updated the following files:\nM ${join(repoMoveDst, "moved-to.txt")}`,
			[
				{
					path: join(repoMoveSrc, "moved-from.txt"),
					oldText: "old",
					newText: "",
				},
			],
		);
		// 4. Stopped patch: completed operations and failed partial move write destination are discovered; unexecuted/unknown lines are ignored
		pushNativePatch(
			[
				"Patch stopped after 1 of 4 operations.",
				"Completed:",
				`D ${join(repoPartialCompleted, "deleted.txt")}`,
				"Failed:",
				`- operation 2 (move ${join(repoIgnored, "src.txt")} -> ${join(repoPartialDst, "partial-to.txt")}, patch line 2): source delete denied`,
				`  destination ${join(repoPartialDst, "partial-to.txt")} was written; source ${join(repoIgnored, "src.txt")} remains`,
				"Outcome unknown:",
				`- operation 3 (update ${join(repoIgnored, "unknown.txt")}, patch line 8): cancelled`,
				"Not executed:",
				`- operation 4 (add ${join(repoIgnored, "skipped.txt")})`,
			].join("\n"),
			[],
			{ stopped: true },
		);
		// 5. Failed native & PTC `apply_patch` calls must be ignored
		pushNativePatch(
			`Success. Updated the following files:\nA ${join(repoIgnored, "err.txt")}`,
			[{ path: join(repoIgnored, "err.txt"), oldText: "a", newText: "b" }],
			{ isError: true },
		);
		events.push({
			type: "tool/ptc-dispatch",
			seq: SessionSeq(events.length),
			time: 0,
			data: {
				rootCallId: ToolCallId("run"),
				parentCallId: ToolCallId("run"),
				subCallId: ToolCallId(`sub-${events.length}`),
				name: "apply_patch",
				arguments: {},
				content: [
					{
						type: "text",
						text: `Success. Updated the following files:\nA ${join(repoIgnored, "ptc-err.txt")}`,
					},
				],
				isError: true,
				meta: { diffs: [], stopped: false },
			},
		});
		// 6. Successful PTC `apply_patch`
		events.push({
			type: "tool/ptc-dispatch",
			seq: SessionSeq(events.length),
			time: 0,
			data: {
				rootCallId: ToolCallId("run"),
				parentCallId: ToolCallId("run"),
				subCallId: ToolCallId(`sub-${events.length}`),
				name: "apply_patch",
				arguments: {},
				content: [
					{
						type: "text",
						text: `Success. Updated the following files:\nA ${join(repoPtc, "ptc-added.txt")}`,
					},
				],
				isError: false,
				meta: { diffs: [], stopped: false },
			},
		});

		const ctx = new Context();
		mockSessionStorage(ctx, () => ({
			meta: {
				version: 4,
				id: SessionId("patch-session"),
				createdAt: 0,
				isSeeded: false,
				cwd: workspace,
			},
			events,
		}));
		const service = new WorkspaceReviewService(ctx);
		const catalog = await service.catalog(
			"patch-session",
			new AbortController().signal,
		);
		assert.equal(catalog.kind, "git");
		assert.deepEqual(
			catalog.repositories.map((repo) => repo.cwd),
			[
				repoAdd,
				repoMeta,
				repoMoveSrc,
				repoMoveDst,
				repoPartialCompleted,
				repoPartialDst,
				repoPtc,
			],
		);
	} finally {
		rmSync(workspace, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 50,
		});
	}
});
