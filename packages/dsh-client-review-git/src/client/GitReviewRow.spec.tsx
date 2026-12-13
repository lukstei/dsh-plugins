// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import type { ComponentProps, ComponentType } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GitReviewRow } from "./GitReviewRow.tsx";

const Component = GitReviewRow as unknown as ComponentType<
	Record<string, unknown>
>;

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: ({ children, ...props }: ComponentProps<"button">) => (
		<button {...props}>{children}</button>
	),
	DisclosureRow: ({
		title,
		collapsedContent,
		children,
	}: {
		title: string;
		collapsedContent?: React.ReactNode;
		children?: React.ReactNode;
	}) => (
		<div data-disclosure-row>
			<span>{title}</span>
			{collapsedContent}
			{children}
		</div>
	),
	IconBranchOutlineRegular: () => <svg aria-hidden="true" />,
	IconCopyOutlineRegular: () => <svg aria-hidden="true" />,
	IconCheckOutlineRegular: () => <svg aria-hidden="true" />,
	useClipboardCopy: () => ({ copied: false, onCopy: vi.fn() }),
}));

const commit = {
	sha: "1234567890abcdef1234567890abcdef12345678",
	subject: "Reject outer shell evaluation",
	author: "Diff Test",
	date: "2026-11-17T09:00:00+01:00",
};

const scope: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo/dsh-plugins",
	ref: "refs/heads/feature/row-test",
	base: { kind: "manual", ref: "refs/remotes/origin/main" },
	revision: { kind: "commit", commit },
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});
afterEach(async () => {
	await act(() => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

test("renders preparing state", async () => {
	await act(async () => {
		root.render(
			<Component
				phase="preparing"
				callId="call-prep"
				toolName="git_review_present"
			/>,
		);
	});
	assert(container.querySelector('[data-state="preparing"]'));
	assert.match(container.textContent ?? "", /Git Review/);
});

test("renders the running call from its arguments without an open action", async () => {
	const openReview = vi.fn();
	const block = {
		callId: "call-1",
		argsRaw: JSON.stringify({
			repository: "/repo/dsh-plugins",
			commit: commit.sha,
		}),
	};
	await act(async () => {
		root.render(
			<Component
				phase="start"
				callId="call-1"
				toolName="git_review_present"
				sessionId={SessionId("session-1")}
				openReview={openReview}
				block={block}
			/>,
		);
	});
	assert(container.querySelector('[data-state="running"]'));
	assert.match(container.textContent ?? "", /1234567 · dsh-plugins/);
	assert.equal(container.querySelector("[data-clickable='true']"), null);
	const runningCard = container.querySelector("[data-review-card]");
	assert(runningCard);
	assert.equal(runningCard.querySelector("[data-commit-sha-copy]"), null);
});

test("shows the commit message and opens the presented scope after the result", async () => {
	const openReview = vi.fn();
	const block = {
		kind: "tool-result" as const,
		callId: "call-2",
		call: {
			callId: "call-2",
			name: "git_review_present",
			argsRaw: JSON.stringify({
				repository: "/repo/dsh-plugins",
				commit: commit.sha,
			}),
		},
		content: [{ type: "text" as const, text: "Git review ready: 1234567" }],
		isError: false,
		meta: scope,
	};
	await act(async () => {
		root.render(
			<Component
				phase="result"
				callId="call-2"
				toolName="git_review_present"
				sessionId={SessionId("session-1")}
				openReview={openReview}
				block={block}
			/>,
		);
	});
	assert(container.querySelector('[data-state="ok"]'));
	assert.match(container.textContent ?? "", /Reject outer shell evaluation/);
	assert.match(container.textContent ?? "", /Git review ready: 1234567/);
	const card = container.querySelector<HTMLElement>("[data-review-card]");
	assert(card);
	const hashCopy = card.querySelector("[data-commit-sha-copy]");
	assert(hashCopy);
	assert.equal(
		hashCopy.getAttribute("aria-label"),
		`Copy commit hash: ${commit.sha}`,
	);
	const branchCopy = card.querySelector("[data-branch-name-copy]");
	assert(branchCopy);
	assert.equal(
		branchCopy.getAttribute("aria-label"),
		"Copy branch name: feature/row-test",
	);
	await act(async () => card.click());
	expect(openReview).toHaveBeenCalledExactlyOnceWith(
		SessionId("session-1"),
		scope,
	);
});

test("omits the repository segment for the session's own repository", async () => {
	await act(async () => {
		root.render(
			<Component
				phase="start"
				callId="call-dot"
				toolName="git_review_present"
				block={{
					callId: "call-dot",
					argsRaw: JSON.stringify({ repository: ".", commit: commit.sha }),
				}}
			/>,
		);
	});
	const text = container.textContent ?? "";
	assert.match(text, /1234567/);
	assert.doesNotMatch(text, /·/);
});

test("labels a relative repository argument without a name", async () => {
	await act(async () => {
		root.render(
			<Component
				phase="start"
				callId="call-relative"
				toolName="git_review_present"
				block={{
					callId: "call-relative",
					argsRaw: JSON.stringify({
						repository: "packages/app",
						commit: commit.sha,
					}),
				}}
			/>,
		);
	});
	assert.doesNotMatch(container.textContent ?? "", /·/);
});

test("keeps a readable label for calls logged before the commit-only contract", async () => {
	await act(async () => {
		root.render(
			<Component
				phase="result"
				callId="call-legacy"
				toolName="git_review_present"
				block={{
					kind: "tool-result",
					callId: "call-legacy",
					call: {
						callId: "call-legacy",
						name: "git_review_present",
						argsRaw: JSON.stringify({
							repository: "",
							branch: "feature/auth",
							commit: "abc1234",
						}),
					},
					content: [{ type: "text", text: "Git review ready: abc1234" }],
					isError: false,
				}}
			/>,
		);
	});
	const text = container.textContent ?? "";
	assert.match(text, /abc1234/);
	assert.doesNotMatch(text, /repository/);
});

test("labels a legacy branch-only call with the branch name", async () => {
	await act(async () => {
		root.render(
			<Component
				phase="start"
				callId="call-legacy-branch"
				toolName="git_review_present"
				block={{
					callId: "call-legacy-branch",
					argsRaw: JSON.stringify({ branch: "refs/heads/feature/auth" }),
				}}
			/>,
		);
	});
	assert.match(container.textContent ?? "", /feature\/auth/);
	assert.doesNotMatch(container.textContent ?? "", /branch/);
});
