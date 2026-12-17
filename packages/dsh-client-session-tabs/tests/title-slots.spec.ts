import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayTarget } from "../src/client/contract.ts";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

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
	useRef: (value: unknown) => ({ current: value }),
	useState: (initial: unknown) => [initial, () => {}],
	useEffect: () => {},
	useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
		getSnapshot(),
}));
vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: (type: unknown, props: unknown) => ({ type, props }),
	Fragment: Symbol.for("react.fragment"),
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Button: "Button",
	CodeBlock: "CodeBlock",
	IconChevronDownOutlineRegular: "Icon",
	IconChevronLeftOutlineRegular: "Icon",
	IconCloseOutlineRegular: "Icon",
	IconRightUpOutlineRegular: "Icon",
	IconFullscreenOutlineRegular: "Icon",
	languageForPath: vi.fn(),
	MarkdownText: "MarkdownText",
	Menu: "Menu",
	PathLabel: "PathLabel",
	StateDot: "StateDot",
	Tag: "Tag",
	Tooltip: "Tooltip",
}));

import {
	SessionPaneContent,
	SessionToolbar,
} from "../src/client/SessionTabs.tsx";

const sid = (value: string) => value as SessionId;
const host = sid("host");
const sessions = {
	byId: { [host]: { id: host, displayTitle: "Host" } },
	projectionsBySession: {},
};
const select =
	<T>(state: T) =>
	(selector: (value: T) => unknown) =>
		selector(state);

const file: OverlayTarget = {
	kind: "file",
	address: "dsh-resource://file/session/host/plan.md",
	ownerSessionId: host,
	path: "plan.md",
};
const windowOf = (id: string): OverlayTarget => ({
	kind: "session",
	target: sid(id),
});

/** Every title the toolbar and the windows render. */
function titles(): unknown[][] {
	const rendered: unknown[][] = [];
	const renderFactorySlot = (
		name: string,
		props: unknown,
		options?: unknown,
	) => {
		if (name === "sessionTabs.title") {
			rendered.push([props, options === undefined ? "dot" : "toolbar status"]);
		}
		return null;
	};
	SessionToolbar({
		sessionId: host,
		renderSlot: (() => null) as never,
		renderFactorySlot,
	});
	SessionPaneContent({
		sessionId: host,
		useSession: select({ pendingSubmissions: [], openState: "open" }) as never,
		useInput: select({ phase: "plain" }) as never,
		useConversation: select({ activeTargets: new Set() }) as never,
		useSessions: select(sessions) as never,
		renderSlot: (() => null) as never,
		renderFactorySlot,
		SessionProvider: "SessionProvider",
	} as never);
	return rendered;
}

describe("session title", () => {
	beforeEach(() => {
		sessionTabsStore.clear();
		sessionTabsStore.setCallbacks(
			() => {},
			() => {},
			() =>
				({
					retain: (id: SessionId) => ({ id, release: () => {} }),
					list: { getSnapshot: () => ({ byId: {} }) },
				}) as never,
			() => "session-tabs",
		);
		sessionTabsStore.select(host);
	});

	const main = [{ hostSessionId: host, depth: 0 }, "toolbar status"];
	const window = (depth: number) => [{ hostSessionId: host, depth }, "dot"];

	it.each([
		{ name: "no window", open: [], expected: [main] },
		{ name: "a file window", open: [file], expected: [main] },
		{
			name: "a session window",
			open: [windowOf("b")],
			expected: [main, window(1)],
		},
		{
			name: "two session windows under a file",
			open: [windowOf("b"), windowOf("a"), file],
			expected: [main, window(1), window(2)],
		},
	])("stays in place with $name", ({ open, expected }) => {
		for (const target of open)
			sessionTabsStore.open(host, target, { stack: true });
		expect(titles()).toEqual(expected);
	});
});
