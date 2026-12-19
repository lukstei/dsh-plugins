import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { WorkspaceSnapshot } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { SessionActivityDot } from "@lukstei/dsh-util/client/SessionActivityDot.tsx";
import { describe, expect, it, vi } from "vitest";
import { CloseSessionButton } from "../src/client/CloseSessionButton.tsx";
import {
	KanbanPaneStatus,
	KanbanTitleStatus,
} from "../src/client/KanbanPaneStatus.tsx";
import { createKanbanBoardStore } from "../src/client/use-kanban.ts";

const ui = vi.hoisted(() => ({ jsx: vi.fn() }));
vi.mock("react", () => ({
	useCallback: (fn: unknown) => fn,
	useMemo: (fn: () => unknown) => fn(),
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));
vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (type: unknown, props: unknown) => {
		if (type === SessionActivityDot) {
			// edge case: JSX test instrumentation receives untyped props at its boundary
			return SessionActivityDot(
				props as Parameters<typeof SessionActivityDot>[0],
			);
		}
		if (type === KanbanTitleStatus) {
			return KanbanTitleStatus(
				props as Parameters<typeof KanbanTitleStatus>[0],
			);
		}
		ui.jsx(type, props);
		return { type, props };
	},
}));

const sessionId = SessionId("task");
const workspaces: WorkspaceSnapshot = {
	items: [],
	archivedSessionIds: [],
	pinnedSessionIds: [],
	state: "idle",
	phase: "ready",
	error: null,
};
const store = <T>(value: T) => ({
	getSnapshot: () => value,
	subscribe: () => () => {},
});

describe("Kanban pane indicator", () => {
	it.each([
		[true, true, false, false, false, "active", "In Progress"],
		[true, false, false, false, false, "review", "In Review"],
		[true, false, true, false, false, "todo", "To Do"],
		[true, false, false, true, false, "done", "Done"],
		[true, true, false, false, true, "alert", "Permission"],
		[false, true, false, false, false, "active", "In Progress"],
		[false, false, false, false, true, "alert", "Permission"],
		[false, true, false, false, true, "alert", "Permission"],
		[false, false, false, false, false, "todo", "To Do"],
	] as const)(
		"uses the sidebar lane and alert classes (record=%s, running=%s, blank=%s, done=%s, pending=%s)",
		(hasRecord, running, blank, done, pending, state, label) => {
			ui.jsx.mockClear();
			const summary: SessionSummary = {
				id: sessionId,
				displayTitle: "Task",
				running,
				blank,
				updatedAt: 0,
				retainedBy: {},
				projectionValues: {
					kanban: hasRecord
						? {
								sessionId,
								createdAt: 0,
								links: [],
								...(done ? { doneAt: Date.now() } : {}),
							}
						: null,
				},
			};
			const sessions: SessionListState = {
				ids: [sessionId],
				byId: { [sessionId]: summary },
				phase: "ready",
				projectionsBySession: {},
			};
			const statuses: SessionStatusSnapshot = new Map([
				[
					sessionId,
					{
						running,
						completionUnread: false,
						completionFailed: false,
						pendingInteraction: pending
							? { kind: "approval", key: "approval", sessionId }
							: undefined,
					},
				],
			]);
			const sessionsList = store(sessions);
			const boardStore = createKanbanBoardStore(
				sessionsList,
				store(workspaces),
				store(statuses),
			);
			KanbanPaneStatus({
				sessionId,
				sessionsList,
				boardStore,
				navigation: { close: () => {} },
			});
			// a record-less or finished session is not live, so it offers close instead
			if (!hasRecord || blank || done) {
				expect(ui.jsx.mock.calls.at(-1)?.[0]).toBe(CloseSessionButton);
				return;
			}
			expect(ui.jsx.mock.calls.map(([, props]) => props)).toEqual([
				{
					className: `dsh-activity-dot is-${state}`,
					"aria-hidden": "true",
				},
				expect.objectContaining({
					className: "dsh-kanban-pane-status",
					"aria-label": label,
					title: label,
				}),
			]);
		},
	);

	it("offers close on the main title but a Done dot in a window", () => {
		const sessions: SessionListState = {
			ids: [sessionId],
			byId: {
				[sessionId]: {
					id: sessionId,
					displayTitle: "Task",
					running: false,
					blank: false,
					updatedAt: 0,
					retainedBy: {},
					projectionValues: {
						kanban: {
							sessionId,
							createdAt: 0,
							links: [],
							doneAt: Date.now(),
						},
					},
				},
			},
			phase: "ready",
			projectionsBySession: {},
		};
		const sessionsList = store(sessions);
		const boardStore = createKanbanBoardStore(
			sessionsList,
			store(workspaces),
			store(new Map()),
		);
		const props = {
			sessionId,
			sessionsList,
			boardStore,
		};
		ui.jsx.mockClear();
		KanbanPaneStatus({ ...props, navigation: { close: () => {} } });
		expect(ui.jsx.mock.calls.at(-1)?.[0]).toBe(CloseSessionButton);
		ui.jsx.mockClear();
		KanbanTitleStatus(props);
		expect(ui.jsx.mock.calls.at(-1)?.[1]).toMatchObject({
			"aria-label": "Done",
		});
	});

	it("renders To Do when the session has no Kanban record", () => {
		ui.jsx.mockClear();
		const sessions: SessionListState = {
			ids: [],
			byId: {},
			phase: "ready",
			projectionsBySession: {},
		};
		const sessionsList = store(sessions);
		const boardStore = createKanbanBoardStore(
			sessionsList,
			store(workspaces),
			store(new Map()),
		);
		KanbanPaneStatus({
			sessionId,
			sessionsList,
			boardStore,
			navigation: { close: () => {} },
		});
		expect(ui.jsx.mock.calls.at(-1)?.[1]).toMatchObject({
			className: "dsh-kanban-pane-status",
			"aria-label": "To Do",
		});
	});
});
