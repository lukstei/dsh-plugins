import assert from "node:assert/strict";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { test, vi } from "vitest";
import { createGitReviewTool } from "./review-tool.ts";

function agentFixture() {
	return { session: { id: "session-1" } };
}

const commit = {
	sha: "a".repeat(40),
	subject: "Add the feature",
	author: "Diff Test",
	date: "2026-12-01T10:00:00+00:00",
};

const anchored: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo",
	ref: "refs/heads/feature",
	base: { kind: "manual", ref: "refs/heads/main" },
	revision: { kind: "commit", commit },
};

const bare: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo",
	commit,
};

const resolves = (scope: PresentedReviewScope = anchored) =>
	vi.fn(async () => scope);

// smell: the tool reads only `agent` and `signal`; the rest of the execution identity is irrelevant here.
function execution(agent: unknown | undefined): ToolRunContext {
	return { agent, signal: new AbortController().signal } as never;
}

test("only offers a repository and a commit", () => {
	const tool = createGitReviewTool({ resolveTarget: resolves() });
	assert.equal(tool.name, "git_review_present");
	// smell: `parameters` is the projected JSON Schema, not the authoring DSL map.
	const schema = tool.parameters as {
		readonly properties: Record<string, unknown>;
		readonly required: readonly string[];
	};
	assert.deepEqual(Object.keys(schema.properties).sort(), [
		"commit",
		"repository",
	]);
	assert.deepEqual([...schema.required].sort(), ["commit", "repository"]);
});

test("publishes the resolved anchored scope and projects it", async () => {
	const resolveTarget = resolves();
	const tool = createGitReviewTool({ resolveTarget });
	const agent = agentFixture();
	const exec = execution(agent);
	const value = await tool.execute(
		{ repository: "/repo", commit: "a123456" },
		exec,
	);
	assert.deepEqual(resolveTarget.mock.calls, [
		[agent, { repository: "/repo", commit: "a123456" }, exec.signal],
	]);
	assert.deepEqual(value, anchored);
	const project = tool.output.presentationMeta;
	assert(project, "the tool must project its presentation meta");
	assert.deepEqual(project({}, value), anchored);
});

test("notifies onPresented with the resolved scope", async () => {
	const onPresented = vi.fn();
	const tool = createGitReviewTool({
		resolveTarget: resolves(bare),
		onPresented,
	});
	const exec = execution(agentFixture());
	await tool.execute({ repository: "/repo", commit: commit.sha }, exec);
	assert.equal(onPresented.mock.calls.length, 1);
	assert.equal(onPresented.mock.calls[0][0], exec);
	assert.deepEqual(onPresented.mock.calls[0][1], bare);
});

test("renders the commit message and repository in the result", async () => {
	const tool = createGitReviewTool({ resolveTarget: resolves() });
	const render = tool.output.render;
	assert(render, "the tool must render its result");
	const content = render({ repository: "/repo", commit: commit.sha }, bare);
	assert.deepEqual(content, [
		{
			type: "text",
			text: "Git review ready: aaaaaaa — Add the feature (repo)",
		},
	]);
});

test("refuses a call without an agent session", async () => {
	const tool = createGitReviewTool({ resolveTarget: resolves() });
	await assert.rejects(
		tool.execute(
			{ repository: "/repo", commit: commit.sha },
			execution(undefined),
		),
		/requires an agent Session/,
	);
});

test("rejects a missing commit argument", async () => {
	const tool = createGitReviewTool({ resolveTarget: resolves() });
	await assert.rejects(
		tool.execute({ repository: "/repo" }, execution(agentFixture())),
		/commit/,
	);
});

test("rejects the removed branch argument instead of dropping it", async () => {
	const resolveTarget = resolves();
	const tool = createGitReviewTool({ resolveTarget });
	await assert.rejects(
		tool.execute(
			{ repository: "/repo", commit: "abc1234", branch: "feature/auth" },
			execution(agentFixture()),
		),
		/branch/,
	);
	assert.equal(resolveTarget.mock.calls.length, 0);
});

test("fails the call when the commit cannot resolve, before presenting it", async () => {
	const resolveTarget = vi.fn(async () => {
		throw new Error("fatal: Needed a single revision");
	});
	const onPresented = vi.fn();
	const tool = createGitReviewTool({ resolveTarget, onPresented });
	await assert.rejects(
		tool.execute(
			{ repository: "/repo", commit: "noq" },
			execution(agentFixture()),
		),
		/cannot review noq in \/repo: fatal: Needed a single revision/,
	);
	assert.equal(resolveTarget.mock.calls.length, 1);
	assert.equal(onPresented.mock.calls.length, 0);
});

test("reports a cancelled resolve as cancelled, not as a review error", async () => {
	const controller = new AbortController();
	const reason = new DOMException("The operation was aborted.", "AbortError");
	const tool = createGitReviewTool({
		resolveTarget: vi.fn(async () => {
			controller.abort(reason);
			throw reason;
		}),
	});
	const exec = { agent: agentFixture(), signal: controller.signal } as never;
	await assert.rejects(
		tool.execute({ repository: "/repo", commit: "a123456" }, exec),
		(error: unknown) => error === reason,
	);
});
