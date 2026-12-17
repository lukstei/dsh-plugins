import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

const ui = vi.hoisted(() => ({
	open: false,
	setOpen: vi.fn(),
	jsx: vi.fn((_type: unknown, _props: unknown) => null),
	renderSlot: vi.fn((name: string, props: { state?: string }) => ({
		type: name,
		props,
	})),
	sessionsState: {
		byId: {} as Record<string, SessionSummary>,
		projectionsBySession: {},
	},
	sessionState: {
		pendingSubmissions: [],
		running: false,
		blank: false,
		awaitingFirstTurn: false,
		promptAttempted: false,
		openState: "open",
	},
	statusState: new Map<
		string,
		{ running?: boolean; pendingInteraction?: { kind: string } }
	>(),
	conversationState: {
		activeTargets: new Set(),
	},
	inputState: {
		phase: "plain",
		draft: "",
		draftRev: 0,
		attachmentIds: [],
	},
}));

vi.mock("react", () => ({
	Component: class {},
	createContext: () => ({ Provider: () => null }),
	useContext: () => ({
		placement: "stacked",
		SessionProvider: "SessionProvider",
		renderOverlay: () => null,
		setRefocusOnClose: () => {},
	}),
	useMemo: (factory: () => unknown) => factory(),
	useRef: (val: unknown) => ({ current: val }),
	useState: (initial: unknown) => [
		typeof initial === "boolean" ? ui.open : initial,
		ui.setOpen,
	],
	useEffect: () => {},
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (...args: unknown[]) => {
		ui.jsx(args[0], args[1]);
		return { type: args[0], props: args[1] };
	},
	Fragment: Symbol.for("react.fragment"),
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "Button",
	CodeBlock: "CodeBlock",
	IconChevronDownOutlineRegular: "IconChevronDownOutlineRegular",
	IconChevronLeftOutlineRegular: "IconChevronLeftOutlineRegular",
	IconCloseOutlineRegular: "IconCloseOutlineRegular",
	IconCompareSplitOutlineRegular: "IconCompareSplitOutlineRegular",
	IconDeliverDocRegular: "IconDeliverDocRegular",
	IconFullscreenOutlineRegular: "IconFullscreenOutlineRegular",
	IconRightUpOutlineRegular: "IconRightUpOutlineRegular",
	languageForPath: vi.fn(),
	MarkdownText: "MarkdownText",
	Menu: "Menu",
	PathLabel: "PathLabel",
	StateDot: "StateDot",
	Tag: "Tag",
	Tooltip: "Tooltip",
}));

import { SessionPaneContent } from "../src/client/SessionTabs.tsx";
import { SessionSubagentPill } from "../src/client/SubagentPill.tsx";

