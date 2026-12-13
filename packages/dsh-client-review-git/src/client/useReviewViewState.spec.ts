// @vitest-environment happy-dom
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
	REVIEW_STORAGE_PREFIX,
	readPersistedReviewState,
	reviewStateKey,
	useReviewViewState,
	writePersistedReviewState,
} from "./useReviewViewState.ts";

const commit = (sha: string) => ({
	sha,
	subject: "Change one thing",
	author: "Diff Test",
	date: "2026-12-01T10:00:00+00:00",
});

function scope(sha: string): PresentedReviewScope {
	return {
		kind: "branch",
		repository: "/workspace/repo",
		ref: "refs/heads/feature/x",
		base: { kind: "manual", ref: "refs/heads/main" },
		revision: { kind: "commit", commit: commit(sha) },
	};
}

const shaA = "a".repeat(40);
const shaB = "b".repeat(40);

async function mount(sessionId: string, sha: string) {
	let currentResult!: ReturnType<typeof useReviewViewState>;
	function TestComponent() {
		currentResult = useReviewViewState(sessionId, scope(sha));
		return null;
	}

	const container = document.createElement("div");
	document.body.appendChild(container);
	const root: Root = createRoot(container);
	await act(async () => {
		root.render(createElement(TestComponent));
	});
	return {
		result: () => currentResult,
		async unmount() {
			await act(async () => {
				root.unmount();
			});
			container.remove();
		},
	};
}

describe("useReviewViewState persistence", () => {
	const sessionId = "session-test-review-1";

	beforeEach(() => {
		localStorage.clear();
	});

	it("writes and reads one commit's layout state", () => {
		writePersistedReviewState(sessionId, shaA, {
			expandedPaths: ["src/index.ts"],
			scrollTop: 120,
			wrapped: true,
		});

		const restored = readPersistedReviewState(sessionId, shaA);
		expect(restored).not.toBeNull();
		expect(restored?.version).toBe(2);
		expect(restored?.expandedPaths).toEqual(["src/index.ts"]);
		expect(restored?.scrollTop).toBe(120);
		expect(restored?.wrapped).toBe(true);
		expect(readPersistedReviewState(sessionId, shaB)).toBeNull();
	});

	it("does not read a record written under the old per-session key", () => {
		localStorage.setItem(
			`${REVIEW_STORAGE_PREFIX}${sessionId}`,
			JSON.stringify({
				version: 2,
				commitSha: shaA,
				expandedPaths: ["old/file.ts"],
				scrollTop: 500,
				wrapped: true,
				updatedAt: Date.now(),
			}),
		);

		expect(readPersistedReviewState(sessionId, shaA)).toBeNull();
	});

	it("ignores a v1 record instead of parsing the removed scope shape", () => {
		localStorage.setItem(
			reviewStateKey(sessionId, shaA),
			JSON.stringify({
				version: 1,
				selectedRepoCwd: "/workspace/repo",
				scope: { kind: "branch" },
				expandedPaths: ["old/file.ts"],
				scrollTop: 500,
				wrapped: true,
				updatedAt: Date.now(),
			}),
		);

		expect(readPersistedReviewState(sessionId, shaA)).toBeNull();
	});

	it("drops corrupted values and an expired record", () => {
		localStorage.setItem(
			reviewStateKey(sessionId, shaA),
			JSON.stringify({
				version: 2,
				expandedPaths: ["keep.ts", 7],
				scrollTop: "down",
				wrapped: "yes",
				updatedAt: Date.now(),
			}),
		);
		const restored = readPersistedReviewState(sessionId, shaA);
		expect(restored?.expandedPaths).toEqual(["keep.ts"]);
		expect(restored?.scrollTop).toBe(0);
		expect(restored?.wrapped).toBe(true);

		const expiredKey = reviewStateKey(sessionId, shaB);
		localStorage.setItem(
			expiredKey,
			JSON.stringify({
				version: 2,
				expandedPaths: [],
				scrollTop: 0,
				wrapped: false,
				updatedAt: Date.now() - 25 * 60 * 60 * 1000,
			}),
		);
		expect(readPersistedReviewState(sessionId, shaB)).toBeNull();
		expect(localStorage.getItem(expiredKey)).toBeNull();
	});

	it("keeps each commit's layout separate across two open windows", async () => {
		const first = await mount(sessionId, shaA);
		await act(async () => {
			first.result().togglePathExpanded("a/file.ts");
		});
		await first.unmount();

		const second = await mount(sessionId, shaB);
		await act(async () => {
			second.result().togglePathExpanded("b/file.ts");
		});
		await second.unmount();

		expect(readPersistedReviewState(sessionId, shaA)?.expandedPaths).toEqual([
			"a/file.ts",
		]);
		expect(readPersistedReviewState(sessionId, shaB)?.expandedPaths).toEqual([
			"b/file.ts",
		]);

		const reopened = await mount(sessionId, shaA);
		expect([...reopened.result().expandedPaths]).toEqual(["a/file.ts"]);
		await reopened.unmount();
	});

	it("keeps the layout when the same commit is reopened", async () => {
		writePersistedReviewState(sessionId, shaA, {
			expandedPaths: ["src/keep.ts"],
			scrollTop: 240,
			wrapped: true,
		});

		const pane = await mount(sessionId, shaA);
		expect([...pane.result().expandedPaths]).toEqual(["src/keep.ts"]);
		expect(pane.result().scrollTop).toBe(240);
		expect(pane.result().wrapped).toBe(true);
		await pane.unmount();
	});
});
