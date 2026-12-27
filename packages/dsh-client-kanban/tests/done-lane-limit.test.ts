import assert from "node:assert/strict";
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { KanbanCard } from "../src/client/KanbanCard.tsx";
import {
	KanbanPane,
	type KanbanPaneInjected,
} from "../src/client/KanbanPane.tsx";
import { KanbanSection } from "../src/client/KanbanSection.tsx";
import { SessionLinks } from "../src/client/SessionLinks.tsx";
import { KanbanSearchViewStore } from "../src/client/search-state.ts";
import { createKanbanBoardStore, useKanban } from "../src/client/use-kanban.ts";
import { DONE_LANE_VISIBLE_LIMIT } from "../src/types.ts";

const ui = vi.hoisted(() => ({
	jsx: vi.fn((_type: unknown, _props: unknown) => null),
	effect: vi.fn((_effect: () => unknown) => {}),
}));
vi.mock("react", () => ({
	useState: <T>(
		initial?: T | (() => T),
	): [T | undefined, Dispatch<SetStateAction<T | undefined>>] => {
		const isInitializer = (value: typeof initial): value is () => T =>
			typeof value === "function";
		return [
			isInitializer(initial) ? initial() : initial,
			vi.fn<Dispatch<SetStateAction<T | undefined>>>(),
		];
	},
	useEffect: ui.effect,
	useMemo: (compute: () => unknown) => compute(),
	useCallback: (callback: unknown) => callback,
	useRef: (current: unknown) => ({ current }),
}));
vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: ui.jsx,
	Fragment: Symbol.for("react.fragment"),
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Menu: "Menu",
}));
vi.mock("../src/client/use-kanban.ts", () => {
	const useKanban = vi.fn();
	return {
		useKanban,
		createKanbanBoardStore: () => ({
			getSnapshot: () => useKanban(),
			subscribe: () => () => {},
		}),
		useStore: (store: KanbanPaneInjected["sessionsList"]) =>
			store.getSnapshot(),
	};
});

function doneSession(index: number): SessionSummary {
	const id = `done-${index}` as SessionId;
	return {
		id,
		displayTitle: `Task ${index}`,
		running: false,
		blank: false,
		updatedAt: 10_000 - index,
		retainedBy: {},
		projectionValues: {
			kanban: { sessionId: id, createdAt: 0, doneAt: 1, links: [] },
		},
	};
}

function doneSessions(count: number): SessionSummary[] {
	return Array.from({ length: count }, (_, index) => doneSession(index));
}

function renderSection(
	sessions: readonly SessionSummary[],
	visibleLimit?: number,
) {
	KanbanSection({
		lane: "done",
		title: "Done",
		sessions,
		visibleLimit,
		onSelect: () => {},
		onOpenLink: () => {},
		onDropSession: () => {},
	});
}

function elementOf(className: string): ComponentProps<"div"> {
	const call = ui.jsx.mock.calls.find(
		([, props]) => (props as { className?: string }).className === className,
	);
	assert(call);
	return call[1] as ComponentProps<"div">;
}

beforeEach(() => vi.clearAllMocks());

test("mounts only the Done lane limit and keeps the full header count", () => {
	const sessions = doneSessions(DONE_LANE_VISIBLE_LIMIT + 5);
	renderSection(sessions, DONE_LANE_VISIBLE_LIMIT);

	const cards = ui.jsx.mock.calls.filter(([type]) => type === KanbanCard);
	expect(cards).toHaveLength(DONE_LANE_VISIBLE_LIMIT);
	expect((cards[0][1] as ComponentProps<typeof KanbanCard>).session.id).toBe(
		"done-0",
	);
	expect(elementOf("dsh-kanban-pill").children).toBe(sessions.length);
	expect(elementOf("dsh-kanban-hidden-note").children).toEqual([
		"Showing ",
		DONE_LANE_VISIBLE_LIMIT,
		" of ",
		sessions.length,
	]);
});

test("renders a lane within the limit whole, without the note", () => {
	const sessions = doneSessions(DONE_LANE_VISIBLE_LIMIT);
	renderSection(sessions, DONE_LANE_VISIBLE_LIMIT);

	expect(
		ui.jsx.mock.calls.filter(([type]) => type === KanbanCard),
	).toHaveLength(DONE_LANE_VISIBLE_LIMIT);
	expect(
		ui.jsx.mock.calls.some(
			([type, props]) =>
				type === "div" &&
				(props as { className?: string }).className ===
					"dsh-kanban-hidden-note",
		),
	).toBe(false);
});

