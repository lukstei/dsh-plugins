import assert from "node:assert/strict";
import type {
	ISessions,
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import workspaceRemote from "@deepseek-ai/dsh-api-workspace-controller/remote";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	ChangeEvent,
	ComponentProps,
	DependencyList,
	EffectCallback,
	KeyboardEvent,
	MouseEvent,
} from "react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	KanbanPane,
	type KanbanPaneInjected,
	type KanbanSearchApi,
} from "../src/client/KanbanPane.tsx";
import { KanbanSearchResults } from "../src/client/KanbanSearchResults.tsx";
import { KanbanSection } from "../src/client/KanbanSection.tsx";
import { KanbanSearchViewStore } from "../src/client/search-state.ts";
import { deriveKanbanBoard } from "../src/client/store.ts";
import { createKanbanBoardStore, useKanban } from "../src/client/use-kanban.ts";
import { SEARCH_RESULT_LIMIT, searchRequestSchema } from "../src/search.ts";

const hooks = vi.hoisted(() => {
	const memos: { dependencies: DependencyList; value: unknown }[] = [];
	return {
		states: [] as unknown[],
		cursor: 0,
		memos,
		memoCursor: 0,
		dirty: false,
		jsx: vi.fn((_type: unknown, _props: unknown) => null),
	};
});

function dependenciesMatch(
	left: DependencyList | undefined,
	right: DependencyList | undefined,
): boolean {
	return (
		left !== undefined &&
		right !== undefined &&
		left.length === right.length &&
		left.every((value, index) => Object.is(value, right[index]))
	);
}

vi.mock("react", () => ({
	useState: <T>(initial: T | (() => T)) => {
		const index = hooks.cursor++;
		if (index === hooks.states.length) {
			// edge case: the hook fixture erases heterogeneous React state at its boundary
			hooks.states.push(
				typeof initial === "function" ? (initial as () => T)() : initial,
			);
		}
		return [
			hooks.states[index],
			(value: T) => {
				hooks.dirty ||= !Object.is(hooks.states[index], value);
				hooks.states[index] = value;
			},
		];
	},
	useEffect: vi.fn(),
	useMemo: (compute: () => unknown, dependencies: DependencyList) => {
		const index = hooks.memoCursor++;
		const memo = hooks.memos[index];
		if (
			memo !== undefined &&
			dependenciesMatch(dependencies, memo.dependencies)
		)
			return memo.value;
		const value = compute();
		hooks.memos[index] = { dependencies, value };
		return value;
	},
	useCallback: (callback: unknown) => callback,
	useRef: () => ({ current: null }),
}));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: hooks.jsx }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Menu: "Menu",
	StateDot: "StateDot",
}));
vi.mock("../src/client/use-kanban.ts", () => {
	const useKanban = vi.fn();
	return {
		useKanban,
		createKanbanBoardStore: () => ({
			getSnapshot: () => useKanban(),
			subscribe: () => () => {},
		}),
		useStore: (store: ISessions["list"]) => store.getSnapshot(),
	};
});

// edge case: fixture IDs use DSH's branded string type
const id = "content-match" as SessionId;
const session: SessionSummary = {
	id,
	displayTitle: "Unrelated title",
	running: false,
	blank: false,
	updatedAt: Date.now(),
	retainedBy: {},
	projectionValues: { kanban: { sessionId: id, createdAt: 1000, links: [] } },
};
const list: SessionListState = {
	ids: [id],
	byId: { [id]: session },
	phase: "ready",
	projectionsBySession: {},
};
const workspaces: WorkspaceSnapshot = {
	items: [],
	archivedSessionIds: [],
	pinnedSessionIds: [],
	state: "idle",
	phase: "ready",
	error: null,
};
const search = vi.fn<KanbanSearchApi["searchSessions"]>();
const searchEventsMock = vi.fn<KanbanSearchApi["searchSessionEvents"]>();
const baseSessionsList = { getSnapshot: () => list, subscribe: () => () => {} };
const baseWorkspacesList = {
	getSnapshot: () => workspaces,
	subscribe: () => () => {},
};
const baseSessionStatus = {
	getSnapshot: () => new Map(),
	subscribe: () => () => {},
};
const baseProps: Omit<KanbanPaneInjected, "searchViewStore"> = {
	sessionsList: baseSessionsList,
	workspacesList: baseWorkspacesList,
	boardStore: createKanbanBoardStore(
		baseSessionsList,
		baseWorkspacesList,
		baseSessionStatus,
	),
	searchSessions: search,
	searchSessionEvents: searchEventsMock,
	searchResultLimit: SEARCH_RESULT_LIMIT,
	selectPanel: () => {},
	selectSession: () => {},
	openSessionLink: () => {},
	startTask: async () => {},
	prepareTask: async () => {},
	startPreparedTask: async () => {},
	markDone: async () => {},
	reopen: async () => {},
	deleteSession: async () => {},
	holdSession: async () => {},
	unholdSession: async () => {},
	pinSession: async () => {},
	unpinSession: async () => {},
};
let props: KanbanPaneInjected = {
	...baseProps,
	searchViewStore: new KanbanSearchViewStore(),
};

