import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { snapshotSchema } from "@lukstei/dsh-util/review";
import type {
	GitCommit,
	GitDiffView,
	GitFileContents,
	GitFileDiff,
	GitRepository,
	GitSnapshot,
	PresentedReviewScope,
	ReviewTarget,
} from "@lukstei/dsh-util/types";
import { z } from "zod";

const execute = promisify(execFile);
/** A branch whose tip is older than this is not offered as a review baseline. */
const MAX_BRANCH_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const targetSchema = z.object({ branch: z.string().min(1) });
const statusSchema = z.object({
	stacks: z.array(
		z.object({
			branches: z.array(
				z.object({
					name: z.string(),
					commits: z.array(
						z.object({
							commitId: z.string(),
							message: z.string(),
							authorName: z.string(),
							createdAt: z.string(),
						}),
					),
				}),
			),
		}),
	),
});
const diffOptions = [
	"--no-ext-diff",
	"--no-textconv",
	"--no-color",
	"--no-renames",
	"--no-relative",
];

/**
 * Config pinned on the command line, which outranks the repository's own `.git/config`.
 * A sandboxed agent can write that file, and each of these keys makes git run a program
 * outside the sandbox.
 */
const pinnedConfig = [
	"core.quotePath=false",
	"diff.autoRefreshIndex=false",
	"core.fsmonitor=false",
	"core.hooksPath=/dev/null",
	"core.pager=cat",
	"log.showSignature=false",
	"protocol.ext.allow=never",
].flatMap((entry) => ["-c", entry]);

function gitArgs(args: string[]) {
	return ["--no-optional-locks", ...pinnedConfig, ...args];
}

function runGit(
	cwd: string,
	args: string[],
	signal: AbortSignal,
	env?: NodeJS.ProcessEnv,
) {
	return execute("git", gitArgs(args), {
		cwd,
		signal,
		maxBuffer: 10 * 1024 * 1024,
		...(env === undefined ? {} : { env }),
	});
}

async function git(
	cwd: string,
	args: string[],
	signal: AbortSignal,
): Promise<string> {
	return (await runGit(cwd, args, signal)).stdout;
}

export async function repositoryRoot(
	cwd: string,
	signal: AbortSignal,
): Promise<string | null> {
	try {
		const { stdout } = await runGit(
			cwd,
			["rev-parse", "--show-toplevel"],
			signal,
			{ ...process.env, LC_ALL: "C" },
		);
		return stdout.trim();
	} catch (error) {
		signal.throwIfAborted();
		if (
			error instanceof Error &&
			"stderr" in error &&
			typeof error.stderr === "string" &&
			error.stderr.includes("fatal: not a git repository")
		)
			return null;
		throw error;
	}
}

