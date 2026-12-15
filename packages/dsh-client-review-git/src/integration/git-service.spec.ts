import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, test, vi } from "vitest";
import {
	compare,
	readFileContents,
	readRepository,
	repositoryFor,
	resolveCommitReview,
} from "../git-service.ts";

const config = vi.hoisted(() => {
	const stacks: {
		branches: {
			name: string;
			commits: {
				commitId: string;
				message: string;
				authorName: string;
				createdAt: string;
			}[];
		}[];
	}[] = [];
	const failure: { message: string | null } = { message: null };
	return { branch: "main", stacks, failure };
});
vi.mock("node:child_process", async (original) => {
	const child = await original<typeof import("node:child_process")>();
	const { promisify } = await import("node:util");
	const run = promisify(child.execFile);
	return {
		...child,
		execFile: Object.assign(child.execFile.bind(null), {
			[promisify.custom]: (
				file: string,
				args: string[],
				options: {
					cwd: string;
					signal: AbortSignal;
				},
			) =>
				file === "but"
					? config.failure.message !== null
						? Promise.reject(new Error(config.failure.message))
						: Promise.resolve({
								stdout: JSON.stringify(
									args.includes("status")
										? { stacks: config.stacks }
										: { branch: config.branch },
								),
								stderr: "",
							})
					: run(file, args, options),
		}),
	};
});
const temporary: string[] = [];
const templates: string[] = [];
afterEach(() => {
	for (const cwd of temporary.splice(0))
		rmSync(cwd, { recursive: true, force: true });
	config.branch = "main";
	config.stacks.length = 0;
	config.failure.message = null;
	vi.restoreAllMocks();
});
afterAll(() => {
	for (const dir of templates.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

/** Git identity through the environment so fixtures do not write to the repo config. */
function gitEnv(): NodeJS.ProcessEnv {
	return {
		...process.env,
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_AUTHOR_NAME: "Diff Test",
		GIT_AUTHOR_EMAIL: "diff@example.test",
		GIT_COMMITTER_NAME: "Diff Test",
		GIT_COMMITTER_EMAIL: "diff@example.test",
	};
}

function gitIn(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
		env: gitEnv(),
	}).trim();
}

/**
 * Each test starts from the same committed repository, so the fixture copies a
 * per-file template instead of paying for `git init`, `git add`, and `git commit`
 * on every call (measured 96 ms → 7 ms per fixture).
 */
function template(): string {
	const existing = templates[0];
	if (existing !== undefined) return existing;
	const dir = mkdtempSync(join(tmpdir(), "dsh-git-diff-template-"));
	templates.push(dir);
	const git = (...args: string[]): string => gitIn(dir, ...args);
	git("init", "--initial-branch=main");
	mkdirSync(join(dir, ".git", "gitbutler"));
	writeFileSync(join(dir, "initial.txt"), "initial\n");
	git("add", ".");
	git("commit", "-m", "Initial");
	return dir;
}

function fixture(): {
	cwd: string;
	git: (...args: string[]) => string;
	signal: AbortSignal;
} {
	const parent = mkdtempSync(join(tmpdir(), "dsh-git-diff-test-"));
	temporary.push(parent);
	const cwd = join(parent, "repo");
	cpSync(template(), cwd, { recursive: true });
	return {
		cwd,
		git: (...args: string[]): string => gitIn(cwd, ...args),
		signal: new AbortController().signal,
	};
}
test("lists only local refs and retains GitButler's remote target", async () => {
	const { cwd, git, signal } = fixture();
	git("branch", "feature");
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	config.branch = "origin/main";
	const repository = await readRepository(cwd, signal);
	const modifiedAt = Number(git("show", "-s", "--format=%ct", "HEAD")) * 1000;
	assert.deepEqual(
		{ target: repository.target, branches: repository.branches },
		{
			target: "refs/remotes/origin/main",
			branches: [
				{
					ref: "refs/heads/feature",
					label: "feature",
					modifiedAt,
					base: "refs/remotes/origin/main",
					kind: "git",
				},
			],
		},
	);
});

test.each(["empty workspace", "managed branches", "GitButler unavailable"])(
	"filters only GitButler review scopes: %s",
	async (mode) => {
		const { cwd, git, signal } = fixture();
		for (const name of [
			"feature",
			"gitbutler/workspace",
			"gitbutler/target",
			"gitbutler/user-branch",
			"main-feature",
		])
			git("branch", name);
		git("update-ref", "refs/remotes/origin/main", "HEAD");
		git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
		config.branch = "origin/main";
		if (mode === "managed branches")
			config.stacks.push({ branches: [{ name: "feature", commits: [] }] });
		if (mode === "GitButler unavailable")
			config.failure.message = "not a GitButler project";
		const repository = await readRepository(cwd, signal);
		assert.deepEqual(
			repository.branches.map((branch) => branch.label),
			mode === "GitButler unavailable"
				? [
						"feature",
						"gitbutler/target",
						"gitbutler/user-branch",
						"gitbutler/workspace",
						"main",
						"main-feature",
					]
				: ["feature", "main-feature"],
		);
		assert.equal(repository.target, "refs/remotes/origin/main");
		assert.deepEqual(
			repository.baselines.map((baseline) => baseline.ref),
			[
				"refs/heads/feature",
				"refs/heads/gitbutler/target",
				"refs/heads/gitbutler/user-branch",
				"refs/heads/gitbutler/workspace",
				"refs/heads/main",
				"refs/heads/main-feature",
				"refs/remotes/origin/main",
			],
		);
	},
);

test("hides the configured target branch instead of a hardcoded main", async () => {
	const { cwd, git, signal } = fixture();
	// The fixture's default branch is `main`; only the extra branches are created.
	for (const name of ["develop", "feature"]) git("branch", name);
	git("update-ref", "refs/remotes/origin/develop", "HEAD");
	git(
		"symbolic-ref",
		"refs/remotes/origin/HEAD",
		"refs/remotes/origin/develop",
	);
	config.branch = "origin/develop";
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.target, "refs/remotes/origin/develop");
	assert.deepEqual(
		repository.branches.map((branch) => branch.label),
		["feature", "main"],
	);
});