const renderPreview = vi.fn<(id: SessionId) => null>(() => null);

const effects: {
	dependencies: DependencyList | undefined;
	cleanup: ReturnType<EffectCallback>;
}[] = [];

function render(injected: KanbanPaneInjected, runEffects = true) {
	do {
		hooks.dirty = false;
		hooks.cursor = 0;
		hooks.memoCursor = 0;
		hooks.jsx.mockClear();
		vi.mocked(useEffect).mockClear();
		KanbanPane({ ...injected, renderPreview });
		if (!runEffects) return;
		for (const [index, [effect, dependencies]] of vi
			.mocked(useEffect)
			.mock.calls.entries()) {
			const previous = effects[index];
			if (
				previous !== undefined &&
				dependenciesMatch(dependencies, previous.dependencies)
			)
				continue;
			if (previous !== undefined && typeof previous.cleanup === "function")
				previous.cleanup();
			effects[index] = { dependencies, cleanup: effect() };
		}
	} while (hooks.dirty);
}

function changeQuery(value: string) {
	const input = hooks.jsx.mock.calls.find(([type]) => type === "input");
	assert(input);
	// edge case: captured intrinsic props and the partial event are fixture boundaries
	const inputProps = input[1] as ComponentProps<"input">;
	assert(inputProps.onChange);
	inputProps.onChange({ target: { value } } as ChangeEvent<HTMLInputElement>);
	render(props);
}

function roleButton(label: string) {
	const entry = hooks.jsx.mock.calls.find(
		([type, value]) =>
			type === "button" &&
			(value as ComponentProps<"button">).children === label,
	);
	assert(entry);
	return entry[1] as ComponentProps<"button">;
}

function clickMode(label: string) {
	const { onClick } = roleButton(label);
	assert(onClick);
	onClick({} as MouseEvent<HTMLButtonElement>);
}

/** Type a query and, as the user would, leave the default title filter for content search. */
function searchMessages(value: string) {
	changeQuery(value);
	if (value.trim() === "" || !roleButton("Title")["aria-pressed"]) return;
	clickMode("Messages");
	render(props);
}

const roleFilterOffered = () =>
	hooks.jsx.mock.calls.some(
		([type, value]) =>
			type === "button" &&
			(value as ComponentProps<"button">).children === "User",
	);

/** Drop every hook slot and effect, so the next render is a fresh mount of the pane. */
function remount(injected: KanbanPaneInjected = props) {
	for (const effect of effects) {
		if (typeof effect.cleanup === "function") effect.cleanup();
	}
	effects.length = 0;
	hooks.states.length = 0;
	hooks.memos.length = 0;
	render(injected);
}

function visibleIds() {
	return hooks.jsx.mock.calls.flatMap(([type, value]) => {
		// edge case: the captured component identity determines its prop type
		if (type === KanbanSection) {
			return (value as ComponentProps<typeof KanbanSection>).sessions.map(
				(item) => item.id,
			);
		}
		if (type === KanbanSearchResults) {
			return (value as ComponentProps<typeof KanbanSearchResults>).hits.map(
				(hit) => hit.session.id,
			);
		}
		return [];
	});
}

function statusText() {
	const status = hooks.jsx.mock.calls.find(([, value]) => {
		// edge case: JSX capture is untyped until narrowed to intrinsic div props
		const div = value as ComponentProps<"div">;
		return div.role === "status";
	});
	if (status === undefined) return "";
	// edge case: the status element carries intrinsic div props
	return (status[1] as ComponentProps<"div">).children;
}

beforeEach(() => {
	vi.useFakeTimers();
	hooks.states.length = 0;
	hooks.memos.length = 0;
	props = { ...baseProps, searchViewStore: new KanbanSearchViewStore() };
	vi.stubGlobal("window", new EventTarget());
	search.mockReset();
	searchEventsMock.mockReset();
	searchEventsMock.mockResolvedValue({
		ok: true,
		value: { items: [], complete: true },
	});
	vi.mocked(useKanban).mockReturnValue(
		deriveKanbanBoard(list, [], new Map(), 1000),
	);
	render(props);
});

