// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { act, type ComponentProps, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GitReviewCard } from "./GitReviewCard.tsx";
import type { GitReviewEntry } from "./review-turn.ts";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: ({ children, ...props }: ComponentProps<"button">) => (
		<button {...props}>{children}</button>
	),
	IconBranchOutlineRegular: () => <svg aria-hidden="true" />,
	IconCopyOutlineRegular: () => <svg aria-hidden="true" />,
	IconCheckOutlineRegular: () => <svg aria-hidden="true" />,
	useClipboardCopy: () => ({ copied: false, onCopy: vi.fn() }),
}));

const Component = GitReviewCard as unknown as ComponentType<
	Record<string, unknown>
>;

const commit = {
	sha: "1234567890abcdef1234567890abcdef12345678",
	subject: "Reject outer shell evaluation",
	author: "Diff Test",
	date: "2026-11-17T09:00:00+01:00",
};

const anchored: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo/dsh-plugins",
	ref: "refs/heads/feature/auth",
	base: { kind: "manual", ref: "refs/remotes/origin/main" },
	revision: { kind: "commit", commit },
};

const bare: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo/dsh-plugins",
	commit,
};

const anchoredReview: GitReviewEntry = { id: "call-1", scope: anchored };
const bareReview: GitReviewEntry = { id: "call-2", scope: bare };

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

function turnOf(reviews: readonly GitReviewEntry[] | undefined) {
	return {
		data: {
			get: (key: string) =>
				key === "git-review" && reviews !== undefined ? { reviews } : undefined,
		},
	};
}

function render(
	openReview:
		| ((sessionId: SessionId, scope: PresentedReviewScope) => void)
		| undefined,
	reviews: readonly GitReviewEntry[] | undefined,
): void {
	root.render(
		<Component
			sessionId={SessionId("session-1")}
			turn={turnOf(reviews)}
			openReview={openReview}
		/>,
	);
}

function card(index = 0): HTMLElement {
	const match =
		container.querySelectorAll<HTMLElement>("[data-review-card]")[index];
	assert(match, "Missing review card");
	return match;
}

test("renders nothing when the turn presented no review", async () => {
	await act(async () => render(() => {}, undefined));
	assert.equal(container.childElementCount, 0);
});

test("shows the commit message and its branch, then opens the scope", async () => {
	const openReview = vi.fn();
	await act(async () => render(openReview, [anchoredReview]));
	assert.match(container.textContent, /Reject outer shell evaluation/);
	// the separator sits inside the hash control; its spacing is CSS, not text
	assert.match(container.textContent, /1234567·feature\/auth/);
	await act(async () => card().click());
	expect(openReview).toHaveBeenCalledExactlyOnceWith(
		SessionId("session-1"),
		anchored,
	);
});

test("falls back to the repository name for a commit without a branch anchor", async () => {
	const openReview = vi.fn();
	await act(async () => render(openReview, [bareReview]));
	assert.match(container.textContent, /Reject outer shell evaluation/);
	assert.match(container.textContent, /1234567·dsh-plugins/);
	await act(async () => card().click());
	expect(openReview).toHaveBeenCalledExactlyOnceWith(
		SessionId("session-1"),
		bare,
	);
});

test("offers the branch name for copying on an anchored card", async () => {
	await act(async () => render(() => {}, [anchoredReview]));
	const branchCopy = card().querySelector("[data-branch-name-copy]");
	assert(branchCopy);
	assert.equal(
		branchCopy.getAttribute("aria-label"),
		"Copy branch name: feature/auth",
	);
});

test("offers the full commit hash for copying on every card", async () => {
	await act(async () => render(() => {}, [anchoredReview, bareReview]));
	const hashCopies = container.querySelectorAll("[data-commit-sha-copy]");
	assert.equal(hashCopies.length, 2);
	for (const hashCopy of hashCopies) {
		assert.equal(
			hashCopy.getAttribute("aria-label"),
			`Copy commit hash: ${commit.sha}`,
		);
	}
});

test("has no branch copy control on a commit card without a branch anchor", async () => {
	await act(async () => render(() => {}, [bareReview]));
	assert.equal(card().querySelector("[data-branch-name-copy]"), null);
});

test("renders one card per presented commit", async () => {
	await act(async () => render(() => {}, [anchoredReview, bareReview]));
	assert.equal(container.querySelectorAll("[data-review-card]").length, 2);
});

test("renders presentation-only card when openReview is undefined", async () => {
	await act(async () => render(undefined, [anchoredReview]));
	assert.match(container.textContent, /Reject outer shell evaluation/);
	assert.equal(container.querySelector("[data-clickable='true']"), null);
});

test("renders presentation-only card when canOpen returns false", async () => {
	const openReview = vi.fn();
	await act(async () => {
		root.render(
			<Component
				sessionId={SessionId("session-1")}
				turn={turnOf([anchoredReview])}
				openReview={openReview}
				canOpen={() => false}
			/>,
		);
	});
	assert.match(container.textContent, /Reject outer shell evaluation/);
	assert.equal(container.querySelector("[data-clickable='true']"), null);
});

test("resolves presented scopes via useChat fallback when turn data is empty", async () => {
	const openReview = vi.fn();
	const fakeSnapshot = {
		locations: {
			getTurn: () => ["node-1"],
		},
		nodes: {
			get: (key: string) =>
				key === "node-1"
					? {
							kind: "tool-call",
							data: {
								root: {
									kind: "tool-result",
									callId: "call-fallback-1",
									name: "git_review_present",
									isError: false,
									meta: bare,
								},
							},
						}
					: undefined,
		},
	};
	const useChat = vi.fn((selector) => selector(fakeSnapshot));

	await act(async () => {
		root.render(
			<Component
				sessionId={SessionId("session-1")}
				turn={{ turn: 1, data: { get: () => undefined } }}
				openReview={openReview}
				useChat={useChat}
			/>,
		);
	});
	assert.match(container.textContent, /Reject outer shell evaluation/);
	await act(async () => card().click());
	expect(openReview).toHaveBeenCalledExactlyOnceWith(
		SessionId("session-1"),
		bare,
	);
});
