import assert from "node:assert/strict";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceSnapshot,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentProps, MouseEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CloseSessionButton } from "../src/client/CloseSessionButton.tsx";
import { InFlightSidebar } from "../src/client/InFlightSidebar.tsx";
import { KanbanSearchViewStore } from "../src/client/search-state.ts";
import { deriveKanbanBoard } from "../src/client/store.ts";
import { useKanban } from "../src/client/use-kanban.ts";

const ui = vi.hoisted(() => ({
	jsx: vi.fn((_type: unknown, _props: unknown) => null),
	effects: [] as Array<() => unknown>,
}));

vi.mock("react", () => ({
	useState: (initial: unknown) => [
		typeof initial === "function" ? initial() : initial,
		vi.fn(),
	],
	useEffect: (effect: () => unknown) => {
		ui.effects.push(effect);
	},
	useMemo: (factory: () => unknown) => factory(),
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (...args: unknown[]) => {
		if (args[0] === CloseSessionButton) {
			// edge case: JSX test instrumentation receives untyped props at its boundary
			return CloseSessionButton(
				args[1] as Parameters<typeof CloseSessionButton>[0],
			);
		}
		ui.jsx(args[0], args[1]);
		return { type: args[0], props: args[1] };
	},
	Fragment: Symbol.for("react.fragment"),
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Menu: "Menu",
	IconCloseOutlineRegular: "IconCloseOutlineRegular",
	Tooltip: "Tooltip",
	IconFullscreenOutlineRegular: "IconFullscreenOutlineRegular",
	IconRefreshOutlineRegular: "IconRefreshOutlineRegular",
}));

vi.mock("../src/client/use-kanban.ts", () => ({
	useKanban: vi.fn(),
}));

const now = 1_000_000_000;
const activeId = "s-active" as SessionId;
const doneId = "s-done" as SessionId;
const doneOpened = new Map([[doneId, Number.MAX_SAFE_INTEGER]]);

const sActive: SessionSummary = {
	id: activeId,
	displayTitle: "Task active",
	running: true,
	blank: false,
	updatedAt: 1000,
	retainedBy: {},
	projectionValues: {
		kanban: { links: [], sessionId: activeId, createdAt: now },
	},
};
const sDone: SessionSummary = {
	id: doneId,
	displayTitle: "Task done",
	running: false,
	blank: false,
	updatedAt: 1000,
	retainedBy: {},
	projectionValues: {
		kanban: {
			links: [],
			sessionId: doneId,
			createdAt: now - 1000,
			doneAt: now,
		},
	},
};

const list = {
	ids: [activeId, doneId],
	byId: { [activeId]: sActive, [doneId]: sDone },
	phase: "ready" as const,
	projectionsBySession: {},
};
const workspaces: WorkspaceSnapshot = {
	items: [
		{
			workspaceId: "ws-1" as WorkspaceId,
			defaultEnvironmentId:
				"env-local" as WorkspaceView["defaultEnvironmentId"],
			path: "/repo",
			title: "Repo",
			sessionIds: [activeId, doneId],
			createdAt: "2026-01-01",
			updatedAt: "2026-01-01",
		},
	],
	archivedSessionIds: [],
	pinnedSessionIds: [],
	state: "idle",
	phase: "ready",
	error: null,
};
const status = new Map<SessionId, never>();
const selectSession = vi.fn();
const reopenSession = vi.fn();

const closeSession = vi.fn();
let shownId: SessionId | undefined = doneId;
const navigation = {
	getSnapshot: () => ({ selectedId: shownId, native: false }),
	subscribe: () => () => {},
	select: vi.fn(),
	close: closeSession,
	opened: { getSnapshot: () => doneOpened, subscribe: () => () => {} },
};
let workspaceOnScreen = true;
const isWorkspaceOnScreen = () => workspaceOnScreen;