afterEach(() => {
	for (const effect of effects) {
		if (typeof effect.cleanup === "function") effect.cleanup();
	}
	effects.length = 0;
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

test.each(["ungrouped", "no-workspace", "workspace"])(
	"fills every missing status and restores cards in the %s view",
	async (view) => {
		const [groupedId, cwdId, nullId, knownId] =
			searchRequestSchema.shape.sessionIds.parse([
				"grouped",
				"cwd-match",
				"known-null",
				"known-value",
			]);
		const { projectionValues: _, ...cold } = session;
		let snapshot: SessionListState = {
			...list,
			ids: [id, groupedId, cwdId, nullId, knownId],
			byId: {
				[id]: cold,
				[groupedId]: { ...cold, id: groupedId },
				[cwdId]: { ...cold, id: cwdId, cwd: "/project" },
				[nullId]: { ...cold, id: nullId, projectionValues: { kanban: null } },
				[knownId]: { ...session, id: knownId },
			},
		};
		const { workspace } = workspaceRemote.methods["workspace/create"].result
			.create()
			.parse({
				created: true,
				workspace: {
					workspaceId: "workspace",
					defaultEnvironmentId: "env-local",
					path: "/project",
					title: "Project",
					sessionIds: [groupedId],
					createdAt: "2026-10-29T00:00:00Z",
					updatedAt: "2026-10-29T00:00:00Z",
				},
			});
		const items = view === "no-workspace" ? [] : [workspace];
		const fillStatus = vi.fn((_ids: readonly SessionId[]) => {});
		const injected: KanbanPaneInjected = {
			...props,
			sessionsList: { getSnapshot: () => snapshot, subscribe: () => () => {} },
			workspacesList: {
				getSnapshot: () => ({ ...workspaces, items }),
				subscribe: () => () => {},
			},
			fillStatus,
		};
		const expected =
			view === "workspace"
				? [groupedId, cwdId]
				: view === "ungrouped"
					? [id]
					: [id, groupedId, cwdId];
		vi.stubGlobal("localStorage", {
			getItem: () => (view === "ungrouped" ? "ungrouped" : null),
		});
		window.dispatchEvent(new Event("storage"));
		vi.mocked(useKanban).mockReturnValue(
			deriveKanbanBoard(snapshot, items, new Map(), 1000),
		);
		render(injected);
		expect(visibleIds()).not.toContain(expected[0]);
		expect(fillStatus).toHaveBeenLastCalledWith(expected);

		const target = expected[0];
		const summary = snapshot.byId[target];
		assert(summary);
		snapshot = {
			...snapshot,
			byId: {
				...snapshot.byId,
				[target]: {
					...summary,
					projectionValues: {
						kanban: { sessionId: target, createdAt: 1000, links: [] },
					},
				},
			},
		};
		vi.mocked(useKanban).mockReturnValue(
			deriveKanbanBoard(snapshot, items, new Map(), 1000),
		);
		render(injected);
		expect(visibleIds()).toContain(target);
		expect(fillStatus).toHaveBeenLastCalledWith(expected.slice(1));
	},
);

test("filters the board by title without a content search", async () => {
	const named = { ...session, title: "Fix Login bug" };
	vi.mocked(useKanban).mockReturnValue({
		...deriveKanbanBoard(list, [], new Map(), 1000),
		partition: () => ({ todo: [], active: [], review: [named], done: [] }),
	});
	render(props);

	changeQuery("  logi ");
	expect(roleButton("Title")["aria-pressed"]).toBe(true);
	expect(visibleIds()).toEqual([id]);

	changeQuery("logout");
	expect(visibleIds()).toEqual([]);
	expect(statusText()).toBe(
		"No matching titles. Select Messages to search their contents.",
	);
	await vi.advanceTimersByTimeAsync(300);
	expect(search).not.toHaveBeenCalled();
});

test("returns to the title filter without a further content search", async () => {
	search.mockResolvedValue({
		ok: true,
		value: { items: [], hasMore: false, complete: true },
	});
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	clickMode("Title");
	render(props);
	changeQuery("messages");
	await vi.advanceTimersByTimeAsync(300);
	expect(search).toHaveBeenCalledTimes(1);
});

test("skips blank queries and debounces content searches without matching titles in message mode", async () => {
	searchMessages("   ");
	await vi.advanceTimersByTimeAsync(300);
	expect(search).not.toHaveBeenCalled();
	expect(visibleIds()).toEqual([id]);

	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "message content", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("  message content  ");
	expect(visibleIds()).toEqual([]);
	expect(capturedSearchResultsProps().searching).toBe(true);
	await vi.advanceTimersByTimeAsync(249);
	expect(search).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(search).toHaveBeenCalledWith(
		{ query: "message content", sessionIds: [id] },
		expect.any(AbortSignal),
	);
	render(props);
	expect(visibleIds()).toEqual([id]);
	expect(statusText()).toBe("");
});

test("aborts superseded searches and ignores their late responses", async () => {
	const late =
		Promise.withResolvers<
			Awaited<ReturnType<KanbanSearchApi["searchSessions"]>>
		>();
	search.mockReturnValueOnce(late.promise);
	searchMessages("old query");
	await vi.advanceTimersByTimeAsync(250);
	const [, signal] = search.mock.calls[0];
	search.mockResolvedValue({
		ok: true,
		value: { items: [], hasMore: false, complete: true },
	});
	searchMessages("new query");
	expect(signal.aborted).toBe(true);
	await vi.advanceTimersByTimeAsync(250);
	late.resolve({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "old", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	await late.promise;
	render(props);
	expect(visibleIds()).toEqual([]);
	expect(statusText()).toBe("No matching sessions in this workspace.");
});

test("offers the mode control only with a query and sends the chosen role", async () => {
	expect(roleFilterOffered()).toBe(false);

	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	expect(roleFilterOffered()).toBe(true);
	expect(roleButton("Messages")["aria-pressed"]).toBe(true);
	expect(roleButton("User")["aria-pressed"]).toBe(false);

	const user = roleButton("User");
	assert(user.onClick);
	user.onClick({} as MouseEvent<HTMLButtonElement>);
	render(props);
	await vi.advanceTimersByTimeAsync(250);
	expect(search).toHaveBeenLastCalledWith(
		{ query: "message", sessionIds: [id], role: "user" },
		expect.any(AbortSignal),
	);
	render(props);
	await vi.advanceTimersByTimeAsync(150);
	render(props);
	expect(searchEventsMock).toHaveBeenLastCalledWith(
		{ query: "message", role: "user", sessionId: id },
		expect.any(AbortSignal),
	);

	const input = hooks.jsx.mock.calls.find(([type]) => type === "input");
	assert(input);
	const { onKeyDown } = input[1] as ComponentProps<"input">;
	assert(onKeyDown);
	onKeyDown({ key: "Escape" } as KeyboardEvent<HTMLInputElement>);
	render(props);
	expect(visibleIds()).toEqual([id]);
	expect(props.searchViewStore.getSnapshot()).toEqual({ query: "" });
	expect(roleFilterOffered()).toBe(false);
});

test("does not reuse the previous role's result in the commit after a role click", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([id]);

	const user = roleButton("User");
	assert(user.onClick);
	user.onClick({} as MouseEvent<HTMLButtonElement>);
	// edge case: the search effect resets the settled result after this commit, so only the guard covers it
	render(props, false);
	expect(capturedSearchResultsProps().searching).toBe(true);
	expect(visibleIds()).toEqual([]);
});

test("drops a pending Show more page when the role changes", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchEventsMock.mockResolvedValueOnce({
		ok: true,
		value: {
			items: [
				{
					seq: 2,
					type: "user/message",
					time: 600,
					snippet: "match 2",
					highlights: [],
				},
			],
			nextCursor: 2,
			complete: true,
		},
	});
	const pending =
		Promise.withResolvers<
			Awaited<ReturnType<KanbanSearchApi["searchSessionEvents"]>>
		>();
	searchEventsMock.mockReturnValue(pending.promise);

	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	await vi.advanceTimersByTimeAsync(150);
	render(props);
	await Promise.resolve();
	render(props);
	const firstPage = capturedSearchResultsProps();
	assert(firstPage.matches);
	expect(firstPage.matches.loading).toBe(false);
	expect(firstPage.matches.hasMore).toBe(true);

	firstPage.matches.onLoadMore();
	render(props);
	expect(searchEventsMock).toHaveBeenCalledTimes(2);
	expect(searchEventsMock.mock.calls[1][0]).toMatchObject({
		query: "message",
		sessionId: id,
		cursor: 2,
	});

	const user = roleButton("User");
	assert(user.onClick);
	user.onClick({} as MouseEvent<HTMLButtonElement>);
	render(props);
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(
		searchEventsMock.mock.calls.some(
			([request]) => request.role === "user" && request.cursor !== undefined,
		),
	).toBe(false);
});

test("clearing restores the board and cancels the debounce or in-flight request", async () => {
	for (const delay of [0, 250]) {
		const pending =
			Promise.withResolvers<
				Awaited<ReturnType<KanbanSearchApi["searchSessions"]>>
			>();
		search.mockReturnValue(pending.promise);
		searchMessages("message");
		await vi.advanceTimersByTimeAsync(delay);
		searchMessages("");
		expect(visibleIds()).toEqual([id]);
		pending.resolve({
			ok: true,
			value: { items: [], hasMore: false, complete: true },
		});
		await vi.advanceTimersByTimeAsync(300);
		render(props);
		expect(visibleIds()).toEqual([id]);
		expect(statusText()).toBe("");
	}
	expect(search).toHaveBeenCalledTimes(1);
	expect(search.mock.calls[0][1].aborted).toBe(true);
});

test("reports search failure without falling back to title matching", async () => {
	search.mockResolvedValue({
		ok: false,
		error: Object.assign(new Error("Search unavailable"), {
			code: "gateway/internal" as const,
			details: {},
			isDSHRemoteError: true as const,
		}),
	});
	searchMessages("Unrelated title");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([]);
	expect(statusText()).toBe("Search failed: Search unavailable");
});

test("warns when the host truncates results within the selected workspace", async () => {
	search.mockResolvedValue({
		ok: true,
		value: { items: [], hasMore: true, complete: true },
	});
	searchMessages("common phrase");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(statusText()).toBe(
		`Search limited to ${SEARCH_RESULT_LIMIT} sessions in this workspace. Narrow your query.`,
	);
});

test("membership changes invalidate old results and send only the new board IDs", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([id]);

	// edge case: fixture IDs use DSH's branded string type
	const otherId = "other-workspace-session" as SessionId;
	const other = { ...session, id: otherId };
	vi.mocked(useKanban).mockReturnValue({
		...deriveKanbanBoard(list, [], new Map(), 1000),
		partition: () => ({ todo: [], active: [], review: [other], done: [] }),
	});
	render(props);
	expect(visibleIds()).toEqual([]);
	expect(capturedSearchResultsProps().searching).toBe(true);
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: otherId, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	await vi.advanceTimersByTimeAsync(250);
	expect(search.mock.calls[1][0]).toEqual({
		query: "message",
		sessionIds: [otherId],
	});
	render(props);
	expect(visibleIds()).toEqual([otherId]);
});

test("previews the focused result only after focus settles", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	renderPreview.mockClear();
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(renderPreview).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(150);
	render(props);
	expect(renderPreview).toHaveBeenCalledWith(id, undefined);
});