test("orders plain and managed branches by tip committer time with alphabetical ties", async () => {
	vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-03-07T00:00:00Z"));
	const { cwd, git, signal } = fixture();
	for (const [branch, date] of [
		["main", "2026-01-01T00:00:00Z"],
		["z-new", "2026-03-05T00:00:00Z"],
		["z-tie", "2026-03-02T00:00:00Z"],
		["a-tie", "2026-03-02T00:00:00Z"],
	]) {
		const commit = execFileSync(
			"git",
			["commit-tree", "HEAD^{tree}", "-m", branch],
			{
				cwd,
				encoding: "utf8",
				env: {
					...gitEnv(),
					GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
					GIT_COMMITTER_DATE: date,
				},
			},
		).trim();
		git("update-ref", `refs/heads/${branch}`, commit);
	}
	config.stacks.push({ branches: [{ name: "z-new", commits: [] }] });
	const repository = await readRepository(cwd, signal);
	assert.deepEqual(
		repository.branches.map(({ label, modifiedAt, kind }) => ({
			label,
			modifiedAt: new Date(modifiedAt).toISOString(),
			kind,
		})),
		[
			{
				label: "z-new",
				modifiedAt: "2026-03-05T00:00:00.000Z",
				kind: "gitbutler",
			},
			{ label: "a-tie", modifiedAt: "2026-03-02T00:00:00.000Z", kind: "git" },
			{ label: "z-tie", modifiedAt: "2026-03-02T00:00:00.000Z", kind: "git" },
		],
	);
});

test("excludes branches older than 7 days from repository branches", async () => {
	vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-03-10T12:00:00Z"));
	const { cwd, git, signal } = fixture();
	for (const [branch, date] of [
		["fresh", "2026-03-08T12:00:00Z"],
		["boundary", "2026-03-03T12:00:00Z"],
		["stale", "2026-03-03T11:59:59Z"],
	]) {
		const commit = execFileSync(
			"git",
			["commit-tree", "HEAD^{tree}", "-m", branch],
			{
				cwd,
				encoding: "utf8",
				env: {
					...gitEnv(),
					GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
					GIT_COMMITTER_DATE: date,
				},
			},
		).trim();
		git("update-ref", `refs/heads/${branch}`, commit);
	}
	const repository = await readRepository(cwd, signal);
	const branchNames = repository.branches.map((b) => b.label);
	assert(branchNames.includes("fresh"));
	assert(branchNames.includes("boundary"));
	assert(!branchNames.includes("stale"));
});