async function resolveCommit(
	cwd: string,
	ref: string,
	signal: AbortSignal,
): Promise<string> {
	return (
		await git(
			cwd,
			["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`],
			signal,
		)
	).trim();
}

/**
 * Resolve a repository argument to the root Git reports.
 * @param base - directory a relative argument is resolved against (the agent's cwd).
 * @param repository - absolute path, or a path relative to `base`, of a file or directory inside the repository.
 * @param signal - cancellation for the filesystem and Git reads.
 * @returns the repository root, so every later read runs at the same directory.
 * @throws when the path does not exist or is not inside a Git repository.
 */
export async function repositoryFor(
	base: string,
	repository: string,
	signal: AbortSignal,
): Promise<string> {
	let cwd = repository.trim() === "" ? base : resolve(base, repository);
	const info = await stat(cwd);
	if (info.isFile()) cwd = dirname(cwd);
	const root = await repositoryRoot(cwd, signal);
	if (root === null) throw new Error(`No Git repository at ${cwd}`);
	return root;
}

async function targetBranch(cwd: string, signal: AbortSignal): Promise<string> {
	const { stdout } = await execute("but", ["--json", "config", "target"], {
		cwd,
		signal,
	});
	const value: unknown = JSON.parse(stdout);
	return targetSchema.parse(value).branch;
}

async function readStacks(cwd: string, signal: AbortSignal) {
	const { stdout } = await execute("but", ["--json", "status"], {
		cwd,
		signal,
		maxBuffer: 10 * 1024 * 1024,
	});
	const value: unknown = JSON.parse(stdout);
	return statusSchema.parse(value).stacks;
}

type ButlerInspection =
	| { kind: "unconfigured" }
	| { kind: "unavailable"; message: string }
	| {
			kind: "ready";
			target: string;
			stacks: z.infer<typeof statusSchema>["stacks"];
	  };

/**
 * Inspect GitButler metadata without failing the review read.
 * @param cwd - repository root, or a directory inside it.
 * @param signal - cancellation for every GitButler read.
 * @returns the target and applied stacks, or why they are unavailable.
 */
async function inspectButler(
	cwd: string,
	signal: AbortSignal,
): Promise<ButlerInspection> {
	try {
		const commonDir = (
			await git(cwd, ["rev-parse", "--git-common-dir"], signal)
		).trim();
		const marker = resolve(cwd, commonDir, "gitbutler");
		const info = await stat(marker);
		if (!info.isDirectory()) return { kind: "unconfigured" as const };
	} catch {
		signal.throwIfAborted();
		return { kind: "unconfigured" as const };
	}
	try {
		const [target, stacks] = await Promise.all([
			targetBranch(cwd, signal),
			readStacks(cwd, signal),
		]);
		return { kind: "ready" as const, target, stacks };
	} catch (error) {
		signal.throwIfAborted();
		const output =
			error instanceof Error
				? `${error.message} ${"stdout" in error ? String(error.stdout) : ""} ${"stderr" in error ? String(error.stderr) : ""}`
				: String(error);
		const code =
			error instanceof Error && "code" in error ? String(error.code) : "";
		const unconfigured =
			code === "ENOENT" ||
			output.includes("ENOENT") ||
			output.includes("not installed") ||
			output.includes("setup_required") ||
			output.includes("No GitButler project found") ||
			output.includes("not a GitButler project");
		if (unconfigured) return { kind: "unconfigured" as const };
		return {
			kind: "unavailable" as const,
			message: error instanceof Error ? error.message : String(error),
		};
	}
}

function branchBase(
	stacks: z.infer<typeof statusSchema>["stacks"],
	ref: string,
	target: string | null,
): string | null {
	const name = ref.startsWith("refs/heads/")
		? ref.slice("refs/heads/".length)
		: ref;
	for (const { branches } of stacks) {
		const index = branches.findIndex((branch) => branch.name === name);
		// edge case: GitButler orders branches top-first; exclude all changes below the selected branch.
		if (index !== -1 && index + 1 < branches.length)
			return `refs/heads/${branches[index + 1].name}`;
	}
	return target;
}

/**
 * Build the catalog view of a repository from one GitButler inspection.
 * @param cwd - repository root.
 * @param butler - GitButler inspection result.
 * @param signal - cancellation for every Git read.
 * @returns repository, baselines, and the reviewable branches.
 */
async function repositoryFrom(
	cwd: string,
	butler: ButlerInspection,
	signal: AbortSignal,
): Promise<GitRepository> {
	const [refs, configured] = await Promise.all([
		git(
			cwd,
			[
				"for-each-ref",
				"--sort=refname",
				"--format=%(refname)%09%(symref)%09%(committerdate:unix)",
				"refs/heads",
				"refs/remotes",
			],
			signal,
		),
		targetConfig(cwd, signal),
	]);
	const entries = refs
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [ref, symbolic, committed] = line.split("\t");
			return { ref, symbolic, modifiedAt: Number(committed) * 1000 };
		});
	const defaults = [
		...new Set(
			entries
				.filter(
					(item) =>
						item.ref.startsWith("refs/remotes/") &&
						item.ref.endsWith("/HEAD") &&
						item.symbolic !== "",
				)
				.map((item) => item.symbolic),
		),
	];
	const label = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, "");
	const target = defaults.length === 1 ? defaults[0] : null;
	const baselines = entries
		.filter((item) => item.symbolic === "")
		.map(({ ref }) => ({ ref, label: label(ref) }));
	let managedTarget: string | null = null;
	let gitbutlerError: string | null = null;
	if (butler.kind === "unavailable") {
		gitbutlerError = butler.message;
	} else if (butler.kind === "ready") {
		const exact = baselines.find((entry) => entry.ref === butler.target);
		const matches =
			exact === undefined
				? baselines.filter((entry) => entry.label === butler.target)
				: [exact];
		if (matches.length === 1) managedTarget = matches[0].ref;
		else
			gitbutlerError = `GitButler target "${butler.target}" ${matches.length === 0 ? "was not found" : "is ambiguous"}; configure an explicit branch ref.`;
	}
	const excluded = targetRefs(
		target,
		baselines,
		butler.kind === "ready" ? butler.target : null,
		configured,
	);

	const branches = entries
		.filter(
			(item) =>
				item.ref.startsWith("refs/heads/") &&
				item.symbolic === "" &&
				Date.now() - item.modifiedAt <= MAX_BRANCH_AGE_MS &&
				(butler.kind !== "ready" ||
					(!isButlerRef(item.ref) && !excluded.has(item.ref))),
		)
		.sort((a, b) => b.modifiedAt - a.modifiedAt)
		.map(({ ref, modifiedAt }) => {
			const name = label(ref);
			const managed =
				butler.kind === "ready" &&
				butler.stacks.some((stack) =>
					stack.branches.some((branch) => branch.name === name),
				);
			return {
				ref,
				label: name,
				modifiedAt,
				base:
					managed && butler.kind === "ready"
						? branchBase(butler.stacks, ref, managedTarget)
						: target,
				kind: managed ? ("gitbutler" as const) : ("git" as const),
			};
		});
	return {
		cwd,
		target,
		baselines,
		branches,
		gitbutlerError,
	};
}