test("unrelated snapshots cannot restart the debounce or clear settled hits", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	for (let update = 0; update < 10; update++) {
		await vi.advanceTimersByTimeAsync(100);
		vi.mocked(useKanban).mockReturnValue(
			deriveKanbanBoard(list, [], new Map(), 1000),
		);
		render(props);
	}
	expect(search).toHaveBeenCalledTimes(1);
	expect(search.mock.calls[0][1].aborted).toBe(false);
	expect(visibleIds()).toEqual([id]);
	expect(statusText()).toBe("");
});

test("unrelated snapshots preserve an in-flight request", async () => {
	const pending =
		Promise.withResolvers<
			Awaited<ReturnType<KanbanSearchApi["searchSessions"]>>
		>();
	search.mockReturnValue(pending.promise);
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	const [, signal] = search.mock.calls[0];
	vi.mocked(useKanban).mockReturnValue(
		deriveKanbanBoard(list, [], new Map(), 1000),
	);
	render(props);
	expect(signal.aborted).toBe(false);
	pending.resolve({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	await pending.promise;
	render(props);
	expect(visibleIds()).toEqual([id]);
	expect(search).toHaveBeenCalledTimes(1);
});

test("reordering and changing lanes preserve requests with identical membership", async () => {
	const otherId = searchRequestSchema.shape.sessionIds.parse([
		"another-session",
	])[0];
	const other = { ...session, id: otherId };
	const board = deriveKanbanBoard(list, [], new Map(), 1000);
	vi.mocked(useKanban).mockReturnValue({
		...board,
		partition: () => ({
			todo: [session, other],
			active: [],
			review: [],
			done: [],
		}),
	});
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [
				{ sessionId: id, snippet: "match", highlights: [] },
				{ sessionId: otherId, snippet: "match", highlights: [] },
			],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([id, otherId]);
	vi.mocked(useKanban).mockReturnValue({
		...board,
		partition: () => ({
			todo: [other],
			active: [session],
			review: [],
			done: [],
		}),
	});
	render(props);
	expect(visibleIds()).toEqual([id, otherId]);
	expect(search.mock.calls[0][1].aborted).toBe(false);
	expect(search).toHaveBeenCalledTimes(1);
});

test("workspace identity changes cancel search even when membership is unchanged", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([id]);
	vi.stubGlobal("localStorage", { getItem: () => "ungrouped" });
	window.dispatchEvent(new Event("storage"));
	render(props);
	expect(search.mock.calls[0][1].aborted).toBe(true);
	expect(visibleIds()).toEqual([]);
	await vi.advanceTimersByTimeAsync(250);
	expect(search).toHaveBeenCalledTimes(2);
	expect(search.mock.calls[1][0]).toEqual({
		query: "message",
		sessionIds: [id],
	});
});

function capturedSearchResultsProps() {
	const entry = hooks.jsx.mock.calls.find(
		([type]) => type === KanbanSearchResults,
	);
	assert(entry);
	return entry[1] as ComponentProps<typeof KanbanSearchResults>;
}

test("orders search results newest-first regardless of host ranking", async () => {
	const olderId = "older-session" as SessionId;
	const newerId = "newer-session" as SessionId;
	const older: SessionSummary = { ...session, id: olderId, updatedAt: 100 };
	const newer: SessionSummary = { ...session, id: newerId, updatedAt: 900 };
	const board = deriveKanbanBoard(list, [], new Map(), 1000);
	vi.mocked(useKanban).mockReturnValue({
		...board,
		partition: () => ({
			todo: [older, newer],
			active: [],
			review: [],
			done: [],
		}),
	});
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [
				{ sessionId: olderId, snippet: "short match", highlights: [] },
				{ sessionId: newerId, snippet: "longer recent match", highlights: [] },
			],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("match");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(visibleIds()).toEqual([newerId, olderId]);
});

test("a match click pins its session against a later re-sort", async () => {
	const firstId = "first-session" as SessionId;
	const secondId = "second-session" as SessionId;
	const board = deriveKanbanBoard(list, [], new Map(), 1000);
	const showHits = (firstAt: number, secondAt: number) =>
		vi.mocked(useKanban).mockReturnValue({
			...board,
			partition: () => ({
				todo: [
					{ ...session, id: firstId, updatedAt: firstAt },
					{ ...session, id: secondId, updatedAt: secondAt },
				],
				active: [],
				review: [],
				done: [],
			}),
		});
	showHits(900, 100);
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [
				{ sessionId: firstId, snippet: "match", highlights: [] },
				{ sessionId: secondId, snippet: "match", highlights: [] },
			],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("match");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	capturedSearchResultsProps().onJump(7);
	showHits(100, 900);
	render(props);
	expect(capturedSearchResultsProps().focusedId).toBe(firstId);
});

test("fetches per-session matches after focus settles and paginates with onLoadMore", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "match 1", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchEventsMock
		.mockResolvedValueOnce({
			ok: true,
			value: {
				items: [
					{
						seq: 1,
						type: "user/message",
						time: 500,
						snippet: "match 1",
						highlights: [],
					},
					{
						seq: 2,
						type: "assistant/message",
						time: 600,
						snippet: "match 2",
						highlights: [],
					},
				],
				nextCursor: 2,
				complete: true,
			},
		})
		.mockResolvedValueOnce({
			ok: true,
			value: {
				items: [
					{
						seq: 2,
						type: "assistant/message",
						time: 600,
						snippet: "match 2",
						highlights: [],
					},
					{
						seq: 3,
						type: "user/message",
						time: 700,
						snippet: "match 3",
						highlights: [],
					},
				],
				complete: true,
			},
		});

	searchMessages("match");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(searchEventsMock).not.toHaveBeenCalled();
	expect(capturedSearchResultsProps().matches?.loading).toBe(true);

	await vi.advanceTimersByTimeAsync(150);
	render(props);
	expect(searchEventsMock).toHaveBeenCalledWith(
		{ query: "match", sessionId: id },
		expect.any(AbortSignal),
	);
	// flush async microtasks from searchSessionEvents promise
	await Promise.resolve();
	render(props);
	const settledProps = capturedSearchResultsProps();
	expect(settledProps.matches?.loading).toBe(false);
	expect(settledProps.matches?.hasMore).toBe(true);
	expect(settledProps.matches?.items.map((item) => item.seq)).toEqual([1, 2]);

	settledProps.matches?.onLoadMore();
	render(props);
	expect(searchEventsMock).toHaveBeenNthCalledWith(
		2,
		{ query: "match", sessionId: id, cursor: 2 },
		expect.any(AbortSignal),
	);
	await Promise.resolve();
	render(props);
	const page2Props = capturedSearchResultsProps();
	expect(page2Props.matches?.hasMore).toBe(false);
	expect(page2Props.matches?.items.map((item) => item.seq)).toEqual([1, 2, 3]);
});