/** Run the sidebar's effects against a stub window and hand back its keydown listener. */
const hotkeyListener = () => {
	const listeners: Array<(event: KeyboardEvent) => void> = [];
	vi.stubGlobal("window", {
		addEventListener: (_type: string, listener: (typeof listeners)[number]) =>
			listeners.push(listener),
		removeEventListener: () => {},
	});
	vi.stubGlobal("navigator", { userAgent: "Mac" });
	vi.stubGlobal("setInterval", () => 0);
	for (const effect of ui.effects) effect();
	vi.unstubAllGlobals();
	vi.stubGlobal("navigator", { userAgent: "Mac" });
	return listeners[0];
};
const cmdArrow = (key: string) =>
	({
		key,
		metaKey: true,
		preventDefault: () => {},
	}) as unknown as KeyboardEvent;

const renderSidebar = (wide: boolean, items = workspaces.items) => {
	vi.mocked(useKanban).mockReturnValue(
		deriveKanbanBoard(list, items, status, now, doneOpened),
	);
	return InFlightSidebar({
		wide,
		collapsed: !wide,
		expandSidebar: () => {},
		sessionsList: { getSnapshot: () => list, subscribe: () => () => {} },
		workspacesList: {
			getSnapshot: () => workspaces,
			subscribe: () => () => {},
		},
		sessionStatus: { getSnapshot: () => status, subscribe: () => () => {} },
		selectSession,
		selectPanel: () => {},
		searchSessions: async () => ({
			ok: true,
			value: { items: [], hasMore: false, complete: true },
		}),
		searchSessionEvents: async () => ({
			ok: true,
			value: { items: [], complete: true },
		}),
		searchResultLimit: 20,
		searchViewStore: new KanbanSearchViewStore(),
		startTask: async () => {},
		prepareTask: async () => {},
		startPreparedTask: async () => {},
		markDone: async () => {},
		reopen: async (id: SessionId) => {
			reopenSession(id);
		},
		deleteSession: async () => {},
		holdSession: async () => {},
		unholdSession: async () => {},
		pinSession: async () => {},
		unpinSession: async () => {},
		navigation,
		isWorkspaceOnScreen,
	});
};

const buttons = () =>
	ui.jsx.mock.calls
		.filter(
			([type, props]) =>
				type === "button" && typeof props === "object" && props !== null,
		)
		.map(([, props]) => props as ComponentProps<"button">);

