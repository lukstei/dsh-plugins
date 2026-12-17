import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayTarget } from "../src/client/contract.ts";
import { SessionTabsStore } from "../src/client/session-tabs-store.ts";

const sid = (value: string) => value as SessionId;
const a = sid("a");
const child = sid("child");

const file = (path: string, line?: number): OverlayTarget => ({
	kind: "file",
	address: `dsh-resource://file/session/a/${path}`,
	ownerSessionId: a,
	path,
	line,
});
const session: OverlayTarget = { kind: "session", target: child };
const review: OverlayTarget = {
	kind: "slot",
	slotName: "sessionTabs.test",
	title: "Review",
	props: { scope: "x" },
} as never;

describe("pane window stack", () => {
	let store: SessionTabsStore;
	const release = vi.fn();
	const titles = () =>
		(store.getSnapshot().overlayStacks.get(a) ?? []).map(
			(overlay) => overlay.title,
		);

	beforeEach(() => {
		release.mockClear();
		store = new SessionTabsStore();
		const sessions = {
			retain: () => ({ release }),
			list: { getSnapshot: () => ({ byId: {} }) },
		} as unknown as ISessions;
		store.setCallbacks(
			() => {},
			() => {},
			() => sessions,
			() => "session-tabs",
		);
		store.select(a);
	});

	it("puts every kind on top of what is open", () => {
		store.open(a, file("plan.md"), { stack: true });
		store.open(a, review, { stack: true });
		store.open(a, session, { stack: true });
		store.open(a, file("notes.md"), { stack: true });
		expect(titles()).toEqual([
			"plan.md",
			"Review",
			"Untitled Task",
			"notes.md",
		]);
	});

	it("ignores what is already on top, but not another line of the same file", () => {
		store.open(a, review, { stack: true });
		store.open(a, review, { stack: true });
		store.open(a, file("x.ts", 1), { stack: true });
		store.open(a, file("x.ts", 1), { stack: true });
		store.open(a, file("x.ts", 9), { stack: true });
		expect(titles()).toEqual(["Review", "x.ts", "x.ts"]);
	});

	it("closes a window together with everything above it", () => {
		store.open(a, file("plan.md"), { stack: true });
		store.open(a, session, { stack: true });
		store.open(a, file("notes.md"), { stack: true });
		store.closeOverlay(a, 1);
		expect(titles()).toEqual(["plan.md"]);
		expect(release).toHaveBeenCalledOnce();
	});

	it("clamps a close below the stack to closing it all", () => {
		store.open(a, file("plan.md"), { stack: true });
		store.closeOverlay(a, -1);
		expect(store.getSnapshot().overlayStacks.has(a)).toBe(false);
		expect(store.getSnapshot().overlays.has(a)).toBe(false);
	});

	it("ignores a close above the stack without emitting", () => {
		const listener = vi.fn();
		store.open(a, file("plan.md"), { stack: true });
		store.subscribe(listener);
		store.closeOverlay(a, 5);
		expect(titles()).toEqual(["plan.md"]);
		expect(release).not.toHaveBeenCalled();
		expect(listener).not.toHaveBeenCalled();
	});

	it("lands a request from a chat window on the shown pane", () => {
		store.open(a, session, { stack: true });
		store.open(a, review, { stack: true });
		expect(titles()).toEqual(["Untitled Task", "Review"]);
	});

	it("switches a Markdown window between rendered and source", () => {
		store.open(a, file("plan.md"), { stack: true });
		store.toggleFileSource(a);
		expect(store.getOverlay(a)).toMatchObject({ source: true });
		store.toggleFileSource(a);
		expect(store.getOverlay(a)).toMatchObject({ source: false });
	});
});