test("aborts in-flight per-session match search when query changes", async () => {
	const pending =
		Promise.withResolvers<
			Awaited<ReturnType<KanbanSearchApi["searchSessionEvents"]>>
		>();
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "first", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchEventsMock.mockReturnValueOnce(pending.promise);

	searchMessages("first");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	await vi.advanceTimersByTimeAsync(150);
	render(props);
	expect(searchEventsMock).toHaveBeenCalledTimes(1);
	const [, firstSignal] = searchEventsMock.mock.calls[0];
	expect(firstSignal.aborted).toBe(false);

	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "second", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	searchMessages("second");
	render(props);
	expect(firstSignal.aborted).toBe(true);
	expect(capturedSearchResultsProps().matches).toBeUndefined();

	pending.resolve({
		ok: true,
		value: {
			items: [
				{
					seq: 1,
					type: "user/message",
					time: 500,
					snippet: "stale",
					highlights: [],
				},
			],
			complete: true,
		},
	});
	await pending.promise;
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(capturedSearchResultsProps().matches?.items).toEqual([]);
	expect(capturedSearchResultsProps().matches?.loading).toBe(true);
});

test("filters by title only when searchSessions is unavailable", () => {
	const offline = {
		...props,
		searchSessions: undefined,
		searchSessionEvents: undefined,
	};
	render(offline);
	const input = hooks.jsx.mock.calls.find(([type]) => type === "input");
	assert(input);
	const { onChange } = input[1] as ComponentProps<"input">;
	assert(onChange);
	onChange({ target: { value: "zzz" } } as ChangeEvent<HTMLInputElement>);
	render(offline);
	expect(roleFilterOffered()).toBe(false);
	expect(visibleIds()).toEqual([]);
	expect(statusText()).toBe("No matching titles.");
});

