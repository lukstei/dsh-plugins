import assert from "node:assert/strict";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { KanbanSearchResults } from "../src/client/KanbanSearchResults.tsx";
import { KanbanSessionPreview } from "../src/client/KanbanSessionPreview.tsx";

const hooks = vi.hoisted(() => ({
	states: [] as unknown[],
	refs: [] as { current: unknown }[],
	cursor: 0,
	jsx: vi.fn((type: unknown, props: unknown) => ({ type, props })),
}));

vi.mock("react", () => ({
	useCallback: (callback: unknown) => callback,
	useRef: (current: unknown) => {
		const index = hooks.cursor++;
		const existing = hooks.refs[index];
		if (existing !== undefined) return existing;
		const ref = { current };
		hooks.refs[index] = ref;
		return ref;
	},
	useState: <T>(initial: T | (() => T)) => {
		const index = hooks.cursor++;
		if (index === hooks.states.length) {
			hooks.states.push(
				typeof initial === "function" ? (initial as () => T)() : initial,
			);
		}
		return [
			hooks.states[index],
			(next: T | ((prev: T) => T)) => {
				hooks.states[index] =
					typeof next === "function"
						? (next as (prev: T) => T)(hooks.states[index] as T)
						: next;
			},
		];
	},
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({}));
vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: hooks.jsx,
	Fragment: Symbol.for("react.fragment"),
}));

// edge case: fixture IDs use DSH's branded session identity
const sessionId = "search-ui-session" as SessionId;
const session: SessionSummary = {
	id: sessionId,
	displayTitle: "Overlay refinement",
	running: false,
	blank: false,
	updatedAt: 1_700_000_000_000,
	retainedBy: {},
	projectionValues: {
		kanban: { sessionId, createdAt: 1_700_000_000_000, links: [] },
	},
};

function findButton(classFragment: string): ComponentProps<"button"> {
	const match = hooks.jsx.mock.calls.find(
		([type, props]) =>
			type === "button" &&
			typeof props === "object" &&
			props !== null &&
			"className" in props &&
			typeof props.className === "string" &&
			props.className.includes(classFragment),
	);
	assert(match, `Missing button matching ${classFragment}`);
	return match[1] as ComponentProps<"button">;
}

function hasElementWithClass(classFragment: string): boolean {
	return hooks.jsx.mock.calls.some(
		([, props]) =>
			typeof props === "object" &&
			props !== null &&
			"className" in props &&
			typeof props.className === "string" &&
			props.className.includes(classFragment),
	);
}

beforeEach(() => {
	hooks.states.length = 0;
	hooks.refs.length = 0;
	hooks.cursor = 0;
	hooks.jsx.mockClear();
});