test("plain Git uses the remote default without a working GitButler installation", async () => {
	const { cwd, git, signal } = fixture();
	config.failure.message = "but is not installed";
	git("branch", "-m", "trunk");
	git("update-ref", "refs/remotes/upstream/trunk", "HEAD");
	git(
		"symbolic-ref",
		"refs/remotes/upstream/HEAD",
		"refs/remotes/upstream/trunk",
	);
	git("switch", "-c", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Feature");
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.target, "refs/remotes/upstream/trunk");
	assert.equal(repository.gitbutlerError, null);
	const feature = repository.branches.find(
		(branch) => branch.label === "feature",
	);
	assert(feature && feature.base !== null);
	assert.equal(feature.kind, "git");
	assert.deepEqual((await compare(cwd, feature.ref, signal)).diffs, [
		{ path: "feature.txt", status: "added", addedLines: 1, deletedLines: 0 },
	]);
});

test("plain Git suppresses GitButler setup required errors", async () => {
	const { cwd, signal } = fixture();
	config.failure.message =
		"Error: Setup required: No GitButler project found at . - run `but setup` to configure the project";
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.gitbutlerError, null);
});

test("plain Git skips invoking GitButler when .git/gitbutler is absent", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "dsh-git-diff-test-"));
	temporary.push(cwd);
	execFileSync("git", ["init", "--initial-branch=main"], { cwd });
	config.failure.message = "should not be called";
	const repository = await readRepository(cwd, new AbortController().signal);
	assert.equal(repository.gitbutlerError, null);
});

test("unexpected GitButler errors are retained", async () => {
	const { cwd, signal } = fixture();
	config.failure.message = "gitbutler daemon crashed unexpectedly";
	const repository = await readRepository(cwd, signal);
	assert.match(String(repository.gitbutlerError), /daemon crashed/);
});

test("missing or ambiguous remote defaults require an explicit baseline", async () => {
	const { cwd, git, signal } = fixture();
	assert.equal((await readRepository(cwd, signal)).target, null);
	for (const remote of ["one", "two"]) {
		git("update-ref", `refs/remotes/${remote}/trunk`, "HEAD");
		git(
			"symbolic-ref",
			`refs/remotes/${remote}/HEAD`,
			`refs/remotes/${remote}/trunk`,
		);
	}
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.target, null);
	assert(repository.branches.every((branch) => branch.base === null));
	assert.deepEqual(
		repository.baselines.map((branch) => branch.label),
		["main", "one/trunk", "two/trunk"],
	);
});

test("managed GitButler branches use their stack base even when the Git default differs", async () => {
	const { cwd, git, signal } = fixture();
	git("update-ref", "refs/remotes/origin/default", "HEAD");
	git(
		"symbolic-ref",
		"refs/remotes/origin/HEAD",
		"refs/remotes/origin/default",
	);
	git("branch", "production");
	git("branch", "lower");
	git("branch", "upper");
	config.branch = "production";
	config.stacks.push({
		branches: [
			{ name: "upper", commits: [] },
			{ name: "lower", commits: [] },
		],
	});
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.target, "refs/remotes/origin/default");
	assert.deepEqual(
		repository.branches.map(({ label, base, kind }) => ({ label, base, kind })),
		[
			{ label: "lower", base: "refs/heads/production", kind: "gitbutler" },
			{ label: "main", base: "refs/remotes/origin/default", kind: "git" },
			{ label: "upper", base: "refs/heads/lower", kind: "gitbutler" },
		],
	);
});

test("a tag cannot replace the canonical lower stack branch", async () => {
	const { cwd, git, signal } = fixture();
	const root = git("rev-parse", "HEAD");
	git("switch", "-c", "lower");
	writeFileSync(join(cwd, "lower.txt"), "lower\n");
	git("add", ".");
	git("commit", "-m", "Lower");
	git("switch", "-c", "upper");
	writeFileSync(join(cwd, "upper.txt"), "upper\n");
	git("add", ".");
	git("commit", "-m", "Upper");
	git("tag", "lower", root);
	config.branch = "refs/heads/main";
	config.stacks.push({
		branches: [
			{ name: "upper", commits: [] },
			{ name: "lower", commits: [] },
		],
	});
	const repository = await readRepository(cwd, signal);
	const branch = repository.branches.find(
		(branch) => branch.ref === "refs/heads/upper",
	);
	assert(branch);
	assert.equal(branch.base, "refs/heads/lower");
	assert(branch.base);
	const diff = await compare(cwd, branch.ref, signal);
	assert.deepEqual(
		diff.diffs.map((file) => file.path),
		["upper.txt"],
	);
});

