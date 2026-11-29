import assert from "node:assert/strict";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { KanbanSearchResults } from "../src/client/KanbanSearchResults.tsx";
import { KanbanSessionPreview } from "../src/client/KanbanSessionPreview.tsx";

const hooks = vi.hoisted(() => ({
	states: [] as unknown[],
	cursor: 0,
	jsx: vi.fn((type: unknown, props: unknown) => ({ type, props })),
}));

vi.mock("react", () => ({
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
	hooks.cursor = 0;
	hooks.jsx.mockClear();
});

describe("KanbanSearchResults UI", () => {
	test("toggles Matching messages collapse and individual match excerpt expansion", () => {
		const render = () => {
			hooks.cursor = 0;
			hooks.jsx.mockClear();
			return KanbanSearchResults({
				hits: [{ session, lane: "review", snippet: "first\n  line\tmatch" }],
				query: "match",
				focusedId: sessionId,
				matches: {
					loading: false,
					loadingMore: false,
					hasMore: true,
					onLoadMore: vi.fn(),
					items: [
						{
							seq: 7,
							type: "assistant/message",
							time: 1_700_000_000_000,
							snippet: "line one\n  line two match",
						},
					],
				},
				preview: null,
				onFocus: vi.fn(),
				onOpen: vi.fn(),
			});
		};

		render();
		expect(hasElementWithClass("dsh-kanban-preview-loading")).toBe(true);
		expect(hasElementWithClass("dsh-kanban-preview-matches-list")).toBe(true);
		expect(
			findButton("dsh-kanban-preview-matches-toggle")["aria-expanded"],
		).toBe(true);

		const matchButton = findButton("dsh-kanban-preview-match ");
		expect(matchButton["aria-expanded"]).toBe(false);
		assert(matchButton.onClick);
		matchButton.onClick({} as never);

		render();
		expect(
			findButton("dsh-kanban-preview-match is-expanded")["aria-expanded"],
		).toBe(true);
		expect(
			hasElementWithClass("dsh-kanban-preview-match-snippet is-expanded"),
		).toBe(true);

		const toggleButton = findButton("dsh-kanban-preview-matches-toggle");
		assert(toggleButton.onClick);
		toggleButton.onClick({} as never);

		render();
		expect(
			findButton("dsh-kanban-preview-matches-toggle")["aria-expanded"],
		).toBe(false);
		expect(hasElementWithClass("dsh-kanban-preview-matches-list")).toBe(false);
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
			onClear,
		});
		expect(hasElementWithClass("dsh-kanban-results-empty")).toBe(true);
		const clearButton = findButton("dsh-kanban-btn-prepare");
		assert(clearButton.onClick);
		clearButton.onClick({} as never);
		expect(onClear).toHaveBeenCalledOnce();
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
			{ variant: "embedded", phase: "active", hero: false },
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
