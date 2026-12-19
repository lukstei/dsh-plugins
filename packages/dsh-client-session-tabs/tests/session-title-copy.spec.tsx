// @vitest-environment happy-dom
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clipboard = vi.hoisted(() => ({
	/** Exact text each control was built to copy, in click order. */
	copied: [] as string[],
	/** Value the controls report as copied; set before rendering to cover the feedback state. */
	copiedValue: null as string | null,
}));

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	IconCheckOutlineRegular: () => <span data-icon="check" />,
	IconCopyOutlineRegular: () => <span data-icon="copy" />,
	useClipboardCopy: (text: string) => ({
		copied: clipboard.copiedValue === text,
		onCopy: () => {
			clipboard.copied.push(text);
		},
	}),
}));

import { SessionTitle } from "../src/client/SessionTitle.tsx";

const toolbarSession =
	"session-64040974-554a-4612-afe9-3cc746b0a65d" as SessionId;

function session(id: SessionId, displayTitle: string, origin = "user") {
	return { id, displayTitle, origin, running: false };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	clipboard.copied = [];
	clipboard.copiedValue = null;
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

function renderTitle({
	sessionId,
	depth = 0,
	sessions,
}: {
	sessionId: SessionId;
	depth?: number;
	sessions: ReturnType<typeof session>[];
}): void {
	const byId = Object.fromEntries(sessions.map((item) => [item.id, item]));
	const select =
		(state: unknown) =>
		(selector: (value: never) => unknown): unknown =>
			selector(state as never);
	function Harness() {
		return SessionTitle({
			sessionId,
			hostSessionId: sessionId,
			depth,
			useSessions: select({ byId }) as never,
			useWorkspaces: select({ items: [] }) as never,
			useFactorySlot: (() => () => null) as never,
			renderSlot: ((name: string) =>
				name === "sessionTabs.title.prefix"
					? "UP"
					: name === "sessionTabs.title.suffix"
						? "LINKS"
						: null) as never,
		} as never);
	}
	act(() => root.render(<Harness />));
}

const titleCopy = (): HTMLButtonElement => {
	const button = container.querySelector<HTMLButtonElement>(
		".dsh-tabs-crumb.is-current.dsh-tabs-copy",
	);
	if (button === null) throw new Error("missing the copyable session title");
	return button;
};

const idCopy = (): HTMLButtonElement | null =>
	container.querySelector<HTMLButtonElement>(".dsh-tabs-session-id");

describe("session title copy controls", () => {
	it("copies the session name from the whole title in the toolbar", () => {
		renderTitle({
			sessionId: toolbarSession,
			sessions: [session(toolbarSession, "Audit token middleware")],
		});

		const title = titleCopy();
		expect(title.tagName).toBe("BUTTON");
		expect(title.textContent).toBe("Audit token middleware");
		expect(title.getAttribute("title")).toBe(
			"Copy session name: Audit token middleware",
		);

		act(() => title.click());

		expect(clipboard.copied).toEqual(["Audit token middleware"]);
	});

	it("shows the short session id in the toolbar and copies the full one", () => {
		renderTitle({
			sessionId: toolbarSession,
			sessions: [session(toolbarSession, "Audit token middleware")],
		});

		const id = idCopy();
		if (id === null) throw new Error("missing the short session id");
		expect(id.textContent).toBe("64040974");
		// the id rides in the title's own segment instead of the right edge of the row
		expect(id.parentElement).toBe(titleCopy().parentElement);
		expect(id.parentElement?.className).toContain("dsh-tabs-crumb-seg");
		// the tooltip names the action, so the full id stays off the screen
		expect(id.getAttribute("title")).toBe("Copy session ID");
		expect(id.getAttribute("aria-label")).toBe("Copy session ID: 64040974");

		act(() => id.click());

		expect(clipboard.copied).toEqual(["64040974-554a-4612-afe9-3cc746b0a65d"]);
	});

	it("drops the storage prefix from an id that is not a uuid", () => {
		const id = "session-abc" as SessionId;
		renderTitle({ sessionId: id, sessions: [session(id, "Short id")] });

		const copy = idCopy();
		if (copy === null) throw new Error("missing the short session id");
		expect(copy.textContent).toBe("abc");

		act(() => copy.click());

		expect(clipboard.copied).toEqual(["abc"]);
	});

	it("keeps an id without the prefix untouched", () => {
		const id = "child" as SessionId;
		renderTitle({ sessionId: id, sessions: [session(id, "Child")] });

		expect(idCopy()?.textContent).toBe("child");
	});

	it("copies the plain name of a subagent, not the crumb decoration", () => {
		const child = "session-child" as SessionId;
		renderTitle({
			sessionId: child,
			sessions: [session(child, "Child", "subagent")],
		});

		const title = titleCopy();
		expect(title.textContent).toBe("Subagent: Child");

		act(() => title.click());

		expect(clipboard.copied).toEqual(["Child"]);
	});

	it("offers the id copy in a window title too", () => {
		const child = "session-child" as SessionId;
		renderTitle({
			sessionId: child,
			depth: 1,
			sessions: [session(child, "Child", "subagent")],
		});

		act(() => idCopy()?.click());

		expect(clipboard.copied).toEqual(["child"]);
		expect(titleCopy().textContent).toBe("Child");
	});

	it("marks both controls while their value is copied", () => {
		clipboard.copiedValue = "64040974-554a-4612-afe9-3cc746b0a65d";
		renderTitle({
			sessionId: toolbarSession,
			sessions: [session(toolbarSession, "Audit token middleware")],
		});

		const id = idCopy();
		expect(id?.getAttribute("data-copied")).toBe("true");
		expect(id?.getAttribute("aria-label")).toBe("Copied session ID");
		expect(id?.querySelector('[data-icon="check"]')).not.toBeNull();
		expect(titleCopy().getAttribute("data-copied")).toBeNull();
	});
});