test("leaves unlimited lanes whole", () => {
	renderSection(doneSessions(DONE_LANE_VISIBLE_LIMIT + 5));

	expect(
		ui.jsx.mock.calls.filter(([type]) => type === KanbanCard),
	).toHaveLength(DONE_LANE_VISIBLE_LIMIT + 5);
});

/** Renders the pane over one Done lane and returns the Done section's props. */
function renderPane(
	sessions: readonly SessionSummary[],
	others: readonly SessionSummary[] = [],
	overrides: Partial<KanbanPaneInjected> = {},
	workspaceItems: WorkspaceSnapshot["items"] = [],
): ComponentProps<typeof KanbanSection> {
	const list: SessionListState = {
		ids: [...sessions, ...others].map((session) => session.id),
		byId: Object.fromEntries(
			[...sessions, ...others].map((session) => [session.id, session]),
		),
		phase: "ready",
		projectionsBySession: {},
	};
	const workspaces: WorkspaceSnapshot = {
		items: workspaceItems,
		archivedSessionIds: [],
		pinnedSessionIds: [],
		state: "idle",
		phase: "ready",
		error: null,
	};
	const sessionsList = { getSnapshot: () => list, subscribe: () => () => {} };
	const workspacesList = {
		getSnapshot: () => workspaces,
		subscribe: () => () => {},
	};
	const sessionStatus = {
		getSnapshot: () => new Map(),
		subscribe: () => () => {},
	};
	const props: KanbanPaneInjected = {
		sessionsList,
		workspacesList,
		boardStore: createKanbanBoardStore(
			sessionsList,
			workspacesList,
			sessionStatus,
		),
		searchResultLimit: 20,
		searchViewStore: new KanbanSearchViewStore(),
		selectPanel: () => {},
		selectSession: () => {},
		openSessionLink: () => {},
		startTask: async () => {},
		prepareTask: async () => {},
		deleteSession: async () => {},
		pinSession: async () => {},
		unpinSession: async () => {},
		startPreparedTask: async () => {},
		holdSession: async () => {},
		unholdSession: async () => {},
		markDone: async () => {},
		reopen: async () => {},
		...overrides,
	};
	vi.mocked(useKanban).mockReturnValue({
		activeSessionId: undefined,
		workspaces: workspaceItems,
		workspaceCounts: new Map(),
		totalCounts: { running: 0, inReview: 0, alerts: 0 },
		sidebarSessions: [],
		liveSessionIds: new Set(),
		workspaceGroups: [],
		activeSubagentParentIds: new Set(),
		getLane: () => "done",
		getAlert: () => undefined,
		partition: () => ({
			todo: [],
			active: [],
			review: [],
			done: sessions,
		}),
	});
	KanbanPane({ ...props, renderPreview: () => null });

	const section = ui.jsx.mock.calls.find(
		([type, sectionProps]) =>
			type === KanbanSection &&
			(sectionProps as ComponentProps<typeof KanbanSection>).lane === "done",
	);
	assert(section);
	return section[1] as ComponentProps<typeof KanbanSection>;
}

test("caps the Done lane of the board at the visible limit", () => {
	const doneSection = renderPane(doneSessions(DONE_LANE_VISIBLE_LIMIT + 5));

	expect(doneSection.sessions).toHaveLength(DONE_LANE_VISIBLE_LIMIT + 5);
	expect(doneSection.visibleLimit).toBe(DONE_LANE_VISIBLE_LIMIT);
});

test("keeps a chain when only a relative outside Done matches the title", () => {
	const [child, unrelated] = doneSessions(2);
	const parent: SessionSummary = {
		...doneSession(9),
		displayTitle: "Alpha",
		projectionValues: { kanban: null },
	};
	const linked: SessionSummary = {
		...child,
		projectionValues: { ...child.projectionValues, handoffParent: parent.id },
	} as SessionSummary;
	const searchViewStore = new KanbanSearchViewStore();
	searchViewStore.set({ query: "alpha" });

	const doneSection = renderPane([linked, unrelated], [parent], {
		searchViewStore,
	});

	expect(doneSection.sessions).toEqual([linked]);
	expect(doneSection.chains).toEqual([[linked, parent]]);
	expect(
		ui.jsx.mock.calls.some(([, props]) =>
			String((props as { children?: unknown }).children).startsWith(
				"No matching titles",
			),
		),
	).toBe(false);
});

test("loads the status of chain members the view does not cover", () => {
	const [child] = doneSessions(1);
	const parent: SessionSummary = { ...doneSession(9), projectionValues: {} };
	const linked = {
		...child,
		projectionValues: { ...child.projectionValues, handoffParent: parent.id },
	} as SessionSummary;
	const fillStatus = vi.fn();
	// edge case: the selected workspace does not hold the parent
	const workspace = {
		workspaceId: "ws",
		path: "/ws",
		sessionIds: [linked.id],
	} as unknown as WorkspaceSnapshot["items"][number];

	renderPane([linked], [parent], { fillStatus }, [workspace]);
	for (const [effect] of ui.effect.mock.calls) {
		// edge case: other pane effects need a DOM
		if (String(effect).includes("fillStatus")) effect();
	}

	expect(fillStatus).toHaveBeenCalledWith([parent.id]);
});

