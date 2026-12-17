import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({
	jsxCalls: [] as Array<[unknown, unknown]>,
	overlayState: new Map<string, unknown>(),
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
	statusState: new Map<string, { running?: boolean }>(),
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
	useState: (initial: unknown) => [initial, vi.fn()],
	useEffect: () => {},
	useSyncExternalStore: (_sub: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (...args: unknown[]) => {
		ui.jsxCalls.push([args[0], args[1]]);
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

vi.mock("../src/client/session-tabs-store.ts", () => ({
	sessionTabsStore: {
		subscribe: () => () => {},
		getSnapshot: () => ({
			selectedId: "host-session-1",
			native: false,
			overlays: ui.overlayState,
			overlayStacks: new Map(
				[...ui.overlayState].map(([id, overlay]) => [id, [overlay]]),
			),
		}),
		closeOverlay: vi.fn(),
	},
}));

import { SessionPaneContent } from "../src/client/SessionTabs.tsx";

describe("SplitPane file overlay tab PathLabel", () => {
	const sessionId = "host-session-1" as SessionId;

	beforeEach(() => {
		vi.clearAllMocks();
		ui.jsxCalls = [];
		ui.overlayState.clear();
		ui.sessionsState.byId = {
			[sessionId]: {
				id: sessionId,
				origin: "user",
				parentId: undefined,
				displayTitle: "Host Session",
				running: false,
				blank: false,
				updatedAt: 100,
				retainedBy: {},
			} as unknown as SessionSummary,
		};
	});

	const renderPane = () =>
		SessionPaneContent({
			sessionId,
			useSession: ((selector: (s: typeof ui.sessionState) => unknown) =>
				selector(ui.sessionState)) as never,
			useInput: ((selector: (s: typeof ui.inputState) => unknown) =>
				selector(ui.inputState)) as never,
			useConversation: ((
				selector: (s: typeof ui.conversationState) => unknown,
			) => selector(ui.conversationState)) as never,
			useSessions: ((selector: (s: typeof ui.sessionsState) => unknown) =>
				selector(ui.sessionsState)) as never,
			useSessionStatus: ((selector: (s: typeof ui.statusState) => unknown) =>
				selector(ui.statusState)) as never,
			useWorkspaces: ((selector: (s: { items: [] }) => unknown) =>
				selector({ items: [] })) as never,
			renderSlot: () => null,
			renderFactorySlot: () => null,
			SessionProvider: ({ children }: { children?: unknown }) =>
				children as never,
		} as never);

	/** The overlay row calls local components lazily, so the harness records them by name. */
	const callsOf = <T>(name: string): Array<{ props: T }> =>
		ui.jsxCalls
			.filter(
				([type]) =>
					typeof type === "function" &&
					(type as { name?: string }).name === name,
			)
			.map(([, props]) => ({ props: props as T }));

	it("renders PathLabel and both copy controls for file overlays", () => {
		ui.overlayState.set(sessionId, {
			kind: "file",
			address: "file://session/doc.md",
			ownerSessionId: sessionId,
			path: "doc.md",
			title: "doc.md",
			fullPath: "/Users/dev/workspace/doc.md",
		});

		renderPane();

		const pathLabelCall = ui.jsxCalls.find(([type]) => type === "PathLabel");
		expect(pathLabelCall).toBeDefined();
		const pathProps = pathLabelCall?.[1] as {
			path?: string;
			className?: string;
		};
		expect(pathProps.path).toBe("/Users/dev/workspace/doc.md");
		expect(pathProps.className).toBe("dsh-tabs-overlay-tab-path dsh-pin");

		const tagCall = ui.jsxCalls.find(([type]) => type === "Tag");
		expect(tagCall?.[1]).toMatchObject({
			tone: "info",
			children: "File",
		});

		expect(callsOf<{ path: string }>("CopyPathButton")).toHaveLength(1);
		expect(callsOf<{ path: string }>("CopyPathButton")[0].props.path).toBe(
			"/Users/dev/workspace/doc.md",
		);
		expect(callsOf<{ contents?: string }>("CopyContentsButton")).toHaveLength(
			1,
		);
	});

	it("copies the fallback path if fullPath is not available", () => {
		ui.overlayState.set(sessionId, {
			kind: "file",
			address: "file://session/src/app.ts",
			ownerSessionId: sessionId,
			path: "src/app.ts",
			title: "app.ts",
		});

		renderPane();

		const pathLabelCall = ui.jsxCalls.find(([type]) => type === "PathLabel");
		expect(pathLabelCall).toBeDefined();
		const pathProps = pathLabelCall?.[1] as { path?: string };
		expect(pathProps.path).toBe("src/app.ts");
		expect(callsOf<{ path: string }>("CopyPathButton")[0].props.path).toBe(
			"src/app.ts",
		);
	});

	it.each([
		["/Users/dev/workspace/docs/plan.md", "docs/plan.md"],
		[
			"/Users/dev/workspace-other/plan.md",
			"/Users/dev/workspace-other/plan.md",
		],
	])("shows %s as %s and copies it in full", (fullPath, shown) => {
		ui.sessionsState.byId[sessionId] = {
			...ui.sessionsState.byId[sessionId],
			cwd: "/Users/dev/workspace",
		} as SessionSummary;
		ui.overlayState.set(sessionId, {
			kind: "file",
			address: "file://session/plan.md",
			ownerSessionId: sessionId,
			path: fullPath,
			title: "plan.md",
			fullPath,
		});

		renderPane();

		const pathLabelCall = ui.jsxCalls.find(([type]) => type === "PathLabel");
		expect(pathLabelCall?.[1]).toMatchObject({ path: shown });
		expect(callsOf<{ path: string }>("CopyPathButton")[0].props.path).toBe(
			fullPath,
		);
	});

	it("renders no path label or copy controls for a session overlay", () => {
		ui.overlayState.set(sessionId, {
			kind: "session",
			target: "child-session",
			title: "Subagent Task",
			reference: {},
		});

		renderPane();

		const pathLabelCall = ui.jsxCalls.find(([type]) => type === "PathLabel");
		expect(pathLabelCall).toBeUndefined();
		expect(callsOf("CopyPathButton")).toHaveLength(0);
		expect(callsOf("CopyContentsButton")).toHaveLength(0);

		const tagCall = ui.jsxCalls.find(([type]) => type === "Tag");
		expect(tagCall?.[1]).toMatchObject({
			tone: "warning",
			children: "Session",
		});
	});
});