test("a local origin/main branch cannot replace the recorded remote default", async () => {
	const { cwd, git, signal } = fixture();
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	git("switch", "-c", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Feature");
	git("branch", "origin/main");
	const repository = await readRepository(cwd, signal);
	assert.equal(repository.target, "refs/remotes/origin/main");
	const branch = repository.branches.find(
		(branch) => branch.ref === "refs/heads/feature",
	);
	assert(branch);
	assert(branch.base);
	const diff = await compare(cwd, branch.ref, signal);
	assert.deepEqual(
		diff.diffs.map((file) => file.path),
		["feature.txt"],
	);
});

test("configured GitButler targets require a unique ref identity while stack bases remain usable", async () => {
	const { cwd, git, signal } = fixture();
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	git("branch", "origin/main");
	git("branch", "lower");
	git("branch", "upper");
	config.stacks.push({
		branches: [
			{ name: "upper", commits: [] },
			{ name: "lower", commits: [] },
		],
	});
	config.branch = "origin/main";
	const repository = await readRepository(cwd, signal);
	assert.match(String(repository.gitbutlerError), /target.*ambiguous/);
	assert.equal(repository.target, "refs/remotes/origin/main");
	const lower = repository.branches.find((branch) => branch.label === "lower");
	assert(lower);
	assert.equal(lower.base, null);
	const upper = repository.branches.find((branch) => branch.label === "upper");
	assert(upper);
	assert.equal(upper.base, "refs/heads/lower");
	for (const ref of [
		"refs/heads/origin/main",
		"refs/remotes/origin/main",
		"main",
	]) {
		config.branch = ref;
		const resolved = await readRepository(cwd, signal);
		const expected = ref === "main" ? "refs/heads/main" : ref;
		assert.equal(resolved.gitbutlerError, null);
		const lower = resolved.branches.find((branch) => branch.label === "lower");
		assert(lower);
		assert.equal(lower.base, expected);
	}
	config.branch = "missing";
	const missing = await readRepository(cwd, signal);
	assert.match(String(missing.gitbutlerError), /target.*was not found/);
	const missingBase = missing.branches.find(
		(branch) => branch.label === "lower",
	);
	assert(missingBase);
	assert.equal(missingBase.base, null);
});

test("commit diff includes only that commit and a root commit works", async () => {
	const { cwd, git, signal } = fixture();
	const root = git("rev-parse", "HEAD");
	git("switch", "-c", "feature");
	writeFileSync(join(cwd, "one.txt"), "one\n");
	git("add", ".");
	git("commit", "-m", "One");
	writeFileSync(join(cwd, "two.txt"), "two\n");
	git("add", ".");
	git("commit", "-m", "Two");
	const tip = git("rev-parse", "HEAD");
	git("switch", "main");
	writeFileSync(join(cwd, "base-only.txt"), "base\n");
	git("add", ".");
	git("commit", "-m", "Base advanced");
	const commit = await compare(cwd, tip, signal);
	const initial = await compare(cwd, root, signal);
	assert.deepEqual(
		[commit, initial].map((view) => ({
			paths: view.diffs.map((file) => file.path),
			summary: view.summary,
		})),
		[
			{ paths: ["two.txt"], summary: { files: 1, added: 1, deleted: 0 } },
			{ paths: ["initial.txt"], summary: { files: 1, added: 1, deleted: 0 } },
		],
	);
	assert.equal(git("branch", "--show-current"), "main");
});
test("merge commit compares to its first parent", async () => {
	const { cwd, git, signal } = fixture();
	git("switch", "-c", "side");
	writeFileSync(join(cwd, "side.txt"), "side\n");
	git("add", ".");
	git("commit", "-m", "Side");
	git("switch", "-c", "feature", "main");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Feature");
	git("merge", "--no-ff", "side", "-m", "Merge");
	const merge = git("rev-parse", "HEAD");
	const view = await compare(cwd, merge, signal);
	assert.deepEqual(
		view.diffs.map((file) => file.path),
		["side.txt"],
	);
});
test("repository comparisons ignore relative and prefix configuration from nested cwd", async () => {
	const { cwd, git, signal } = fixture();
	const initial = git("rev-parse", "HEAD");
	git("switch", "-c", "feature");
	mkdirSync(join(cwd, "nested"));
	writeFileSync(join(cwd, "initial.txt"), "changed\n");
	writeFileSync(join(cwd, "nested", "inside.txt"), "inside\n");
	git("add", ".");
	git("commit", "-m", "Inside and outside");
	const tip = git("rev-parse", "HEAD");
	const read = () =>
		Promise.all([
			compare(join(cwd, "nested"), tip, signal),
			compare(join(cwd, "nested"), "feature", signal),
			compare(join(cwd, "nested"), initial, signal),
		]);
	const expected = await read();
	assert.deepEqual(
		expected.map((view) => view.diffs.map((file) => file.path)),
		[
			["initial.txt", "nested/inside.txt"],
			["initial.txt", "nested/inside.txt"],
			["initial.txt"],
		],
	);
	git("config", "diff.relative", "true");
	git("config", "diff.noprefix", "true");
	assert.deepEqual(await read(), expected);
	git("config", "diff.noprefix", "false");
	git("config", "diff.srcPrefix", "old/");
	git("config", "diff.dstPrefix", "new/");
	assert.deepEqual(await read(), expected);
});
test("Git newline-only commits preserve which side has no final newline", async () => {
	const { cwd, git, signal } = fixture();
	git("switch", "-c", "feature");
	writeFileSync(join(cwd, "initial.txt"), "initial");
	git("add", ".");
	git("commit", "-m", "Remove newline");
	const removed = await compare(cwd, git("rev-parse", "HEAD"), signal);
	writeFileSync(join(cwd, "initial.txt"), "initial\n");
	git("add", ".");
	git("commit", "-m", "Restore newline");
	const added = await compare(cwd, git("rev-parse", "HEAD"), signal);
	assert.deepEqual(
		await Promise.all(
			[removed, added].map(async (view) => {
				const contents = await readFileContents(
					view.snapshot,
					"initial.txt",
					signal,
				);
				assert(contents.kind === "text");
				return {
					summary: view.summary,
					before: contents.before !== null && !contents.before.endsWith("\n"),
					after: contents.after !== null && !contents.after.endsWith("\n"),
				};
			}),
		),
		[
			{
				summary: { files: 1, added: 1, deleted: 1 },
				before: false,
				after: true,
			},
			{
				summary: { files: 1, added: 1, deleted: 1 },
				before: true,
				after: false,
			},
		],
	);
});
test("full source uses pinned merge-base and tip revisions, even after the branch and working tree move", async () => {
	const { cwd, git, signal } = fixture();
	const original = Array.from(
		{ length: 30 },
		(_, index) => `line ${index + 1}\n`,
	).join("");
	writeFileSync(join(cwd, "initial.txt"), original);
	git("add", ".");
	git("commit", "-m", "Full source baseline");
	const base = git("rev-parse", "HEAD");
	git("switch", "-c", "feature");
	const changed = original.replace("line 15", "changed 15");
	writeFileSync(join(cwd, "initial.txt"), changed);
	git("add", ".");
	git("commit", "-m", "Middle change");
	const tip = git("rev-parse", "HEAD");
	const view = await compare(cwd, tip, signal);
	assert.deepEqual(view.snapshot, {
		kind: "revision",
		repository: git("rev-parse", "--show-toplevel"),
		before: base,
		after: tip,
	});
	writeFileSync(join(cwd, "initial.txt"), "new branch tip\n");
	git("add", ".");
	git("commit", "-m", "Branch moved");
	writeFileSync(join(cwd, "initial.txt"), "uncommitted\n");
	assert.deepEqual(
		await readFileContents(view.snapshot, "initial.txt", signal),
		{ kind: "text", before: original, after: changed },
	);
	await assert.rejects(
		readFileContents(view.snapshot, "untracked.txt", signal),
		/belong to this comparison/,
	);
	await assert.rejects(
		readFileContents(
			{ ...view.snapshot, after: "--output=oops" },
			"initial.txt",
			signal,
		),
	);
});
test("full source distinguishes absent, empty, binary, invalid UTF-8, and root files", async () => {
	const { cwd, git, signal } = fixture();
	const root = git("rev-parse", "HEAD");
	const initial = await compare(cwd, root, signal);
	assert.equal(initial.snapshot.before, null);
	assert.deepEqual(
		await readFileContents(initial.snapshot, "initial.txt", signal),
		{ kind: "text", before: null, after: "initial\n" },
	);
	git("switch", "-c", "feature");
	git("rm", "initial.txt");
	writeFileSync(join(cwd, "empty.txt"), "");
	writeFileSync(join(cwd, "binary.dat"), Buffer.from([1, 0, 2]));
	writeFileSync(join(cwd, "invalid.txt"), Buffer.from([0xff]));
	writeFileSync(join(cwd, "bom.txt"), "\ufefftext\n");
	git("add", ".");
	git("commit", "-m", "File kinds");
	const view = await compare(cwd, git("rev-parse", "HEAD"), signal);
	assert.deepEqual(
		await readFileContents(view.snapshot, "initial.txt", signal),
		{ kind: "text", before: "initial\n", after: null },
	);
	assert.deepEqual(await readFileContents(view.snapshot, "empty.txt", signal), {
		kind: "text",
		before: null,
		after: "",
	});
	assert.deepEqual(await readFileContents(view.snapshot, "bom.txt", signal), {
		kind: "text",
		before: null,
		after: "\ufefftext\n",
	});
	assert.deepEqual(
		await readFileContents(view.snapshot, "binary.dat", signal),
		{
			kind: "unavailable",
			message: "Files containing NUL bytes cannot be displayed or annotated.",
		},
	);
	assert.deepEqual(
		await readFileContents(view.snapshot, "invalid.txt", signal),
		{ kind: "unavailable", message: "Only UTF-8 text files can be displayed." },
	);
});

function remoteHead(git: (...args: string[]) => string): void {
	git("update-ref", "refs/remotes/origin/main", "HEAD");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
}

function workspaceCommit(
	git: (...args: string[]) => string,
	...parents: string[]
): string {
	return git(
		"commit-tree",
		`${parents[0]}^{tree}`,
		...parents.flatMap((parent) => ["-p", parent]),
		"-m",
		"GitButler Workspace Commit",
	);
}

test("anchors a presented commit to its branch against the remote default branch", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const sha = git("rev-parse", "HEAD");
	const date = git("show", "-s", "--format=%aI", sha);
	git("checkout", "-q", "main");
	remoteHead(git);
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.deepEqual(scope, {
		kind: "branch",
		repository: realpathSync(cwd),
		ref: "refs/heads/feature",
		base: { kind: "manual", ref: "refs/remotes/origin/main" },
		revision: {
			kind: "commit",
			commit: { sha, subject: "Add feature", author: "Diff Test", date },
		},
	});
});