export async function readRepository(
	cwd: string,
	signal: AbortSignal,
): Promise<GitRepository> {
	return repositoryFrom(cwd, await inspectButler(cwd, signal), signal);
}

const commitFormat = "%H%x00%s%x00%an%x00%aI";

function parseCommitRecord(entry: string): GitCommit {
	const [sha, subject, author, date] = entry.split("\0");
	assert(sha !== undefined && subject !== undefined);
	assert(author !== undefined && date !== undefined);
	return { sha, subject, author, date };
}

export async function readCommit(
	cwd: string,
	rev: string,
	signal: AbortSignal,
): Promise<GitCommit> {
	const entry = (
		await git(cwd, ["show", "-s", `--format=${commitFormat}`, rev], signal)
	).trimEnd();
	return parseCommitRecord(entry);
}

// GitButler keeps its synthesized refs (the workspace merge and the target mirror) in this
// namespace. Branch anchoring excludes the whole namespace instead of naming `gitbutler/workspace`:
// the workspace merge contains every applied stack commit, so it would otherwise match any commit
// and win the HEAD preference.
const butlerRefPrefix = "refs/heads/gitbutler/";
// The integration branch tip is the workspace merge commit. Unlike the target mirror, it is never a
// review target: in a workspace HEAD points here, but the branch commit is what gets reviewed.
const butlerWorkspaceRef = `${butlerRefPrefix}workspace`;

/** Whether a local ref is a GitButler-internal ref that must never anchor a review. */
function isButlerRef(ref: string): boolean {
	return ref.startsWith(butlerRefPrefix);
}

/** Whether `sha` is the tip of GitButler's workspace merge ref. */
async function isButlerWorkspaceCommit(
	repository: string,
	sha: string,
	signal: AbortSignal,
): Promise<boolean> {
	const tip = (
		await git(
			repository,
			["for-each-ref", "--format=%(objectname)", butlerWorkspaceRef],
			signal,
		)
	).trim();
	return tip === sha;
}