test("uses searchStore when provided instead of direct search callbacks", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "from store", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});
	const storeProps: KanbanPaneInjected = {
		...props,
		searchSessions: undefined,
		searchSessionEvents: undefined,
		searchStore: {
			getSnapshot: () => ({
				searchSessions: search,
				searchSessionEvents: searchEventsMock,
			}),
			subscribe: () => () => {},
		},
	};
	render(storeProps);
	const input = hooks.jsx.mock.calls.find(([type]) => type === "input");
	assert(input);
	const inputProps = input[1] as ComponentProps<"input">;
	assert(inputProps.onChange);
	inputProps.onChange({
		target: { value: "from store" },
	} as ChangeEvent<HTMLInputElement>);
	render(storeProps);
	clickMode("Messages");
	render(storeProps);
	await vi.advanceTimersByTimeAsync(250);
	expect(search).toHaveBeenCalledWith(
		{ query: "from store", sessionIds: [id] },
		expect.any(AbortSignal),
	);
});

test("stays in loading state and retries while index progress is indexing", async () => {
	const fresh = vi
		.fn<KanbanSearchApi["searchSessions"]>()
		.mockResolvedValueOnce({
			ok: true,
			value: {
				items: [],
				hasMore: false,
				complete: false,
				progress: { state: "indexing" },
			},
		})
		.mockResolvedValueOnce({
			ok: true,
			value: {
				items: [
					{
						sessionId: id,
						snippet: "complete",
						highlights: [{ start: 0, end: 8 }],
					},
				],
				hasMore: false,
				complete: true,
			},
		});
	const injected = { ...props, searchSessions: fresh };
	render(injected);
	const input = hooks.jsx.mock.calls.find(([tag]) => tag === "input");
	assert(input);
	const { onChange } = input[1] as ComponentProps<"input">;
	assert(onChange);
	onChange({ target: { value: "first" } } as ChangeEvent<HTMLInputElement>);
	render(injected);
	clickMode("Messages");
	render(injected);
	await vi.advanceTimersByTimeAsync(250);
	render(injected);
	expect(fresh).toHaveBeenCalledTimes(1);
	expect(capturedSearchResultsProps().searching).toBe(true);
	expect(capturedSearchResultsProps().hits).toEqual([]);
	expect(capturedSearchResultsProps().searchingLabel).toBe(
		"Indexing sessions…",
	);
	await vi.advanceTimersByTimeAsync(500);
	render(injected);
	expect(fresh).toHaveBeenCalledTimes(2);
	expect(fresh.mock.calls.map(([request]) => request.continuation)).toEqual([
		undefined,
		true,
	]);
	expect(capturedSearchResultsProps().searching).toBe(false);
	expect(capturedSearchResultsProps().hits).toHaveLength(1);
	expect(capturedSearchResultsProps().hits[0].snippet).toBe("complete");
});