describe("KanbanSearchResults UI", () => {
	const props = (
		matches: ComponentProps<typeof KanbanSearchResults>["matches"],
		onJump = vi.fn(),
	): ComponentProps<typeof KanbanSearchResults> => ({
		hits: [
			{
				session,
				lane: "review",
				snippet: "first\n  line\tmatch",
				highlights: [{ start: 13, end: 18 }],
			},
		],
		query: "match",
		focusedId: sessionId,
		matches,
		preview: null,
		onFocus: vi.fn(),
		onOpen: vi.fn(),
		onJump,
		initialScrollTop: 0,
		onResultsScroll: vi.fn(),
	});
	const loaded = {
		loading: false,
		loadingMore: false,
		hasMore: true,
		complete: true,
		onLoadMore: vi.fn(),
		items: [
			{
				seq: 7,
				type: "assistant/message" as const,
				time: 1_700_000_000_000,
				snippet: "line one\n  line two match",
				highlights: [{ start: 20, end: 25 }],
			},
		],
	};
	const render = (value: ComponentProps<typeof KanbanSearchResults>) => {
		hooks.cursor = 0;
		hooks.jsx.mockClear();
		KanbanSearchResults(value);
	};
	const resultsListProps = (): ComponentProps<"ul"> => {
		const list = hooks.jsx.mock.calls.find(
			([type, value]) =>
				type === "ul" &&
				(value as ComponentProps<"ul">).className === "dsh-kanban-results",
		);
		assert(list);
		return list[1] as ComponentProps<"ul">;
	};

	test("keeps the row snippet until the matches arrive, then swaps once", () => {
		render(props({ ...loaded, loading: true, items: [], hasMore: false }));
		expect(hasElementWithClass("dsh-kanban-result-snippet")).toBe(true);
		expect(hasElementWithClass("dsh-kanban-preview-matches")).toBe(false);

		render(props(loaded));
		expect(hasElementWithClass("dsh-kanban-result-snippet")).toBe(false);
		expect(hasElementWithClass("dsh-kanban-preview-matches-list")).toBe(true);
	});

	test("highlights provider UTF-16 spans directly without shifting offsets", () => {
		render(props({ ...loaded, loading: true, items: [], hasMore: false }));
		const marks = hooks.jsx.mock.calls.filter(([type]) => type === "mark");
		expect(marks.map(([, p]) => (p as { children: string }).children)).toEqual([
			"match",
		]);
	});

	test("passes searchingLabel while loading", () => {
		render({
			hits: [],
			query: "match",
			searching: true,
			searchingLabel: "Indexing sessions (12 / 40)…",
			preview: null,
			onFocus: vi.fn(),
			onOpen: vi.fn(),
			onJump: vi.fn(),
			onClear: vi.fn(),
			initialScrollTop: 0,
			onResultsScroll: vi.fn(),
		});
		const loading = hooks.jsx.mock.calls.find(
			([, p]) =>
				typeof p === "object" &&
				p !== null &&
				"label" in p &&
				p.label === "Indexing sessions (12 / 40)…",
		);
		expect(loading).toBeDefined();
	});

	test("shows empty-state guidance without duplicating the pane status banner", () => {
		render({
			hits: [],
			query: "match",
			searching: false,
			preview: null,
			onFocus: vi.fn(),
			onOpen: vi.fn(),
			onJump: vi.fn(),
			onClear: vi.fn(),
			initialScrollTop: 0,
			onResultsScroll: vi.fn(),
		});
		const hint = hooks.jsx.mock.calls.find(
			([, p]) =>
				typeof p === "object" &&
				p !== null &&
				"className" in p &&
				p.className === "dsh-kanban-results-empty-hint",
		);
		assert(hint);
		expect((hint[1] as { children: string }).children).toContain(
			"Try another keyword",
		);
	});

	test("shows a coverage notice and hides incomplete matching messages", () => {
		render(props({ ...loaded, complete: false }));
		expect(
			hooks.jsx.mock.calls.some(([, p]) =>
				JSON.stringify(p).includes("dsh-kanban-preview-match-item"),
			),
		).toBe(false);
		const notices = hooks.jsx.mock.calls.filter(
			([, p]) =>
				typeof p === "object" &&
				p !== null &&
				"className" in p &&
				p.className === "dsh-kanban-preview-matches-error",
		);
		expect(
			notices.some(([, p]) =>
				String((p as { children: string }).children).includes(
					"index is incomplete",
				),
			),
		).toBe(true);
	});

	test("keeps the coverage notice visible after the matching messages collapse", () => {
		render(props({ ...loaded, loadingMore: true }));
		const toggle = findButton("dsh-kanban-preview-matches-toggle").onClick;
		assert(toggle);
		toggle({} as never);

		render(props({ ...loaded, items: [], hasMore: false, complete: false }));
		expect(hasElementWithClass("dsh-kanban-preview-matches-list")).toBe(false);
		expect(hasElementWithClass("dsh-kanban-preview-matches-error")).toBe(true);
	});

	test("a match click only jumps; the toggle collapses the list", () => {
		const onJump = vi.fn();
		render(props(loaded, onJump));
		const row = hooks.jsx.mock.calls.find(
			([, value]) =>
				(value as ComponentProps<"button">).className ===
				"dsh-kanban-preview-match",
		);
		assert(row);
		const click = (row[1] as ComponentProps<"button">).onClick;
		assert(click);
		click({} as never);
		expect(onJump).toHaveBeenCalledWith(7);
		expect(hooks.states).toEqual([undefined]);

		const toggle = findButton("dsh-kanban-preview-matches-toggle").onClick;
		assert(toggle);
		toggle({} as never);
		render(props(loaded, onJump));
		expect(hasElementWithClass("dsh-kanban-preview-matches-list")).toBe(false);
		expect(hasElementWithClass("dsh-kanban-result-snippet")).toBe(true);
	});

	test("renders empty-state clear button when no results match", () => {
		const onClear = vi.fn();
		KanbanSearchResults({
			hits: [],
			query: "missing",
			searching: false,
			hasError: false,
			preview: null,
			onFocus: vi.fn(),
			onOpen: vi.fn(),
			onJump: vi.fn(),
			onClear,
			initialScrollTop: 0,
			onResultsScroll: vi.fn(),
		});
		expect(hasElementWithClass("dsh-kanban-results-empty")).toBe(true);
		const clearButton = findButton("dsh-kanban-btn-prepare");
		assert(clearButton.onClick);
		clearButton.onClick({} as never);
		expect(onClear).toHaveBeenCalledOnce();
	});

	test("restores the saved scroll offset and reports scrolling", () => {
		const onResultsScroll = vi.fn();
		render({ ...props(loaded), initialScrollTop: 140, onResultsScroll });
		const listProps = resultsListProps();
		assert(typeof listProps.ref === "function");
		const node = { scrollTop: 0 } as unknown as HTMLUListElement;
		listProps.ref(node);
		expect(node.scrollTop).toBe(140);
		assert(listProps.onScroll);
		listProps.onScroll({ currentTarget: { scrollTop: 212 } } as never);
		expect(onResultsScroll).toHaveBeenCalledWith(212);

		// a re-attached callback must not move a list the user has since scrolled
		render({ ...props(loaded), initialScrollTop: 0, onResultsScroll });
		const reattached = resultsListProps();
		assert(typeof reattached.ref === "function");
		reattached.ref(node);
		expect(node.scrollTop).toBe(140);

		// a new query mounts a new list, which starts at the new offset
		const fresh = { scrollTop: 99 } as unknown as HTMLUListElement;
		reattached.ref(fresh);
		expect(fresh.scrollTop).toBe(0);
		expect(node.scrollTop).toBe(140);
	});
});

