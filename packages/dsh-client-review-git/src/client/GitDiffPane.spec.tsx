// @vitest-environment happy-dom
import assert from "node:assert/strict";
import type {
	Button,
	CodeBlock,
	Menu,
	MenuSurface,
	PathLabel,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";

import { SessionId } from "@deepseek-ai/dsh-session/types";
import type { TypertRemoteNamespace } from "@deepseek-ai/dsh-typert-protocol";
import type {
	GitDiffView,
	PresentedReviewScope,
} from "@lukstei/dsh-util/types";
import { act, type ComponentProps, type RefObject, useEffect } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GitDiffPane } from "./GitDiffPane.tsx";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", async () => {
	return {
		relativeTime: vi.fn(() => ({ unit: "minutes", n: 5 })),
		languageForPath: (path: string) => {
			const ext = path.split(".").pop();
			return ext === "ts" ? "typescript" : ext;
		},
		useAnchoredPosition: () => ({ left: 0, top: 0 }),
		useDismissOnOutsidePointer: (
			root: RefObject<HTMLElement | null>,
			open: boolean,
			setOpen: (value: boolean) => void,
			panel: RefObject<HTMLElement | null>,
		) => {
			useEffect(() => {
				if (!open) return;
				const dismiss = (event: PointerEvent) => {
					if (
						event.target instanceof Node &&
						root.current !== null &&
						panel.current !== null &&
						!root.current.contains(event.target) &&
						!panel.current.contains(event.target)
					)
						setOpen(false);
				};
				document.addEventListener("pointerdown", dismiss);
				return () => document.removeEventListener("pointerdown", dismiss);
			}, [root, open, setOpen, panel]);
		},
		MenuSurface: ({
			compact: _compact,
			...props
		}: ComponentProps<typeof MenuSurface>) => <div {...props} />,
		Button: ({
			size: _size,
			variant,
			icon,
			children,
			...props
		}: ComponentProps<typeof Button>) => (
			<button {...props} data-variant={variant}>
				{icon}
				{children}
			</button>
		),
		PathLabel: ({ path, ...props }: ComponentProps<typeof PathLabel>) => (
			<span {...props} title={path}>
				{path}
			</span>
		),
		CodeBlock: ({
			code,
			lang,
			lineNumbers,
			diff,
		}: ComponentProps<typeof CodeBlock>) => (
			<div
				data-testid="diff"
				data-lang={lang}
				data-diff={String(diff)}
				data-line-numbers={String(lineNumbers)}
			>
				<pre>{code}</pre>
			</div>
		),
		Tooltip: ({ children }: ComponentProps<typeof Tooltip>) => children,
		IconNewChatOutlineRegular: () => <svg aria-hidden="true" />,
		IconChevronDownOutlineRegular: () => <svg aria-hidden="true" />,
		IconChevronUpOutlineRegular: () => <svg aria-hidden="true" />,
		IconWrapLinesOutlineRegular: () => <svg aria-hidden="true" />,
		IconCompareSplitOutlineRegular: () => <svg aria-hidden="true" />,
		IconEditOutlineRegular: () => <svg aria-hidden="true" />,
		IconTrashOutlineRegular: () => <svg aria-hidden="true" />,
		IconCheckOutlineRegular: () => <svg aria-hidden="true" />,
		IconCopyOutlineRegular: () => <svg aria-hidden="true" />,
		writeClipboard: vi.fn(async () => true),
		Menu: ({
			open,
			anchor,
			items,
			footer,
			onSelect,
		}: ComponentProps<typeof Menu>) => {
			assert(items);
			assert(onSelect);
			return (
				<>
					{anchor}
					{open &&
						createPortal(
							<div role="menu">
								{[...items, ...(footer === undefined ? [] : footer)].map(
									(item) =>
										"type" in item ? (
											<span key={item.id}>
												{item.type === "label" ? item.text : null}
											</span>
										) : (
											<button
												type="button"
												role="menuitem"
												key={item.id}
												disabled={item.disabled}
												onClick={() => onSelect(item.id)}
											>
												{item.label}
											</button>
										),
								)}
							</div>,
							document.body,
						)}
				</>
			);
		},
	};
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
	localStorage.clear();
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-01T12:00:00Z"));
});
afterEach(async () => {
	const stylesheet = container.querySelector("style");
	if (stylesheet) stylesheet.remove();
	await act(async () => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

const commit = {
	sha: "a".repeat(40),
	subject: "Commit title",
	author: "Author",
	date: "2026-10-25T10:00:00Z",
};

const branchScope: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo",
	ref: "refs/heads/feature",
	base: { kind: "manual", ref: "refs/remotes/origin/develop" },
	revision: { kind: "commit", commit },
};

const commitScope: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo",
	commit,
};

type Api = TypertRemoteNamespace<"workspaceReview">;

function last<T>(items: readonly T[]): T {
	const item = items.at(-1);
	assert(item);
	return item;
}

function view(path: string): GitDiffView {
	return {
		target: "refs/remotes/origin/develop",
		snapshot: {
			kind: "revision",
			repository: "/repo",
			before: "a".repeat(40),
			after: "b".repeat(40),
		},
		summary: { files: 1, added: 1, deleted: 0 },
		diffs: [
			{
				path,
				status: "added",
				addedLines: 1,
				deletedLines: 0,
			},
		],
	};
}

function apiFixture(): TypertRemoteNamespace<"workspaceReview"> {
	const api: TypertRemoteNamespace<"workspaceReview"> = {
		view: vi.fn<Api["view"]>(async () => ({
			ok: true,
			value: { kind: "diff", view: view("commit.txt") },
		})),
		file: vi.fn<Api["file"]>(async (_session, _snapshot, path) => {
			const response: Awaited<ReturnType<Api["view"]>> = await last(
				vi.mocked(api.view).mock.results,
			).value;
			assert(response.ok);
			assert(response.value.kind === "diff");
			const file = response.value.view.diffs.find((item) => item.path === path);
			assert(file);
			return {
				ok: true,
				value: {
					kind: "text",
					before: file.status === "added" ? null : "old\n",
					after: file.status === "deleted" ? null : "new\n",
				},
			};
		}),
	};
	return api;
}

async function render(
	api: TypertRemoteNamespace<"workspaceReview">,
	{
		scope,
		session = "owning-session",
	}: {
		scope?: PresentedReviewScope;
		session?: string;
	} = {},
): Promise<void> {
	await act(async () =>
		root.render(
			<GitDiffPane
				sessionId={SessionId(session)}
				useSessions={(select) => select({ byId: {} } as never)}
				api={api}
				scope={scope}
			/>,
		),
	);
}

async function click(label: string): Promise<void> {
	const buttons = [...document.querySelectorAll("button")];
	const button =
		buttons.find((element) => element.getAttribute("aria-label") === label) ||
		buttons.find((element) => element.textContent.includes(label));
	assert(button, `Missing button: ${label}`);
	await act(async () => button.click());
}

test("shows the presented commit's repository, branch, and short sha", async () => {
	const api = apiFixture();
	await render(api, { scope: branchScope });
	assert.match(container.textContent, /repo/);
	assert.match(container.textContent, /feature/);
	assert.match(container.textContent, /aaaaaaa · Commit title/);
	expect(container.querySelector('button[aria-label="Scope"]')).toBeNull();
	expect(container.querySelector('button[aria-label="Refresh"]')).toBeNull();
	assert.deepEqual(last(vi.mocked(api.view).mock.calls).slice(0, 2), [
		"owning-session",
		branchScope,
	]);
});

test("a bare commit shows no branch crumb", async () => {
	const api = apiFixture();
	await render(api, { scope: commitScope });
	assert.match(container.textContent, /repo/);
	expect(container.textContent).not.toMatch(/feature/);
	assert.match(container.textContent, /aaaaaaa · Commit title/);
	assert.deepEqual(last(vi.mocked(api.view).mock.calls)[1], commitScope);
});

test("renders an empty state and loads nothing without a scope", async () => {
	const api = apiFixture();
	await render(api);
	assert.match(container.textContent, /Open a review from a commit card\./);
	expect(vi.mocked(api.view).mock.calls).toHaveLength(0);
});

test("loads a file only once its row is expanded and quotes its diff", async () => {
	const api = apiFixture();
	await render(api, { scope: branchScope });
	assert.equal(vi.mocked(api.file).mock.calls.length, 0);
	assert.equal(container.querySelectorAll('[data-testid="diff"]').length, 0);
	const rows = [
		...container.querySelectorAll<HTMLButtonElement>(
			"nav button[aria-controls]",
		),
	];
	expect(
		rows.map((row) => ({
			label: row.getAttribute("aria-label"),
			expanded: row.getAttribute("aria-expanded"),
			description: document.getElementById(
				String(row.getAttribute("aria-describedby")),
			)?.textContent,
		})),
	).toMatchInlineSnapshot(`
  [
    {
      "description": "1 additions, 0 deletions",
      "expanded": "false",
      "label": "commit.txt · added",
    },
  ]
 `);
	await click("commit.txt · added");
	assert.equal(vi.mocked(api.file).mock.calls.length, 1);
	expect(
		container.querySelector("[data-quote]")?.getAttribute("data-quote-path"),
	).toBe("/repo/commit.txt");
	assert.equal(container.querySelectorAll('[data-testid="diff"]').length, 1);
	await click("commit.txt · added");
	assert.equal(container.querySelectorAll('[data-testid="diff"]').length, 0);
	await click("commit.txt · added");
	// a collapsed row keeps its loaded file; reopening does not read it again
	assert.equal(vi.mocked(api.file).mock.calls.length, 1);
	assert.equal(container.querySelectorAll('[data-testid="diff"]').length, 1);
});

test("reports a failed diff read instead of an empty pane", async () => {
	const api = apiFixture();
	vi.mocked(api.view).mockRejectedValue(new Error("fatal: bad revision"));
	await render(api, { scope: branchScope });
	const alert = container.querySelector('[role="alert"]');
	assert(alert);
	assert.match(alert.textContent, /fatal: bad revision/);
});

test("says so when the commit changes no files", async () => {
	const api = apiFixture();
	vi.mocked(api.view).mockResolvedValue({
		ok: true,
		value: { kind: "diff", view: { ...view("unused.ts"), diffs: [] } },
	});
	await render(api, { scope: branchScope });
	assert.match(container.textContent, /No file differences found\./);
});

test("cancels the pending diff read when the pane unmounts", async () => {
	const api = apiFixture();
	const pending = Promise.withResolvers<Awaited<ReturnType<Api["view"]>>>();
	vi.mocked(api.view).mockImplementationOnce(() => pending.promise);
	const ownContainer = document.createElement("div");
	document.body.append(ownContainer);
	const ownRoot = createRoot(ownContainer);
	await act(async () =>
		ownRoot.render(
			<GitDiffPane
				sessionId={SessionId("owning-session")}
				useSessions={(select) => select({ byId: {} } as never)}
				api={api}
				scope={branchScope}
			/>,
		),
	);
	const signal = last(vi.mocked(api.view).mock.calls)[2];
	assert(signal);
	await act(async () => ownRoot.unmount());
	expect(signal.aborted).toBe(true);
	ownContainer.remove();
});