test("limits chains, never cuts one, and marks members from elsewhere", () => {
	const [latest, older, next] = doneSessions(3);
	const stray: SessionSummary = {
		...doneSession(9),
		projectionValues: { kanban: null },
	};
	KanbanSection({
		lane: "done",
		title: "Done",
		sessions: [older, next],
		chains: [[latest, older, stray], [next]],
		getLane: (id) => (id === latest.id ? "review" : "done"),
		expandChains: true,
		visibleLimit: 1,
		onSelect: () => {},
		onOpenLink: () => {},
		onDropSession: () => {},
	});

	const cards = ui.jsx.mock.calls
		.filter(([type]) => type === KanbanCard)
		.map(([, props]) => props as ComponentProps<typeof KanbanCard>);
	expect(cards.map((card) => [card.session.id, card.lane, card.note])).toEqual([
		["done-0", "review", "Review"],
		["done-1", "done", undefined],
		["done-9", "done", "Not on board"],
	]);
	expect(cards[2].onTransition).toBeUndefined();
	expect(elementOf("dsh-kanban-hidden-note").children).toEqual([
		"Showing ",
		1,
		" of ",
		2,
	]);
});

test("claims no board state for a chain member whose status is not loaded", () => {
	const [latest] = doneSessions(1);
	const unloaded: SessionSummary = { ...doneSession(9), projectionValues: {} };
	KanbanSection({
		lane: "done",
		title: "Done",
		sessions: [latest],
		chains: [[latest, unloaded]],
		getLane: (id) => (id === latest.id ? "done" : "todo"),
		expandChains: true,
		onSelect: () => {},
		onOpenLink: () => {},
		onDropSession: () => {},
	});
	const [, card] = ui.jsx.mock.calls
		.filter(([type]) => type === KanbanCard)
		.map(([, props]) => props as ComponentProps<typeof KanbanCard>);
	expect([card.note, card.onTransition]).toEqual([undefined, undefined]);

	ui.jsx.mockClear();
	KanbanCard(card);
	const root = ui.jsx.mock.calls
		.map(([, props]) => props as ComponentProps<"div">)
		.find((props) => props.className?.startsWith("dsh-kanban-card "));
	expect(root?.draggable).toBe(false);
	expect(
		ui.jsx.mock.calls.some(
			([, props]) => (props as { children?: unknown }).children === "On hold",
		),
	).toBe(false);
});

test("folds older chain members until asked, except while filtering", () => {
	const [latest, older] = doneSessions(2);
	const mounted = (expandChains: boolean) => {
		ui.jsx.mockClear();
		KanbanSection({
			lane: "done",
			title: "Done",
			sessions: [latest, older],
			chains: [[latest, older]],
			expandChains,
			onSelect: () => {},
			onOpenLink: () => {},
			onDropSession: () => {},
		});
		return ui.jsx.mock.calls
			.filter(([type]) => type === KanbanCard)
			.map(
				([, props]) => (props as ComponentProps<typeof KanbanCard>).session.id,
			);
	};

	expect(mounted(false)).toEqual([latest.id]);
	expect(elementOf("dsh-kanban-chain-toggle")).toHaveProperty(
		"aria-expanded",
		false,
	);
	expect(mounted(true)).toEqual([latest.id, older.id]);
});

test("groups a chain member note with its links in the footer", () => {
	const linked = {
		...doneSession(2),
		projectionValues: {
			kanban: {
				sessionId: "done-1" as SessionId,
				createdAt: 0,
				doneAt: 1,
				links: [{ label: "PR", url: "https://example.com/pr/1", priority: 0 }],
			},
		},
	};
	KanbanCard({
		session: linked,
		lane: "review",
		note: "Review",
		isSelected: false,
		onSelect: () => {},
		onOpenLink: () => {},
	});
	expect(
		ui.jsx.mock.calls.filter(
			([type, props]) =>
				type === "div" &&
				(props as { className?: string }).className ===
					"dsh-kanban-card-footer-trailing",
		),
	).toHaveLength(1);
	expect(
		ui.jsx.mock.calls.some(
			([type, props]) =>
				type === "span" &&
				(props as { children?: unknown }).children === "Review",
		),
	).toBe(true);
	expect(ui.jsx.mock.calls.some(([type]) => type === SessionLinks)).toBe(true);
});