describe("InFlightSidebar opened tabs", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		shownId = doneId;
		workspaceOnScreen = true;
		ui.effects.length = 0;
		ui.jsx.mockClear();
	});

	it("lists a closed pane session with a Done label in the expanded sidebar", () => {
		renderSidebar(true);

		const card = buttons().find(
			(button) =>
				button.className === "dsh-inflight-card-main" &&
				button["aria-label"] === "Task done (Done)",
		);
		assert(card);
		expect(card["aria-label"]).toBe("Task done (Done)");
	});

	it("selects on click and closes from the row's toggle", () => {
		renderSidebar(true);

		const card = buttons().find(
			(button) =>
				button.className === "dsh-inflight-card-main" &&
				button["aria-label"] === "Task done (Done)",
		);
		assert(card?.onClick);
		card.onClick({} as MouseEvent<HTMLButtonElement>);
		expect(selectSession).toHaveBeenCalledWith(doneId);
		expect(card.onDoubleClick).toBeUndefined();

		const close = buttons().find(
			(button) => button["aria-label"] === "Close Task done",
		);
		assert(close?.onClick);
		close.onClick({
			stopPropagation: () => {},
		} as unknown as MouseEvent<HTMLButtonElement>);
		expect(closeSession).toHaveBeenCalledWith(doneId);
	});

	it("keeps the close toggle once the session is no longer shown", () => {
		shownId = undefined;
		renderSidebar(true);

		expect(
			buttons().some((button) => button["aria-label"] === "Close Task done"),
		).toBe(true);
	});

	it("moves along the rows with Cmd+arrows while the workspace is on screen", () => {
		renderSidebar(true);
		const onKeyDown = hotkeyListener();

		onKeyDown(cmdArrow("ArrowUp"));
		expect(navigation.select).toHaveBeenLastCalledWith(activeId);

		workspaceOnScreen = false;
		navigation.select.mockClear();
		onKeyDown(cmdArrow("ArrowDown"));
		expect(navigation.select).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it("steps past a session that two workspaces list", () => {
		shownId = activeId;
		renderSidebar(true, [
			{ ...workspaces.items[0], sessionIds: [activeId] },
			{
				...workspaces.items[0],
				workspaceId: "ws-2" as WorkspaceId,
				sessionIds: [activeId, doneId],
			},
		]);

		hotkeyListener()(cmdArrow("ArrowDown"));

		expect(navigation.select).toHaveBeenLastCalledWith(doneId);
		vi.unstubAllGlobals();
	});

	it("offers reopen instead of done and hold actions on a Done row", () => {
		renderSidebar(true);

		// The running row labels its actions "Session is in progress"; the Done row must not offer done/hold at all.
		expect(
			buttons().filter(
				(button) =>
					button["aria-label"] === "Mark task done" ||
					button["aria-label"] === "Put on hold",
			),
		).toHaveLength(0);
		expect(
			buttons().filter(
				(button) => button["aria-label"] === "Session is in progress",
			),
		).toHaveLength(2);

		const reopen = buttons().find(
			(button) => button["aria-label"] === "Reopen task",
		);
		assert(reopen?.onClick);
		reopen.onClick({
			stopPropagation: () => {},
		} as unknown as MouseEvent<HTMLButtonElement>);

		expect(reopenSession).toHaveBeenCalledWith(doneId);
	});

	it("lists a closed pane session in the collapsed rail", () => {
		renderSidebar(false);

		const rail = buttons().find(
			(button) => button["aria-label"] === "Task done (Done)",
		);
		assert(rail);
		expect(rail.className).toContain("dsh-inflight-rail-session-dot");
	});

	it("renders 'New Session' fallback for a blank session whose displayTitle matches workspace", () => {
		const blankId = "s-blank" as SessionId;
		const sBlank: SessionSummary = {
			id: blankId,
			displayTitle: "Repo",
			cwd: "/repo",
			running: false,
			blank: true,
			updatedAt: 1000,
			retainedBy: {},
			projectionValues: {
				kanban: { links: [], sessionId: blankId, createdAt: now },
			},
		};
		const customList = {
			ids: [blankId],
			byId: { [blankId]: sBlank },
			phase: "ready" as const,
			projectionsBySession: {},
		};
		const customWorkspaces: WorkspaceSnapshot = {
			...workspaces,
			items: [
				{
					...workspaces.items[0],
					sessionIds: [blankId],
				},
			],
		};
		vi.mocked(useKanban).mockReturnValue(
			deriveKanbanBoard(
				customList,
				customWorkspaces.items,
				status,
				now,
				new Map([[blankId, now]]),
			),
		);

		InFlightSidebar({
			wide: true,
			collapsed: false,
			expandSidebar: () => {},
			sessionsList: {
				getSnapshot: () => customList,
				subscribe: () => () => {},
			},
			workspacesList: {
				getSnapshot: () => customWorkspaces,
				subscribe: () => () => {},
			},
			sessionStatus: { getSnapshot: () => status, subscribe: () => () => {} },
			selectSession,
			selectPanel: () => {},
			searchSessions: async () => ({
				ok: true,
				value: { items: [], hasMore: false, complete: true },
			}),
			searchSessionEvents: async () => ({
				ok: true,
				value: { items: [], complete: true },
			}),
			searchResultLimit: 20,
			searchViewStore: new KanbanSearchViewStore(),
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
			navigation,
			isWorkspaceOnScreen,
		});

		const card = buttons().find(
			(button) =>
				button.className === "dsh-inflight-card-main" &&
				button["aria-label"]?.startsWith("New Session"),
		);
		assert(card);
		expect(card["aria-label"]).toBe("New Session (On Hold)");
	});
});