test("anchors a stack-owned commit to the stack branch that owns it", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const sha = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	remoteHead(git);
	config.branch = "origin/main";
	config.stacks.push({
		branches: [
			{
				name: "feature",
				commits: [
					{
						commitId: sha,
						message: "Add feature",
						authorName: "Diff Test",
						createdAt: git("show", "-s", "--format=%aI", sha),
					},
				],
			},
		],
	});
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.equal(scope.kind, "branch");
	if (scope.kind !== "branch") return;
	assert.equal(scope.ref, "refs/heads/feature");
	assert.deepEqual(scope.base, {
		kind: "manual",
		ref: "refs/remotes/origin/main",
	});
});

test("presents a commit on the target branch without a branch anchor", async () => {
	const { cwd, git, signal } = fixture();
	const sha = git("rev-parse", "HEAD");
	const date = git("show", "-s", "--format=%aI", sha);
	remoteHead(git);
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.deepEqual(scope, {
		kind: "commit",
		repository: realpathSync(cwd),
		commit: { sha, subject: "Initial", author: "Diff Test", date },
	});
});

test.each(["develop", "release/2.0"])(
	"does not anchor a commit on the configured target branch %s",
	async (name) => {
		const { cwd, git, signal } = fixture();
		git("checkout", "-q", "-b", name);
		git("update-ref", `refs/remotes/origin/${name}`, "HEAD");
		git(
			"symbolic-ref",
			"refs/remotes/origin/HEAD",
			`refs/remotes/origin/${name}`,
		);
		config.branch = `origin/${name}`;
		const scope = await resolveCommitReview(
			cwd,
			{ repository: ".", commit: git("rev-parse", "HEAD") },
			signal,
		);
		assert.equal(scope.kind, "commit");
	},
);

