// @vitest-environment happy-dom
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TabOverlayContent } from "../src/client/SessionTabs.tsx";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";
import { showSessionForTest } from "./store-setup.ts";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
	languageForPath: () => undefined,
	MarkdownDelegateProvider: ({ children }: { children?: ReactNode }) =>
		children,
	MarkdownText: () => null,
}));
vi.mock("@lukstei/dsh-util/client/QuoteSource.tsx", () => ({
	QuoteSource: ({ children }: { children?: ReactNode }) => children,
}));

const HOST = "session-1" as SessionId;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	sessionTabsStore.clear();
	showSessionForTest(HOST);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

async function renderWindow(): Promise<HTMLElement> {
	const props = {
		sessionId: HOST,
		hostSessionId: HOST,
		useSessions: (select: (s: unknown) => unknown) => select({ byId: {} }),
		readFile: async () => ({
			ok: true,
			value: { text: "one\ntwo", lines: 2, offset: 1, eof: true },
		}),
	};
	await act(async () => {
		root.render(
			<TabOverlayContent
				{...(props as unknown as ComponentProps<typeof TabOverlayContent>)}
			/>,
		);
	});
	const body = container.querySelector<HTMLElement>(".dsh-tabs-file");
	if (body === null) throw new Error("the file window did not load");
	return body;
}

it("reopens a file window at the position it was scrolled to", async () => {
	sessionTabsStore.open(HOST, {
		kind: "file",
		address: "dsh-resource://file/session/session-1/a.ts",
		ownerSessionId: HOST,
		path: "a.ts",
	});
	const body = await renderWindow();
	await act(async () => {
		body.scrollTop = 120;
		body.dispatchEvent(new Event("scroll", { bubbles: true }));
	});

	act(() => root.unmount());
	root = createRoot(container);

	expect((await renderWindow()).scrollTop).toBe(120);
});