/**
 * Local refs of the repository's target branch, discovered instead of named.
 * @param target - remote default from the remote's `HEAD` symbolic ref, if known.
 * @param baselines - the repository's refs, used to recognize remote names.
 * @param butlerTarget - `but` target branch, if GitButler is ready.
 * @param configured - `gitbutler.project.targetref`, if GitButler recorded one.
 * @returns the local branch refs that carry the target history.
 */
function targetRefs(
	target: string | null,
	baselines: readonly { ref: string }[],
	butlerTarget: string | null,
	configured: string | null,
): Set<string> {
	const refs = new Set<string>();
	const remotes = new Set(
		baselines
			.map((item) => /^refs\/remotes\/([^/]+)\//.exec(item.ref)?.[1])
			.filter((remote) => remote !== undefined),
	);
	const add = (name: string) => {
		if (name !== "") refs.add(`refs/heads/${name}`);
	};
	if (target !== null) {
		const remoteTarget = /^refs\/remotes\/[^/]+\/(.+)$/.exec(target);
		const name = remoteTarget?.[1];
		if (name !== undefined) add(name);
	}
	for (const value of [butlerTarget, configured]) {
		if (value === null) continue;
		const name = value.replace(/^refs\/heads\//, "");
		const remote = /^([^/]+)\//.exec(name)?.[1];
		add(
			remote !== undefined && remotes.has(remote)
				? name.slice(remote.length + 1)
				: name,
		);
	}
	return refs;
}

async function targetConfig(
	cwd: string,
	signal: AbortSignal,
): Promise<string | null> {
	try {
		const { stdout } = await runGit(
			cwd,
			["config", "--get", "gitbutler.project.targetref"],
			signal,
		);
		const value = stdout.trim();
		return value === "" ? null : value;
	} catch (error) {
		signal.throwIfAborted();
		// edge case: the key only exists once GitButler recorded a target.
		if (error instanceof Error && "code" in error && error.code === 1)
			return null;
		throw error;
	}
}

async function currentBranch(
	cwd: string,
	signal: AbortSignal,
): Promise<string | null> {
	try {
		return (
			await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"], signal)
		).trim();
	} catch (error) {
		signal.throwIfAborted();
		// edge case: a detached HEAD has no branch to prefer.
		if (error instanceof Error && "code" in error && error.code === 1)
			return null;
		throw error;
	}
}

/**
 * Identify the branch a presented commit belongs to, for the pane's branch context.
 * @param repository - repository root.
 * @param sha - the presented commit.
 * @param repo - catalog view of the repository, supplying branch baselines.
 * @param butler - GitButler inspection result for the repository.
 * @param configured - `gitbutler.project.targetref`, when present.
 * @param signal - cancellation for every Git read.
 * @returns the branch ref and its baseline, or null when no admissible branch exists.
 */
async function anchorBranch(
	repository: string,
	sha: string,
	repo: GitRepository,
	butler: ButlerInspection,
	configured: string | null,
	signal: AbortSignal,
): Promise<{ ref: string; base: string } | null> {
	const excluded = targetRefs(
		repo.target,
		repo.baselines,
		butler.kind === "ready" ? butler.target : null,
		configured,
	);
	const baseOf = (ref: string): { ref: string; base: string } | null => {
		if (isButlerRef(ref) || excluded.has(ref)) return null;
		const branch = repo.branches.find((item) => item.ref === ref);
		return branch === undefined || branch.base === null
			? null
			: { ref: branch.ref, base: branch.base };
	};
	if (butler.kind === "ready") {
		for (const stack of butler.stacks)
			for (const branch of stack.branches)
				if (branch.commits.some((commit) => commit.commitId === sha)) {
					const anchored = baseOf(`refs/heads/${branch.name}`);
					if (anchored !== null) return anchored;
				}
	}
	// plain Git, or a commit that no applied stack owns
	const containing = (
		await git(
			repository,
			[
				"for-each-ref",
				"--sort=-committerdate",
				"--format=%(refname)",
				"--contains",
				sha,
				"refs/heads",
			],
			signal,
		)
	)
		.split("\n")
		.filter(Boolean);
	const candidates = containing.filter(
		(ref) => !isButlerRef(ref) && !excluded.has(ref),
	);
	const current = await currentBranch(repository, signal);
	if (current !== null) {
		const currentRef = `refs/heads/${current}`;
		// A commit made on the target branch has no work-branch context; do not guess another
		// branch that merely also contains it, because "All commits" there is merged history.
		if (excluded.has(currentRef) && containing.includes(currentRef))
			return null;
		if (candidates.includes(currentRef)) return baseOf(currentRef);
	}
	const preferred = candidates[0];
	if (preferred === undefined) return null;
	return baseOf(preferred);
}

/**
 * Turn one commit request into the scope the review pane renders.
 * @param cwd - repository root, or a directory inside it.
 * @param target - requested repository and commit.
 * @param signal - cancellation for every Git read.
 * @returns a branch-anchored commit review, or a bare commit review when no branch qualifies.
 */
export async function resolveCommitReview(
	cwd: string,
	target: ReviewTarget,
	signal: AbortSignal,
): Promise<PresentedReviewScope> {
	const repository = (
		await git(cwd, ["rev-parse", "--show-toplevel"], signal)
	).trim();
	const sha = await resolveCommit(repository, target.commit, signal);
	if (await isButlerWorkspaceCommit(repository, sha, signal))
		throw new Error(
			`${sha.slice(0, 7)} is the GitButler workspace merge commit, not a virtual-branch commit. Pass the commit SHA from \`but --json status\` (stacks[].branches[].commits[].commitId) instead of HEAD.`,
		);
	const [commit, butler, configured] = await Promise.all([
		readCommit(repository, sha, signal),
		inspectButler(repository, signal),
		targetConfig(repository, signal),
	]);
	const repo = await repositoryFrom(repository, butler, signal);
	const anchor = await anchorBranch(
		repository,
		sha,
		repo,
		butler,
		configured,
		signal,
	);
	if (anchor === null) return { kind: "commit", repository, commit };
	return {
		kind: "branch",
		repository,
		ref: anchor.ref,
		base: { kind: "manual", ref: anchor.base },
		revision: { kind: "commit", commit },
	};
}

function revisionArgs(snapshot: GitSnapshot): string[] {
	return snapshot.before === null
		? ["diff-tree", "--root", "--no-commit-id", "-r", snapshot.after]
		: ["diff", snapshot.before, snapshot.after];
}

async function fileMetadata(
	cwd: string,
	args: string[],
	signal: AbortSignal,
): Promise<GitFileDiff[]> {
	const [names, stats] = await Promise.all([
		git(cwd, [...args, ...diffOptions, "--name-status", "-z", "--"], signal),
		git(cwd, [...args, ...diffOptions, "--numstat", "-z", "--"], signal),
	]);
	const counts = new Map(
		stats
			.split("\0")
			.filter(Boolean)
			.map((record) => {
				const first = record.indexOf("\t");
				const second = record.indexOf("\t", first + 1);
				assert(first > 0 && second > first, "Invalid Git numstat record");
				const added = record.slice(0, first);
				const deleted = record.slice(first + 1, second);
				return [
					record.slice(second + 1),
					{
						addedLines: added === "-" ? 0 : Number(added),
						deletedLines: deleted === "-" ? 0 : Number(deleted),
					},
				];
			}),
	);
	const records = names.split("\0");
	assert.equal(records.pop(), "", "Git filenames must be NUL-terminated");
	const diffs: GitFileDiff[] = [];
	for (let i = 0; i < records.length; i += 2) {
		const status = records[i];
		const path = records[i + 1];
		assert.notEqual(
			status,
			"U",
			"Unresolved index conflicts cannot be displayed as a two-sided diff",
		);
		assert(
			["A", "D", "M", "T"].includes(status),
			`Unsupported Git change: ${status}`,
		);
		const count = counts.get(path);
		// edge case: name-status can report stat-only modifications; numstat confirms actual differences without refreshing the index.
		if (count === undefined && status === "M") continue;
		assert(count, "Git change is missing its numstat record");
		diffs.push({
			path,
			status:
				status === "A" ? "added" : status === "D" ? "deleted" : "modified",
			...count,
		});
	}
	return diffs;
}

function summary(diffs: GitFileDiff[]) {
	return {
		files: diffs.length,
		added: diffs.reduce((sum, file) => sum + file.addedLines, 0),
		deleted: diffs.reduce((sum, file) => sum + file.deletedLines, 0),
	};
}

export async function compare(
	cwd: string,
	commit: string,
	signal: AbortSignal,
): Promise<GitDiffView> {
	const repository = (
		await git(cwd, ["rev-parse", "--show-toplevel"], signal)
	).trim();
	const after = await resolveCommit(repository, commit, signal);
	const parents = (
		await git(
			repository,
			["rev-list", "--parents", "-n", "1", after, "--"],
			signal,
		)
	)
		.trim()
		.split(" ");
	// edge case: root commits have no parent; merge commits compare to their first parent.
	const before = parents.length === 1 ? null : parents[1];
	const target = before === null ? "Initial commit" : before;
	const snapshot: GitSnapshot = { kind: "revision", repository, before, after };
	const diffs = await fileMetadata(repository, revisionArgs(snapshot), signal);
	return { target, snapshot, diffs, summary: summary(diffs) };
}

async function blob(
	repository: string,
	object: string,
	signal: AbortSignal,
): Promise<Buffer> {
	const { stdout } = await execute(
		"git",
		gitArgs(["cat-file", "blob", object]),
		{
			cwd: repository,
			signal,
			encoding: "buffer",
			maxBuffer: 10 * 1024 * 1024,
		},
	);
	return stdout;
}

async function revisionFile(
	repository: string,
	revision: string | null,
	path: string,
	signal: AbortSignal,
): Promise<Buffer | null> {
	if (revision === null) return null;
	const entry = await git(
		repository,
		["--literal-pathspecs", "ls-tree", "-z", revision, "--", path],
		signal,
	);
	if (entry === "") return null;
	const separator = entry.indexOf("\t");
	const [, type, object] = entry.slice(0, separator).split(" ");
	assert.equal(
		entry.slice(separator + 1, -1),
		path,
		"Expected an exact file path",
	);
	assert.equal(type, "blob", "Only file blobs can be displayed");
	return blob(repository, object, signal);
}

export async function readFileContents(
	snapshot: GitSnapshot,
	path: string,
	signal: AbortSignal,
): Promise<GitFileContents> {
	snapshotSchema.parse(snapshot);
	// The snapshot names its own repository root; the diff membership check below is the real guard.
	const diffs = await fileMetadata(
		snapshot.repository,
		revisionArgs(snapshot),
		signal,
	);
	assert(
		diffs.some((file) => file.path === path),
		"File must belong to this comparison",
	);
	const [before, after] = await Promise.all([
		revisionFile(snapshot.repository, snapshot.before, path, signal),
		revisionFile(snapshot.repository, snapshot.after, path, signal),
	]);
	if (
		[before, after]
			.filter((content) => content !== null)
			.some((content) => content.includes(0))
	)
		return {
			kind: "unavailable",
			message: "Files containing NUL bytes cannot be displayed or annotated.",
		};
	try {
		const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
		return {
			kind: "text",
			before: before === null ? null : decoder.decode(before),
			after: after === null ? null : decoder.decode(after),
		};
	} catch {
		return {
			kind: "unavailable",
			message: "Only UTF-8 text files can be displayed.",
		};
	}
}