test("never anchors a commit to a GitButler-internal ref", async () => {
	const { cwd, git, signal } = fixture();
	git("branch", "feature");
	git("branch", "gitbutler/internal-test");
	git("checkout", "-q", "gitbutler/internal-test");
	remoteHead(git);
	const sha = git("rev-parse", "HEAD");
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.equal(scope.kind, "branch");
	if (scope.kind !== "branch") return;
	assert.equal(scope.ref, "refs/heads/feature");
});

test("rejects the GitButler workspace merge commit", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const feature = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	const workspace = workspaceCommit(git, "main", feature);
	git("update-ref", "refs/heads/gitbutler/workspace", workspace);
	await assert.rejects(
		resolveCommitReview(cwd, { repository: ".", commit: workspace }, signal),
		new RegExp(
			`${workspace.slice(0, 7)} is the GitButler workspace merge commit.*but --json status`,
		),
	);
});

test("still reviews a branch commit while the GitButler workspace ref exists", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const sha = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	remoteHead(git);
	const workspace = workspaceCommit(git, "main", sha);
	git("update-ref", "refs/heads/gitbutler/workspace", workspace);
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.equal(scope.kind, "branch");
	if (scope.kind !== "branch") return;
	assert.equal(scope.ref, "refs/heads/feature");
});

