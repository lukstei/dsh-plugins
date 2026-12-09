import assert from "node:assert/strict";
import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-session-controller";
import type {} from "@deepseek-ai/dsh-session";
import {
	type SessionEvent,
	type SessionHeader,
	SessionId,
} from "@deepseek-ai/dsh-session/types";
import type {} from "@deepseek-ai/dsh-session-persistence";
import type {} from "@deepseek-ai/dsh-tool-registry-ptc/types";
import type {} from "@deepseek-ai/dsh-tools";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-working-directory";
import type {
	GitCommitPage,
	GitFileContents,
	GitRepository,
	GitSnapshot,
	PresentedReviewScope,
	ReviewCatalog,
	ReviewSelection,
	ReviewTarget,
	ReviewView,
} from "@lukstei/util-review-ui/types";
import { z } from "zod";
import {
	compare,
	listCommits,
	readFileContents,
	readRepository,
	repositoryRoot,
	resolveCommitReview,
} from "./git-service.ts";

const editedPathSchema = z.object({ path: z.string().refine(isAbsolute) });
const patchDiffMetaSchema = z.object({
	diffs: z.array(z.object({ path: z.string() })),
});
const textPartSchema = z.object({
	type: z.literal("text"),
	text: z.string(),
});

type MutationTool = "write" | "edit" | "apply_patch";

function isMutationTool(name: string): name is MutationTool {
	return name === "write" || name === "edit" || name === "apply_patch";
}

function extractEditedPath(meta: unknown): string[] {
	const parsed = editedPathSchema.safeParse(meta);
	return parsed.success ? [parsed.data.path] : [];
}

function extractPatchPaths(meta: unknown, content: unknown): string[] {
	const paths: string[] = [];
	const seen = new Set<string>();
	const add = (candidate: string) => {
		if (isAbsolute(candidate) && !seen.has(candidate)) {
			seen.add(candidate);
			paths.push(candidate);
		}
	};
	const parsedMeta = patchDiffMetaSchema.safeParse(meta);
	if (parsedMeta.success) {
		for (const diff of parsedMeta.data.diffs) add(diff.path);
	}
	if (Array.isArray(content)) {
		for (const part of content) {
			const parsedPart = textPartSchema.safeParse(part);
			if (!parsedPart.success) continue;
			let section: "completed" | "failed" | "other" | null = null;
			for (const line of parsedPart.data.text.split("\n")) {
				if (
					line === "Success. Updated the following files:" ||
					line === "Completed:"
				) {
					section = "completed";
					continue;
				}
				if (line === "Failed:") {
					section = "failed";
					continue;
				}
				if (line === "Outcome unknown:" || line === "Not executed:") {
					section = "other";
					continue;
				}
				if (section === "completed") {
					const match = /^[AMD] (.+)$/.exec(line);
					if (match !== null && match[1] !== undefined) add(match[1]);
				} else if (section === "failed") {
					const match =
						/^ {2}destination (.+) was written; source .+ remains$/.exec(line);
					if (match !== null && match[1] !== undefined) add(match[1]);
				}
			}
		}
	}
	return paths;
}

export class WorkspaceReviewService extends TypertRemoteService {
	static inject = [
		"sessionController",
		"workingDirectory",
		"sessions",
		"sessionPersistence",
	] as const;

	private locationsCache = new Map<
		string,
		| { kind: "git"; cwd: string; repositories: string[] }
		| { kind: "empty"; cwd: string; error: unknown }
		| { kind: "unavailable"; cwd: string; error: unknown }
	>();

	constructor(ctx: Context) {
		super(ctx, "workspaceReview");
	}

	private async inspectSession(
		sessionId: string,
		signal?: AbortSignal,
	): Promise<{ meta: SessionHeader; events: readonly SessionEvent[] }> {
		const sid = SessionId(sessionId);
		const attached = this.ctx.sessions.get(sid);
		if (attached !== undefined) {
			return {
				meta: attached.header,
				events: attached.snapshotEvents(),
			};
		}
		const handle = await this.ctx.sessionPersistence.open(
			sid,
			"read",
			signal ? { signal } : undefined,
		);
		try {
			const result = await handle.read(
				undefined,
				undefined,
				signal ? { signal } : undefined,
			);
			return {
				meta: handle.header,
				events: result.events,
			};
		} finally {
			await handle.close();
		}
	}