describe("Toolbar Subagent Indicator and Dropdown", () => {
	const parentId = "parent-session" as SessionId;

	const createSummary = (
		partial: Partial<SessionSummary> &
			Pick<SessionSummary, "id" | "displayTitle">,
	): SessionSummary => ({
		running: false,
		blank: false,
		updatedAt: 100,
		retainedBy: {},
		...partial,
	});

	const subagent1 = createSummary({
		id: "sub-1" as SessionId,
		parentId,
		origin: "subagent",
		displayTitle: "Crawler Subagent",
		running: true,
	});
	const subagent2 = createSummary({
		id: "sub-2" as SessionId,
		parentId,
		origin: "subagent",
		displayTitle: "Analyzer Subagent",
		running: false,
	});

	beforeEach(() => {
		vi.restoreAllMocks();
		sessionTabsStore.clear();
		ui.open = false;
		ui.sessionsState.byId = {};
		ui.jsx.mockClear();
		ui.renderSlot.mockClear();
		ui.statusState = new Map();
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() =>
				({
					retain: () => ({ release: () => {} }),
					list: { getSnapshot: () => ({ byId: {} }) },
				}) as never,
			() => "session-tabs",
		);
		sessionTabsStore.select(parentId);
	});

	const renderOverlayPane = () =>
		SessionPaneContent({
			sessionId: parentId,
			useSession: ((selector: (s: typeof ui.sessionState) => unknown) =>
				selector(ui.sessionState)) as never,
			useInput: ((selector: (i: typeof ui.inputState) => unknown) =>
				selector(ui.inputState)) as never,
			useConversation: ((
				selector: (c: typeof ui.conversationState) => unknown,
			) => selector(ui.conversationState)) as never,
			useSessions: ((selector: (s: typeof ui.sessionsState) => unknown) =>
				selector(ui.sessionsState)) as never,
			useSessionStatus: ((selector: (s: typeof ui.statusState) => unknown) =>
				selector(ui.statusState)) as never,
			useWorkspaces: ((selector: (s: { items: [] }) => unknown) =>
				selector({ items: [] })) as never,
			renderSlot: ui.renderSlot,
			renderFactorySlot: () => null,
			SessionProvider: () => null,
		} as never);

	const renderPane = () =>
		SessionSubagentPill({
			sessionId: parentId,
			useSessions: ((selector: (s: typeof ui.sessionsState) => unknown) =>
				selector(ui.sessionsState)) as never,
			useSessionStatus: ((selector: (s: typeof ui.statusState) => unknown) =>
				selector(ui.statusState)) as never,
			renderSlot: ui.renderSlot,
		} as never);

	it("does not render subagent menu when session has no subagents", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
		};

		renderPane();

		const menuCalls = ui.jsx.mock.calls.filter(([type]) => type === "Menu");
		expect(menuCalls.length).toBe(0);
	});

	it("renders the subagent menu in the toolbar while a subagent is running", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-1": subagent1,
		};

		renderPane();

		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		expect(menuCall).toBeDefined();
		if (!menuCall) throw new Error("menuCall is missing");
		const menuProps = menuCall[1] as {
			className?: string;
			open: boolean;
			align: string;
			items: Array<{ id: string }>;
		};
		expect(menuProps.className).toBe("dsh-tabs-subagent-menu");
		expect(menuProps.align).toBe("end");
		expect(menuProps.items).toHaveLength(1);
		expect(menuProps.items[0].id).toBe("sub-1");
		const trigger = ui.jsx.mock.calls.find(([, props]) =>
			(props as { className?: string }).className?.includes(
				"dsh-tabs-subagent-pill",
			),
		);
		expect(trigger).toMatchObject([
			"Button",
			{
				variant: "ghost",
				size: "sm",
				"aria-haspopup": "menu",
				"aria-expanded": false,
			},
		]);
		// the marker is what makes the pill's own geometry and ink beat the
		// host Button's rules regardless of stylesheet order
		if (!trigger) throw new Error("trigger is missing");
		expect((trigger[1] as { className?: string }).className).toBe(
			"dsh-tabs-subagent-pill dsh-pin",
		);

		const stateDotCalls = ui.renderSlot.mock.calls.filter(
			([name]) => name === "sessionTabs.subagent.status",
		);
		expect(
			stateDotCalls.some(
				([, props]) => (props as { state?: string })?.state === "active",
			),
		).toBe(true);
	});

	it("keeps subagent indicator visible with 'warning' status (orange) and label '1 subagent' after subagents finish", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-2": subagent2, // running: false
		};

		renderPane();

		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		expect(menuCall).toBeDefined();
		if (!menuCall) throw new Error("menuCall is missing");
		const menuProps = menuCall[1] as {
			items: Array<{ id: string; icon: { props: { state?: string } } }>;
			anchor: {
				props: {
					children: Array<{
						props: { children?: unknown; state?: string };
					}>;
				};
			};
		};
		expect(menuProps.items).toHaveLength(1);
		expect(menuProps.items[0].id).toBe("sub-2");
		expect(menuProps.items[0].icon.props.state).toBe("review");

		const textSpan = menuProps.anchor.props.children.find(
			(child) => child.props.children === "1 subagent",
		);
		expect(textSpan).toBeDefined();

		// Pill should show warning dot (orange)
		const stateDotCalls = ui.renderSlot.mock.calls.filter(
			([name]) => name === "sessionTabs.subagent.status",
		);
		expect(
			stateDotCalls.some(
				([, props]) => (props as { state?: string })?.state === "review",
			),
		).toBe(true);
	});

	it("opens the selected subagent session as an overlay when clicked from dropdown", () => {
		const overlaySpy = vi
			.spyOn(sessionTabsStore, "open")
			.mockImplementation(() => {});
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-1": subagent1,
			"sub-2": subagent2,
		};

		renderPane();

		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		expect(menuCall).toBeDefined();
		if (!menuCall) throw new Error("menuCall is missing");
		const menuProps = menuCall[1] as {
			onSelect: (id: string) => void;
			items: Array<{ id: string }>;
		};
		expect(menuProps.items).toHaveLength(2);

		menuProps.onSelect("sub-2");
		// a toolbar pick starts over instead of stacking
		expect(overlaySpy).toHaveBeenCalledWith(parentId, {
			kind: "session",
			target: "sub-2",
		});
	});

	it("renders a Subagent badge in the overlay tab for subagent overlays", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-2": subagent2,
		};
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() =>
				({
					retain: () => ({ release: () => {} }),
					list: { getSnapshot: () => ({ byId: {} }) },
				}) as never,
			() => "session-tabs",
		);
		sessionTabsStore.open(
			parentId,
			{
				kind: "session",
				target: "sub-2" as SessionId,
				title: "Analyzer Subagent",
			},
			{ stack: true },
		);
		renderOverlayPane();

		const wrapperCall = ui.jsx.mock.calls.find(
			([type, props]) =>
				type === "div" &&
				typeof (props as { className?: string })?.className === "string" &&
				(props as { className: string }).className.includes(
					"dsh-tabs-pane-wrapper",
				),
		);
		expect(wrapperCall?.[1]).toMatchObject({
			"data-overlay-kind": "subagent",
		});
		expect(
			(wrapperCall as [unknown, { className: string }])[1].className,
		).toContain("is-warn");
		expect(
			(wrapperCall as [unknown, { className: string }])[1].className,
		).toContain("has-overlay");

		const tagCall = ui.jsx.mock.calls.find(([type]) => type === "Tag");
		expect(tagCall?.[1]).toMatchObject({
			tone: "warning",
			children: "Subagent",
		});
	});

	it("renders regular session title without 'Subagent:' prefix for non-subagent session overlays, even if title starts with 'Subagent: '", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"task-99": createSummary({
				id: "task-99" as SessionId,
				displayTitle: "Subagent: Design Document Review",
			}),
		};
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() =>
				({
					retain: () => ({ release: () => {} }),
					list: { getSnapshot: () => ({ byId: {} }) },
				}) as never,
			() => "session-tabs",
		);
		sessionTabsStore.open(
			parentId,
			{
				kind: "session",
				target: "task-99" as SessionId,
				title: "Subagent: Design Document Review",
			},
			{ stack: true },
		);
		renderOverlayPane();

		const tagCall = ui.jsx.mock.calls.find(([type]) => type === "Tag");
		expect(tagCall?.[1]).toMatchObject({
			tone: "warning",
			children: "Session",
		});

		const wrapperCall = ui.jsx.mock.calls.find(
			([type, props]) =>
				type === "div" &&
				typeof (props as { className?: string })?.className === "string" &&
				(props as { className: string }).className.includes(
					"dsh-tabs-pane-wrapper",
				),
		);
		expect(wrapperCall?.[1]).toMatchObject({
			"data-overlay-kind": "session",
		});
		expect(
			(wrapperCall as [unknown, { className: string }])[1].className,
		).toContain("is-warn");
	});

	it("keeps the send button blue when a file window covers the session window", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"task-99": createSummary({
				id: "task-99" as SessionId,
				displayTitle: "Design Document Review",
			}),
		};
		sessionTabsStore.open(
			parentId,
			{
				kind: "session",
				target: "task-99" as SessionId,
				title: "Design Document Review",
			},
			{ stack: true },
		);
		sessionTabsStore.open(
			parentId,
			{
				kind: "file",
				address: `dsh-resource://file/session/${parentId}/README.md`,
				ownerSessionId: parentId,
				path: "README.md",
			},
			{ stack: true },
		);
		renderOverlayPane();

		const wrapperCall = ui.jsx.mock.calls.find(
			([type, props]) =>
				type === "div" &&
				typeof (props as { className?: string })?.className === "string" &&
				(props as { className: string }).className.includes(
					"dsh-tabs-pane-wrapper",
				),
		);
		expect(wrapperCall?.[1]).toMatchObject({ "data-overlay-kind": "file" });
		expect(
			(wrapperCall as [unknown, { className: string }])[1].className,
		).not.toContain("is-warn");
	});

	it("does not warn on a regular session with no window", () => {
		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
		};
		renderOverlayPane();

		const wrapperCall = ui.jsx.mock.calls.find(
			([type, props]) =>
				type === "div" &&
				typeof (props as { className?: string })?.className === "string" &&
				(props as { className: string }).className.includes(
					"dsh-tabs-pane-wrapper",
				),
		);
		expect(wrapperCall).toBeDefined();
		expect(
			(wrapperCall as [unknown, { className: string }])[1].className,
		).not.toContain("is-warn");
	});

	it("identifies running subagents through useSessionStatus even when SessionSummary.running is false", () => {
		const coldSummary = createSummary({
			id: "sub-cold" as SessionId,
			parentId,
			origin: "subagent",
			displayTitle: "Background Worker",
			running: false,
		});

		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-cold": coldSummary,
		};
		ui.statusState.set("sub-cold", { running: true });

		renderPane();

		const stateDotCalls = ui.renderSlot.mock.calls.filter(
			([name]) => name === "sessionTabs.subagent.status",
		);
		expect(
			stateDotCalls.some(
				([, props]) => (props as { state?: string })?.state === "active",
			),
		).toBe(true);

		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		expect(menuCall).toBeDefined();
		if (!menuCall) throw new Error("menuCall is missing");
		const menuProps = menuCall[1] as {
			items: Array<{
				id: string;
				label: { props: { children: Array<{ props: { children: string } }> } };
			}>;
		};
		expect(menuProps.items).toHaveLength(1);
		expect(menuProps.items[0].id).toBe("sub-cold");
	});

	it("recognizes completed subagent through useSessionStatus even when SessionSummary.running is true", () => {
		const warmSummary = createSummary({
			id: "sub-warm" as SessionId,
			parentId,
			origin: "subagent",
			displayTitle: "Completed Worker",
			running: true,
		});

		ui.sessionsState.byId = {
			[parentId]: createSummary({
				id: parentId,
				displayTitle: "Parent Task",
			}),
			"sub-warm": warmSummary,
		};
		ui.statusState.set("sub-warm", { running: false });

		renderPane();

		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		expect(menuCall).toBeDefined();
		if (!menuCall) throw new Error("menuCall is missing");
		const menuProps = menuCall[1] as {
			items: Array<{
				id: string;
				icon: { props: { state?: string } };
				label: {
					props: {
						children: Array<{
							props: { className?: string; children?: unknown };
						}>;
					};
				};
			}>;
		};
		expect(menuProps.items).toHaveLength(1);
		expect(menuProps.items[0].id).toBe("sub-warm");
		expect(menuProps.items[0].icon.props.state).toBe("review");

		const statusSpan = menuProps.items[0].label.props.children.find(
			(child) => child.props.className === "dsh-tabs-subagent-menu-status",
		);
		expect(statusSpan?.props.children).toBe("Finished");

		const stateDotCalls = ui.renderSlot.mock.calls.filter(
			([name]) => name === "sessionTabs.subagent.status",
		);
		expect(
			stateDotCalls.every(
				([, props]) => (props as { state?: string })?.state !== "active",
			),
		).toBe(true);
		expect(
			stateDotCalls.some(
				([, props]) => (props as { state?: string })?.state === "review",
			),
		).toBe(true);
	});

	const dotStates = () => {
		const menuCall = ui.jsx.mock.calls.find(([type]) => type === "Menu");
		if (!menuCall) throw new Error("menuCall is missing");
		const { items } = menuCall[1] as {
			items: Array<{ id: string; icon: { props: { state: string } } }>;
		};
		// rows render their dots first, the pill's own dot comes last
		const pill = ui.renderSlot.mock.calls.at(-1)?.[1].state;
		return {
			pill,
			rows: Object.fromEntries(
				items.map((item) => [item.id, item.icon.props.state]),
			),
		};
	};

	it("turns the pill and the asking row red while one subagent waits for the user", () => {
		ui.sessionsState.byId = { "sub-1": subagent1, "sub-2": subagent2 };
		ui.statusState.set("sub-2", {
			running: true,
			pendingInteraction: { kind: "approval" },
		});

		renderPane();

		expect(dotStates()).toEqual({
			pill: "alert",
			rows: { "sub-1": "active", "sub-2": "alert" },
		});
	});

	it("turns red when a nested subagent waits for the user", () => {
		ui.sessionsState.byId = {
			"sub-1": subagent1,
			nested: createSummary({
				id: "nested" as SessionId,
				parentId: subagent1.id,
				origin: "subagent",
				displayTitle: "Nested Worker",
			}),
		};
		ui.statusState.set("nested", {
			pendingInteraction: { kind: "question" },
		});

		renderPane();

		expect(dotStates()).toEqual({ pill: "alert", rows: { "sub-1": "alert" } });
	});

	it("stays out of red for a pending plan review", () => {
		ui.sessionsState.byId = { "sub-1": subagent1 };
		ui.statusState.set("sub-1", {
			running: true,
			pendingInteraction: { kind: "plan-review" },
		});

		renderPane();

		expect(dotStates()).toEqual({
			pill: "active",
			rows: { "sub-1": "active" },
		});
	});
});