test("still reviews a commit pointed to by the GitButler target mirror", async () => {
	const { cwd, git, signal } = fixture();
	const sha = git("rev-parse", "HEAD");
	git("update-ref", "refs/heads/gitbutler/target", sha);
	remoteHead(git);
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.equal(scope.kind, "commit");
});

test("presents a commit without an anchor when no branch has a baseline", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const sha = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.deepEqual(scope, {
		kind: "commit",
		repository: realpathSync(cwd),
		commit: {
			sha,
			subject: "Add feature",
			author: "Diff Test",
			date: git("show", "-s", "--format=%aI", sha),
		},
	});
});

test("rejects an unknown commit", async () => {
	const { cwd, signal } = fixture();
	await assert.rejects(
		resolveCommitReview(cwd, { repository: ".", commit: "missing" }, signal),
	);
});

test("still reviews a presented commit after its branch is deleted", async () => {
	const { cwd, git, signal } = fixture();
	git("checkout", "-q", "-b", "feature");
	writeFileSync(join(cwd, "feature.txt"), "feature\n");
	git("add", ".");
	git("commit", "-m", "Add feature");
	const sha = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	remoteHead(git);
	const scope = await resolveCommitReview(
		cwd,
		{ repository: ".", commit: sha },
		signal,
	);
	assert.equal(scope.kind, "branch");
	git("branch", "-D", "feature");
	const view = await compare(cwd, sha, signal);
	assert.deepEqual(
		view.diffs.map((file) => file.path),
		["feature.txt"],
	);
});

test("repositoryFor resolves relative, file, nested and absolute arguments to the repository root", async () => {
	const { cwd, git, signal } = fixture();
	git("switch", "-c", "feature");
	mkdirSync(join(cwd, "nested", "deeper"), { recursive: true });
	writeFileSync(join(cwd, "nested", "deeper", "file.txt"), "content\n");
	const root = realpathSync(cwd);
	assert.equal(await repositoryFor(cwd, ".", signal), root);
	assert.equal(await repositoryFor(cwd, "nested", signal), root);
	assert.equal(
		await repositoryFor(cwd, "nested/deeper/file.txt", signal),
		root,
	);
	assert.equal(await repositoryFor(cwd, root, signal), root);
	assert.equal(
		await repositoryFor(join(cwd, "nested"), "deeper/file.txt", signal),
		root,
	);
});

test("repositoryFor rejects a path outside a repository and a missing path", async () => {
	const { cwd, signal } = fixture();
	const outside = mkdtempSync(join(tmpdir(), "dsh-git-diff-outside-"));
	temporary.push(outside);
	await assert.rejects(
		repositoryFor(cwd, outside, signal),
		/No Git repository at/,
	);
	await assert.rejects(repositoryFor(cwd, "missing", signal), /ENOENT/);
});