test("clearing during indexing cancels the scheduled retry", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [],
			hasMore: false,
			complete: false,
			progress: { state: "indexing" },
		},
	});
	render(props);
	searchMessages("message");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(capturedSearchResultsProps().searchingLabel).toBe(
		"Indexing sessions…",
	);

	searchMessages("");
	await vi.advanceTimersByTimeAsync(500);
	expect(search).toHaveBeenCalledTimes(1);
	expect(search.mock.calls[0][1].aborted).toBe(true);
});

test("shows the coverage notice and stops retrying after indexing fails", async () => {
	search
		.mockResolvedValueOnce({
			ok: true,
			value: {
				items: [],
				hasMore: false,
				complete: false,
				progress: { state: "indexing" },
			},
		})
		.mockResolvedValue({
			ok: true,
			value: {
				items: [],
				hasMore: false,
				complete: false,
				progress: { state: "failed" },
			},
		});
	render(props);
	searchMessages("gap");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	expect(capturedSearchResultsProps().searching).toBe(true);
	await vi.advanceTimersByTimeAsync(500);
	render(props);
	expect(capturedSearchResultsProps().searching).toBe(false);
	expect(capturedSearchResultsProps().hits).toEqual([]);
	expect(capturedSearchResultsProps().hasError).toBe(true);
	const status = hooks.jsx.mock.calls.find(
		([tag, value]) =>
			tag === "div" &&
			typeof value === "object" &&
			value !== null &&
			"role" in value &&
			value.role === "status",
	);
	assert(status);
	expect(JSON.stringify(status[1])).toContain("session index is incomplete");
	await vi.advanceTimersByTimeAsync(5000);
	expect(search).toHaveBeenCalledTimes(2);
});