describe("KanbanSessionPreview", () => {
	test("pins embedded conversation.content views slot to chat", () => {
		const renderFactorySlot = vi.fn(
			(_name: string, _props: unknown, _options?: unknown) => null,
		);
		KanbanSessionPreview({
			sessionId,
			useSession: ((selector: (s: unknown) => unknown) =>
				selector({
					blank: false,
					awaitingFirstTurn: false,
					running: false,
					promptAttempted: true,
					openState: "open",
				})) as never,
			useConversation: ((selector: (c: unknown) => unknown) =>
				selector({ activeTargets: new Set() })) as never,
			useSessions: ((selector: (s: unknown) => unknown) =>
				selector({ byId: {} })) as never,
			renderFactorySlot: renderFactorySlot as never,
		} as never);

		expect(renderFactorySlot).toHaveBeenCalledWith(
			"conversation.content",
			{
				variant: "embedded",
				phase: "active",
				hero: false,
				onWorkspaceSelected: expect.any(Function),
			},
			{ slots: { views: expect.any(Function) } },
		);

		const options = renderFactorySlot.mock.calls[0]?.[2] as {
			slots: {
				views: (props: {
					renderSlot: (s: string, p: unknown) => unknown;
				}) => unknown;
			};
		};
		const renderSlot = vi.fn(() => "chat-body");
		options.slots.views({ renderSlot });
		expect(renderSlot).toHaveBeenCalledWith("conversation.session", {
			view: "chat",
		});
	});
});
