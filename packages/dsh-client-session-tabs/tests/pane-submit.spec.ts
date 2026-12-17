declare module "@deepseek-ai/dsh-client-ui-slots" {
	interface SlotFactoryMap {
		"split.test": { scope: "session" };
	}
}

import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

const ui = vi.hoisted(() => ({
	host: {
		placement: "stacked" as "stacked" | "side",
		SessionProvider: ({ children }: { children?: unknown }) => children,
		renderOverlay: () => null,
		setRefocusOnClose: () => {},
	},
	sessionsState: {
		byId: {} as Record<string, SessionSummary>,
		projectionsBySession: {},
	},
	sessionState: {
		pendingSubmissions: [] as unknown[],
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

let refIndex = 0;
const refSlots: Array<{ current: unknown }> = [];

vi.mock("react", () => ({
	Component: class {},
	createContext: () => ({ Provider: () => null }),
	useContext: () => ui.host,
	useMemo: (factory: () => unknown) => factory(),
	useRef: (initial: unknown) => {
		const index = refIndex++;
		if (!refSlots[index]) {
			refSlots[index] = { current: initial };
		}
		return refSlots[index];
	},
	useState: (initial: unknown) => [initial, () => {}],
	useEffect: (effect: () => void) => {
		effect();
	},
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));

vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: () => null,
	Fragment: Symbol.for("react.fragment"),
}));

vi.stubGlobal("window", {
	addEventListener: vi.fn(),
	removeEventListener: vi.fn(),
});

vi.stubGlobal("document", {
	addEventListener: vi.fn(),
	removeEventListener: vi.fn(),
});

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	observeComposition: () => ({ guards: () => false, dispose: () => {} }),
	Button: "Button",
	CodeBlock: "CodeBlock",
	IconCheckOutlineRegular: "IconCheckOutlineRegular",
	IconChevronDownOutlineRegular: "IconChevronDownOutlineRegular",
	IconChevronLeftOutlineRegular: "IconChevronLeftOutlineRegular",
	IconCloseOutlineRegular: "IconCloseOutlineRegular",
	IconCompareSplitOutlineRegular: "IconCompareSplitOutlineRegular",
	IconCopyOutlineRegular: "IconCopyOutlineRegular",
	IconDeliverDocRegular: "IconDeliverDocRegular",
	IconFullscreenOutlineRegular: "IconFullscreenOutlineRegular",
	IconRightUpOutlineRegular: "IconRightUpOutlineRegular",
	languageForPath: vi.fn((path: string) =>
		path.endsWith(".ts") ? "typescript" : undefined,
	),
	MarkdownText: "MarkdownText",
	Menu: "Menu",
	PathLabel: "PathLabel",
	StateDot: "StateDot",
	Tag: "Tag",
	Tooltip: "Tooltip",
	writeClipboard: () => Promise.resolve(true),
}));

import { SessionPaneContent } from "../src/client/SessionTabs.tsx";

describe("SplitPane auto-close on prompt submission", () => {
	const sessionId = "session-1" as SessionId;

	const renderPane = () => {
		refIndex = 0;
		return SessionPaneContent({
			sessionId,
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
			renderSlot: () => null,
			renderFactorySlot: () => null,
			SessionProvider: () => null,
		} as never);
	};

	beforeEach(() => {
		refSlots.length = 0;
		refIndex = 0;
		ui.host.placement = "stacked";
		sessionTabsStore.clear();
		showSessionForTest(sessionId);
		ui.sessionState = {
			pendingSubmissions: [],
			running: false,
			blank: false,
			awaitingFirstTurn: false,
			promptAttempted: false,
			openState: "open",
		};
		ui.inputState = {
			phase: "plain",
			draft: "",
			draftRev: 0,
			attachmentIds: [],
		};
	});

	it("closes slot overlay when input.phase shifts to 'sending'", () => {
		sessionTabsStore.open(sessionId, {
			kind: "slot",
			slotName: "split.test",
			title: "Inspector",
			props: {},
		});
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");

		// Initial render while idle
		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");

		// User submits prompt: phase becomes sending
		ui.inputState.phase = "sending";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
	});

	it("closes file overlay when input.phase shifts to 'sending'", () => {
		sessionTabsStore.open(sessionId, {
			kind: "file",
			address: "file://test.ts",
			ownerSessionId: sessionId,
			path: "test.ts",
		});
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("file");

		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("file");

		// Submitting
		ui.inputState.phase = "sending";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
	});

	it("closes slot overlay when claimed command is submitted", () => {
		sessionTabsStore.open(sessionId, {
			kind: "slot",
			slotName: "split.test",
			title: "Inspector",
			props: {},
		});

		ui.inputState.phase = "claimed";
		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");

		// Submitting claimed command
		ui.inputState.phase = "submitting";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
	});

	it("does not close overlay when typing without submitting", () => {
		sessionTabsStore.open(sessionId, {
			kind: "slot",
			slotName: "split.test",
			title: "Inspector",
			props: {},
		});

		renderPane();
		ui.inputState.draft = "some draft feedback";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");
	});

	it("does not close overlay when the session starts running without submitting", () => {
		sessionTabsStore.open(sessionId, {
			kind: "file",
			address: "file://test.ts",
			ownerSessionId: sessionId,
			path: "test.ts",
		});

		renderPane();
		ui.sessionState.running = true;
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("file");
	});

	it("does not close session overlay when prompt is submitted", () => {
		const subSessionId = "subagent-1" as SessionId;
		const mockRef = { release: vi.fn(), id: subSessionId };
		const mockSessions = {
			retain: vi.fn(() => mockRef),
			list: { getSnapshot: () => ({ byId: {} }) },
		};
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() => mockSessions as never,
			() => sessionId,
		);
		sessionTabsStore.open(sessionId, {
			kind: "session",
			target: subSessionId,
			title: "Subagent",
		});
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("session");

		renderPane();
		ui.inputState.phase = "sending";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("session");
	});

	it("closes review overlay on pendingSubmissions increase fallback", () => {
		sessionTabsStore.open(sessionId, {
			kind: "slot",
			slotName: "split.test",
			title: "Inspector",
			props: {},
		});

		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");

		// Simulating external pendingSubmissions arrival
		ui.sessionState.pendingSubmissions = [{ requestId: "req-1" }];
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
	});

	it("clears the entire stacked overlay history on prompt submission", () => {
		sessionTabsStore.open(sessionId, {
			kind: "file",
			address: "dsh-resource://file/session/session-1/plan.md",
			ownerSessionId: sessionId,
			path: "plan.md",
		});
		sessionTabsStore.open(sessionId, {
			kind: "file",
			address: "dsh-resource://file/session/session-1/apps.py",
			ownerSessionId: sessionId,
			path: "apps.py",
			line: 19,
		});

		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("file");

		ui.inputState.phase = "sending";
		renderPane();

		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
		sessionTabsStore.closeOverlay(sessionId);
		expect(sessionTabsStore.getOverlay(sessionId)).toBeUndefined();
	});

	it("keeps file and slot overlays open on submission in the side placement", () => {
		ui.host.placement = "side";
		sessionTabsStore.open(sessionId, {
			kind: "slot",
			slotName: "split.test",
			title: "Inspector",
			props: {},
		});
		renderPane();
		ui.inputState.phase = "sending";
		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");

		ui.sessionState.pendingSubmissions = [{ requestId: "req-1" }];
		renderPane();
		expect(sessionTabsStore.getOverlay(sessionId)?.kind).toBe("slot");
	});
});
