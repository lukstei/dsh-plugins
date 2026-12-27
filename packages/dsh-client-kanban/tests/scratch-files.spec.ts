import assert from "node:assert/strict";
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceDirectoryEntry,
	WorkspaceDirectoryListing,
} from "@deepseek-ai/dsh-api-workspace-files/types";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { RemoteError } from "@deepseek-ai/dsh-typert-protocol";
import { describe, expect, test } from "vitest";
import {
	handoffChain,
	type ListScratchDirectory,
	loadScratchFiles,
	sessionWorkspaceDirectory,
} from "../src/client/scratch-files.ts";

const signal = new AbortController().signal;
const workspaceRoot = "/repo";

/** One summary with an optional handoff parent projected onto it. */
function summary(id: string, parent?: string): SessionSummary {
	const sessionId = SessionId(id);
	const base: SessionSummary = {
		id: sessionId,
		displayTitle: id,
		running: false,
		blank: false,
		updatedAt: 1000,
		retainedBy: {},
	};
	if (parent === undefined) return base;
	return {
		...base,
		// type-safe: the handoff package owns the projection key; the client summary carries it as data.
		projectionValues: {
			handoffParent: SessionId(parent),
		} as SessionSummary["projectionValues"],
	};
}

/** One ready session list over the given summaries. */
function stateOf(...summaries: SessionSummary[]): SessionListState {
	return {
		ids: summaries.map((entry) => entry.id),
		byId: Object.fromEntries(summaries.map((entry) => [entry.id, entry])),
		phase: "ready",
		projectionsBySession: {},
	};
}

/** A lister that answers from a fixed directory map and reports anything else as missing. */
function listOf(
	directories: Readonly<Record<string, readonly WorkspaceDirectoryEntry[]>>,
): ListScratchDirectory {
	return async (path) => {
		const entries = directories[path];
		if (entries === undefined) {
			return {
				ok: false,
				error: new RemoteError("workspace-file/not-found", `missing ${path}`, {
					path,
				}),
			};
		}
		const value: WorkspaceDirectoryListing = {
			path,
			entries,
			truncated: false,
		};
		return { ok: true, value };
	};
}

describe("scratch path guard", () => {
	test("names the session directory under the workspace scratch root", async () => {
		const listed: string[] = [];
		await loadScratchFiles(
			SessionId("abc"),
			workspaceRoot,
			async (path) => {
				listed.push(path);
				return {
					ok: false,
					error: new RemoteError("workspace-file/not-found", "missing", {
						path,
					}),
				};
			},
			signal,
		);
		expect(listed).toEqual(["/repo/.agents/scratch/abc"]);
	});

	test("reports an id that is not one path segment as missing without reading", async () => {
		const parent = SessionId("..");
		let reads = 0;
		for (const id of [
			SessionId(""),
			parent,
			SessionId("a/b"),
			SessionId("a\\b"),
		]) {
			expect(
				await loadScratchFiles(
					id,
					workspaceRoot,
					async (path) => {
						reads += 1;
						return {
							ok: false,
							error: new RemoteError("workspace-file/not-found", "missing", {
								path,
							}),
						};
					},
					signal,
				),
			).toEqual({ status: "missing" });
		}
		expect(reads).toBe(0);
	});

	test("reports an unknown workspace directory as failed without reading", async () => {
		let reads = 0;
		expect(
			await loadScratchFiles(
				SessionId("abc"),
				undefined,
				async (path) => {
					reads += 1;
					return {
						ok: false,
						error: new RemoteError("workspace-file/not-found", "missing", {
							path,
						}),
					};
				},
				signal,
			),
		).toEqual({
			status: "failed",
			message: "session workspace directory is unknown",
		});
		expect(reads).toBe(0);
	});
});

describe("handoff chain", () => {
	test("lists the shown session first, then each handoff parent", () => {
		const state = stateOf(
			summary("current", "parent"),
			summary("parent", "grand"),
			summary("grand"),
		);
		expect(handoffChain(state, SessionId("current"))).toEqual([
			{ sessionId: SessionId("current"), depth: 0 },
			{ sessionId: SessionId("parent"), depth: 1 },
			{ sessionId: SessionId("grand"), depth: 2 },
		]);
	});

	test("stops at a parent that is no longer listed", () => {
		const state = stateOf(summary("current", "gone"), summary("current"));
		expect(handoffChain(state, SessionId("current"))).toHaveLength(1);
	});

	test("stops at a cycle instead of walking forever", () => {
		const state = stateOf(summary("a", "b"), summary("b", "a"));
		expect(handoffChain(state, SessionId("a"))).toEqual([
			{ sessionId: SessionId("a"), depth: 0 },
			{ sessionId: SessionId("b"), depth: 1 },
		]);
	});
});