test("reports incomplete coverage without explicit provider progress", async () => {
	search.mockResolvedValue({
		ok: true,
		value: { items: [], hasMore: false, complete: false },
	});
	render(props);
	searchMessages("many");
	await vi.advanceTimersByTimeAsync(250);
	render(props);
	const status = hooks.jsx.mock.calls.find(
		([tag, value]) =>
			tag === "div" &&
			typeof value === "object" &&
			value !== null &&
			"role" in value &&
			value.role === "status",
	);
	assert(status);
	const text = JSON.stringify(status[1]);
	expect(text).toContain("session index is incomplete");
	expect(text).not.toContain("limited to");
});

test("restores the remembered query and its focused session after a remount", async () => {
	props.searchViewStore.set({
		query: "from store",
		focusedId: id,
		mode: "messages",
	});
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "from store", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});

	remount();
	const input = hooks.jsx.mock.calls.find(([type]) => type === "input");
	assert(input);
	expect((input[1] as ComponentProps<"input">).value).toBe("from store");

	await vi.advanceTimersByTimeAsync(250);
	render(props);
	const results = capturedSearchResultsProps();
	expect(results.query).toBe("from store");
	expect(results.focusedId).toBe(id);
	expect(props.searchViewStore.getSnapshot()).toEqual({
		query: "from store",
		focusedId: id,
		mode: "messages",
	});
});

test("remembers the implicitly focused first hit without an explicit focus event", async () => {
	search.mockResolvedValue({
		ok: true,
		value: {
			items: [{ sessionId: id, snippet: "from store", highlights: [] }],
			hasMore: false,
			complete: true,
		},
	});

	searchMessages("from store");
	await vi.advanceTimersByTimeAsync(250);
	render(props);

	expect(props.searchViewStore.getSnapshot()).toEqual({
		query: "from store",
		focusedId: id,
		mode: "messages",
	});
});

test("mirrors the input into the remembered search and empties it on clear", () => {
	props.searchViewStore.setResultsScrollTop(140);
	searchMessages("overflow");
	expect(props.searchViewStore.getSnapshot()).toEqual({
		query: "overflow",
		mode: "messages",
	});
	expect(props.searchViewStore.getResultsScrollTop()).toBe(0);

	props.searchViewStore.set({ query: "overflow", focusedId: id });
	searchMessages("");
	expect(props.searchViewStore.getSnapshot()).toEqual({ query: "" });
});

test("restores and reports the results list scroll offset", () => {
	props.searchViewStore.set({ query: "from store", mode: "messages" });
	props.searchViewStore.setResultsScrollTop(140);

	remount();
	const forwarded = capturedSearchResultsProps();
	expect(forwarded.initialScrollTop).toBe(140);
	forwarded.onResultsScroll(260);
	expect(props.searchViewStore.getResultsScrollTop()).toBe(260);

	remount();
	expect(capturedSearchResultsProps().initialScrollTop).toBe(260);
});