	private async sessionCwd(
		sessionId: string,
		signal: AbortSignal,
	): Promise<string> {
		const cached = this.locationsCache.get(sessionId);
		const locations =
			cached !== undefined ? cached : await this.locations(sessionId, signal);
		if (locations.kind === "unavailable") throw locations.error;
		return locations.cwd;
	}

	private async directory(
		sessionId: string,
		signal: AbortSignal,
		target: string,
	): Promise<string> {
		await this.sessionCwd(sessionId, signal);
		return target;
	}

	private async repositoryFor(
		sessionId: string,
		signal: AbortSignal,
		repository: string,
	): Promise<string> {
		const sessionCwd = await this.sessionCwd(sessionId, signal);
		let cwd =
			repository.trim() === "" ? sessionCwd : resolve(sessionCwd, repository);
		const info = await stat(cwd);
		if (info.isFile()) cwd = dirname(cwd);
		const root = await repositoryRoot(cwd, signal);
		if (root === null) throw new Error(`No Git repository at ${cwd}`);
		return root;
	}

	private async locations(
		sessionId: string,
		signal: AbortSignal,
	): Promise<
		| { kind: "git"; cwd: string; repositories: string[] }
		| { kind: "empty"; cwd: string; error: unknown }
		| { kind: "unavailable"; cwd: string; error: unknown }
	> {
		const cached = this.locationsCache.get(sessionId);
		if (cached !== undefined) return cached;
		const inspection = await this.inspectSession(sessionId, signal);
		assert(inspection.meta.cwd, "Review requires a Session workspace");
		// edge case: the Host ignores `working-directory/change` from older logs and resumes those Sessions in `header.cwd`.
		let cwd = inspection.meta.cwd;
		let changeIndex = -1;
		let inEnvironment = false;
		for (const [index, event] of inspection.events.entries()) {
			if (event.type !== "workspace-root/change") continue;
			const selects = event.data.environment !== undefined;
			// edge case: selecting or leaving a tool environment records an unchanged local `cwd`, which is no directory move.
			if (event.data.cwd !== cwd || !(selects || inEnvironment))
				changeIndex = index;
			cwd = event.data.cwd;
			inEnvironment = selects;
		}
		try {
			signal.throwIfAborted();
			try {
				await stat(cwd);
			} catch (error) {
				signal.throwIfAborted();
				if (
					error instanceof Error &&
					"code" in error &&
					error.code === "ENOENT"
				) {
					const result = await this.ctx.sessionController.resolveAgent(
						SessionId(sessionId),
					);
					if ("error" in result) throw result.error;
					cwd = await this.ctx.workingDirectory.ensure(result.agent, signal);
				} else throw error;
			}
			signal.throwIfAborted();
			const repositories: string[] = [];
			const root = await repositoryRoot(cwd, signal);
			if (root !== null) repositories.push(root);

			const calls = new Map<string, MutationTool>();
			const files = new Set<string>();
			const dirCache = new Map<string, string | null>();
			if (root !== null) dirCache.set(root, root);

			for (const event of inspection.events.slice(changeIndex + 1)) {
				if (event.type === "tool/call" && isMutationTool(event.data.name))
					calls.set(event.data.callId, event.data.name);
				let toolName: MutationTool;
				let meta: SessionEvent<"tool/result">["data"]["meta"];
				let content: unknown;
				if (event.type === "tool/ptc-dispatch") {
					if (event.data.isError || !isMutationTool(event.data.name)) continue;
					toolName = event.data.name;
					meta = event.data.meta;
					content = event.data.content;
				} else if (
					event.type === "tool/result" &&
					!event.data.message.isError
				) {
					const called = calls.get(event.data.message.toolCallId);
					if (called === undefined) continue;
					toolName = called;
					meta = event.data.meta;
					content = event.data.message.content;
				} else continue;

				const paths =
					toolName === "apply_patch"
						? extractPatchPaths(meta, content)
						: extractEditedPath(meta);
				for (const path of paths) {
					if (files.has(path)) continue;
					files.add(path);
					const directory = dirname(path);

					let repository: string | null;
					const cached = dirCache.get(directory);
					if (cached !== undefined) {
						repository = cached;
					} else {
						let canonicalDir = directory;
						try {
							await stat(directory);
							canonicalDir = await realpath(directory);
						} catch (error) {
							signal.throwIfAborted();
							if (
								error instanceof Error &&
								"code" in error &&
								error.code === "ENOENT"
							) {
								dirCache.set(directory, null);
								continue;
							}
							throw error;
						}
						repository = await repositoryRoot(directory, signal);
						dirCache.set(directory, repository);
						if (canonicalDir !== directory) {
							dirCache.set(canonicalDir, repository);
						}
						if (repository !== null) {
							let current = canonicalDir;
							while (
								current !== repository &&
								current.startsWith(repository) &&
								current !== dirname(current)
							) {
								current = dirname(current);
								dirCache.set(current, repository);
							}
						}
					}
					if (repository !== null && !repositories.includes(repository)) {
						repositories.push(repository);
					}
				}
			}

			let result:
				| { kind: "git"; cwd: string; repositories: string[] }
				| { kind: "empty"; cwd: string; error: unknown };
			if (repositories.length > 0) {
				result = { kind: "git", cwd, repositories };
			} else {
				result = {
					kind: "empty",
					cwd,
					error: new Error(
						"No Git repository found in the working directory or edited files",
					),
				};
			}
			this.locationsCache.set(sessionId, result);
			return result;
		} catch (error) {
			signal.throwIfAborted();
			const failure = { kind: "unavailable" as const, cwd, error };
			this.locationsCache.set(sessionId, failure);
			return failure;
		}
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async catalog(
		sessionId: string,
		signal: AbortSignal,
	): Promise<ReviewCatalog> {
		this.locationsCache.delete(sessionId);
		const locations = await this.locations(sessionId, signal);
		if (locations.kind !== "git")
			return {
				kind: "unavailable",
				cwd: locations.cwd,
				message: String(locations.error),
			};
		try {
			const settled = await Promise.allSettled(
				locations.repositories.map((cwd) => readRepository(cwd, signal)),
			);
			const repositories: GitRepository[] = [];
			for (const result of settled) {
				if (result.status === "fulfilled") {
					repositories.push(result.value);
				}
			}
			if (repositories.length === 0) {
				return {
					kind: "unavailable",
					cwd: locations.cwd,
					message: "No repositories could be read",
				};
			}
			return {
				kind: "git",
				repository: repositories[0],
				repositories,
			};
		} catch (error) {
			signal.throwIfAborted();
			return {
				kind: "unavailable",
				cwd: locations.cwd,
				message: String(error),
			};
		}
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async resolve(
		sessionId: string,
		target: ReviewTarget,
		signal: AbortSignal,
	): Promise<PresentedReviewScope> {
		return resolveCommitReview(
			await this.repositoryFor(sessionId, signal, target.repository),
			target,
			signal,
		);
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async commits(
		sessionId: string,
		repository: string,
		branch: string,
		base: string,
		offset: number,
		signal: AbortSignal,
	): Promise<GitCommitPage> {
		const cwd = await this.directory(sessionId, signal, repository);
		return listCommits(cwd, branch, base, offset, signal);
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async view(
		sessionId: string,
		selection: ReviewSelection,
		signal: AbortSignal,
	): Promise<ReviewView> {
		switch (selection.kind) {
			case "branch":
				return {
					kind: "diff",
					view: await compare(
						await this.directory(sessionId, signal, selection.repository),
						selection.revision.kind === "all-commits"
							? { kind: "branch", branch: selection.ref, base: selection.base }
							: {
									kind: "commit",
									commit: selection.revision.commit.sha,
								},
						signal,
					),
				};
			case "commit":
				return {
					kind: "diff",
					view: await compare(
						await this.directory(sessionId, signal, selection.repository),
						{ kind: "commit", commit: selection.commit.sha },
						signal,
					),
				};
			case "uncommitted":
				return {
					kind: "diff",
					view: await compare(
						await this.directory(sessionId, signal, selection.repository),
						{ kind: selection.stage },
						signal,
					),
				};
			default:
				selection satisfies never;
				throw new Error("Unknown review scope");
		}
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async file(
		sessionId: string,
		snapshot: GitSnapshot,
		path: string,
		signal: AbortSignal,
	): Promise<GitFileContents> {
		const cwd = await this.directory(sessionId, signal, snapshot.repository);
		return readFileContents(cwd, snapshot, path, signal);
	}
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		workspaceReview: WorkspaceReviewService;
	}
}
