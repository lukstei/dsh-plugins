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
import { KanbanSearchViewStore } from "../src/client/search-state.ts";
import { useKanban } from "../src/client/use-kanban.ts";
import { DONE_LANE_VISIBLE_LIMIT } from "../src/types.ts";

const ui = vi.hoisted(() => ({
	jsx: vi.fn((_type: unknown, _props: unknown) => null),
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
	useEffect: () => {},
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
vi.mock("../src/client/use-kanban.ts", () => ({
	useKanban: vi.fn(),
	useStore: (store: KanbanPaneInjected["sessionsList"]) => store.getSnapshot(),
}));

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

beforeEach(() => ui.jsx.mockClear());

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

test("caps the Done lane of the board at the visible limit", () => {
	const sessions = doneSessions(DONE_LANE_VISIBLE_LIMIT + 5);
	const list: SessionListState = {
		ids: sessions.map((session) => session.id),
		byId: Object.fromEntries(sessions.map((session) => [session.id, session])),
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
	const props: KanbanPaneInjected = {
		sessionsList: { getSnapshot: () => list, subscribe: () => () => {} },
		workspacesList: {
			getSnapshot: () => workspaces,
			subscribe: () => () => {},
		},
		sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} },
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
	};
	vi.mocked(useKanban).mockReturnValue({
		activeSessionId: undefined,
		workspaces: [],
		workspaceCounts: new Map(),
		totalCounts: { running: 0, inReview: 0, recentInReview: 0, alerts: 0 },
		sidebarSessions: [],
		liveSessionIds: new Set(),
		workspaceGroups: [],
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
	const doneSection = section[1] as ComponentProps<typeof KanbanSection>;
	expect(doneSection.sessions).toHaveLength(DONE_LANE_VISIBLE_LIMIT + 5);
	expect(doneSection.visibleLimit).toBe(DONE_LANE_VISIBLE_LIMIT);
});