describe("session workspace directory", () => {
	test("prefers the projected working directory over the original cwd", () => {
		expect(
			sessionWorkspaceDirectory({
				cwd: "/original",
				projectionValues: { workingDirectory: "/moved" },
			}),
		).toBe("/moved");
	});

	test("falls back to cwd when the projection is absent or not a string", () => {
		expect(sessionWorkspaceDirectory({ cwd: "/original" })).toBe("/original");
		expect(
			sessionWorkspaceDirectory({
				cwd: "/original",
				projectionValues: { workingDirectory: null },
			}),
		).toBe("/original");
	});

	test("returns undefined for a session without a list row", () => {
		expect(sessionWorkspaceDirectory(undefined)).toBeUndefined();
	});
});

describe("scratch file walk", () => {
	const root = "/repo/.agents/scratch/s";

	test("reports a listing the host cut off as truncated", async () => {
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			async (path) => ({
				ok: true,
				value: {
					path,
					entries: [{ name: "plan.md", type: "file" }],
					truncated: true,
				},
			}),
			signal,
		);
		expect(result).toMatchObject({ status: "ready", truncated: true });
	});

	test("lists nested files in path order with scratch-relative display paths", async () => {
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			listOf({
				[root]: [
					{ name: "sub", type: "directory" },
					{ name: "plan.md", type: "file", size: 12 },
					{ name: "notes", type: "other" },
				],
				[`${root}/sub`]: [{ name: "a.txt", type: "file" }],
			}),
			signal,
		);
		expect(result).toEqual({
			status: "ready",
			truncated: false,
			files: [
				{
					path: `${root}/plan.md`,
					displayPath: "plan.md",
					name: "plan.md",
				},
				{
					path: `${root}/sub/a.txt`,
					displayPath: "sub/a.txt",
					name: "a.txt",
				},
			],
		});
	});

	test("reports a session whose scratch directory never existed", async () => {
		expect(
			await loadScratchFiles(SessionId("s"), workspaceRoot, listOf({}), signal),
		).toEqual({ status: "missing" });
	});

	test("skips a nested directory that disappeared during the walk", async () => {
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			listOf({
				[root]: [
					{ name: "gone", type: "directory" },
					{ name: "plan.md", type: "file" },
				],
			}),
			signal,
		);
		assert(result.status === "ready");
		expect(result.files.map((file) => file.name)).toEqual(["plan.md"]);
	});

	test("reports any other read failure with its code", async () => {
		const deny: ListScratchDirectory = async (path) => ({
			ok: false,
			error: new RemoteError(
				"workspace-file/outside-workspace",
				"outside the workspace",
				{ path },
			),
		});
		expect(
			await loadScratchFiles(SessionId("s"), workspaceRoot, deny, signal),
		).toEqual({
			status: "failed",
			message: "workspace-file/outside-workspace: outside the workspace",
		});
	});

	test("caps a long directory and reports the rest as omitted", async () => {
		const entries = Array.from({ length: 120 }, (_value, index) => ({
			name: `file-${String(index).padStart(3, "0")}.md`,
			type: "file" as const,
		}));
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			listOf({ [root]: entries }),
			signal,
		);
		assert(result.status === "ready");
		expect(result.files).toHaveLength(100);
		expect(result.truncated).toBe(true);
	});

	test("does not report omitted files when exactly the cap exist", async () => {
		const entries = Array.from({ length: 100 }, (_value, index) => ({
			name: `file-${String(index).padStart(3, "0")}.md`,
			type: "file" as const,
		}));
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			listOf({ [root]: entries }),
			signal,
		);
		assert(result.status === "ready");
		expect(result.files).toHaveLength(100);
		expect(result.truncated).toBe(false);
	});

	test("stops descending past the depth cap and reports it", async () => {
		const directories: Record<string, readonly WorkspaceDirectoryEntry[]> = {};
		let path = root;
		for (let depth = 0; depth <= 4; depth += 1) {
			directories[path] = [{ name: `d${depth + 1}`, type: "directory" }];
			path = `${path}/d${depth + 1}`;
		}
		directories[path] = [{ name: "deep.md", type: "file" }];
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			listOf(directories),
			signal,
		);
		assert(result.status === "ready");
		expect(result.files).toEqual([]);
		expect(result.truncated).toBe(true);
	});

	test("turns a rejected listing into a failed outcome", async () => {
		const result = await loadScratchFiles(
			SessionId("s"),
			workspaceRoot,
			async () => {
				throw new Error("carrier lost");
			},
			signal,
		);
		expect(result).toEqual({ status: "failed", message: "carrier lost" });
	});
});
