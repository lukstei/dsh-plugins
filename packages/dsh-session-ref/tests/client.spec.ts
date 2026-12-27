// @vitest-environment happy-dom
import type {
	ISessions,
	SessionBinding,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { ChatSnapshot } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { UiConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	SessionRefNavigator,
	type SessionRefNavigatorDeps,
} from "../src/client/navigator.ts";
import type {
	ResolveHit,
	ResolveRequest,
	ResolveResult,
} from "../src/remote.ts";

const activeRestores: (() => void)[] = [];

beforeEach(() => {
	vi.stubGlobal("CSS", {
		escape: (value: string) => value,
	});
	vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
		callback();
		return 0;
	});
	document.body.innerHTML = "";
});

afterEach(() => {
	for (const restore of activeRestores.splice(0)) restore();
	vi.unstubAllGlobals();
	document.body.innerHTML = "";
});

const flush = async (): Promise<void> => {
	for (let index = 0; index < 12; index += 1) await Promise.resolve();
};

const hit = (overrides: Partial<ResolveHit> = {}): ResolveHit => ({
	sessionId: "origin" as SessionId,
	seq: 4,
	role: "assistant",
	time: 400,
	snippet: "the needle here",
	...overrides,
});

const ok = (value: ResolveResult): RemoteResult<ResolveResult> => ({
	ok: true,
	value,
});

interface Harness {
	readonly navigator: SessionRefNavigator;
	readonly resolve: ReturnType<typeof vi.fn>;
	readonly retain: ReturnType<typeof vi.fn>;
	readonly release: ReturnType<typeof vi.fn>;
	readonly loadThrough: ReturnType<typeof vi.fn>;
	readonly open: ReturnType<typeof vi.fn>;
	readonly closeOverlay: ReturnType<typeof vi.fn>;
	readonly tabs: ISessionTabs | undefined;
	readonly install: () => () => void;
	setChat: (id: string, chat: ChatSnapshot | undefined) => void;
}

function createHarness(options?: {
	readonly tabs?: boolean;
	readonly native?: boolean;
	readonly selectedId?: SessionId;
	readonly overlayStacks?: ReadonlyMap<
		SessionId,
		readonly { readonly kind: "session"; readonly target: SessionId }[]
	>;
	readonly resolve?: SessionRefNavigatorDeps["resolve"];
	readonly ids?: readonly SessionId[];
}): Harness {
	const chats = new Map<SessionId, ChatSnapshot>();
	const bindings = new Map<SessionId, SessionBinding>();
	const loadThrough = vi.fn(async () => {});
	const release = vi.fn();
	const ids = options?.ids ?? (["origin", "parent"] as SessionId[]);
	for (const id of ids) {
		bindings.set(id, {
			sessionId: id,
			session: { loadThrough },
		} as unknown as SessionBinding);
	}
	const retain = vi.fn((id: SessionId) => {
		const binding = bindings.get(id);
		if (binding === undefined) throw new Error(`no binding for ${id}`);
		return {
			sessionId: id,
			ready: Promise.resolve(binding),
			binding,
			release,
			[Symbol.dispose]: () => {},
		} satisfies SessionReference;
	});
	const sessions = {
		binding: (id: SessionId) => bindings.get(id),
		retain,
	} as unknown as ISessions;
	const uiConversation = {
		binding: (binding: SessionBinding) => ({
			target: (target: string) => ({
				getSnapshot: () => {
					expect(target).toBe("chat");
					return chats.get(binding.sessionId);
				},
			}),
		}),
	} as unknown as UiConversation;
	const open = vi.fn((_from: SessionId, _target: unknown) => {});
	const closeOverlay = vi.fn();
	const overlayStacks = options?.overlayStacks ?? new Map();
	const tabsState = {
		selectedId: options?.selectedId ?? ("origin" as SessionId),
		native: options?.native ?? false,
		overlays: new Map(),
		overlayStacks,
	};
	const tabs = options?.tabs
		? ({
				getSnapshot: () => tabsState,
				open,
				closeOverlay,
			} as unknown as ISessionTabs)
		: undefined;
	const resolve =
		options?.resolve ??
		vi.fn(async () =>
			ok({ hits: [hit()], hasMore: false, truncatedLineage: false }),
		);
	const navigator = new SessionRefNavigator({
		sessions,
		uiConversation,
		tabs: () => tabs,
		resolve,
	});
	const install = (): (() => void) => {
		const restore = navigator.install();
		activeRestores.push(restore);
		return restore;
	};
	return {
		navigator,
		resolve: resolve as ReturnType<typeof vi.fn>,
		retain,
		release,
		loadThrough,
		open,
		closeOverlay,
		tabs,
		install,
		setChat: (id, chat) => {
			const sessionId = id as SessionId;
			if (chat === undefined) chats.delete(sessionId);
			else chats.set(sessionId, chat);
		},
	};
}

function chatOf(
	nodes: readonly {
		readonly key: string;
		readonly kind: string;
		readonly anchorSeq?: number;
		readonly seq?: number;
		readonly finalSeq?: number;
	}[],
): ChatSnapshot {
	return {
		nodes: {
			values: () =>
				nodes.map((node) => ({
					key: node.key,
					kind: node.kind,
					anchorSeq: node.anchorSeq ?? node.seq ?? node.finalSeq ?? 0,
					data:
						node.kind === "assistant-step"
							? { finalNode: { seq: node.finalSeq } }
							: { seq: node.seq },
				})),
		},
	} as unknown as ChatSnapshot;
}

function conversation(
	session: string,
	rows: string,
	withLink = "",
): HTMLElement {
	const scroller = document.createElement("div");
	scroller.setAttribute("data-conversation-scroll", "");
	const element = document.createElement("div");
	element.setAttribute("data-conversation-content", "");
	element.setAttribute("data-conversation-session", session);
	element.innerHTML = `${withLink}${rows}`;
	scroller.append(element);
	document.body.append(scroller);
	return element;
}

function addOrigin(options?: { readonly withoutNodeKey?: boolean }): void {
	const linkNode = options?.withoutNodeKey
		? ""
		: 'data-chat-node-key="link-node" data-chat-flow-key="link-node"';
	conversation(
		"origin",
		[
			'<div data-chat-node-key="reply-node" data-chat-flow-key="reply-node"><p>the <strong>needle</strong> here</p></div>',
			'<div data-chat-node-key="older-node" data-chat-flow-key="older-node"><p>the needle is second needle</p></div>',
		].join(""),
		`<div ${linkNode} data-chat-flow-key="link-node" data-chat-turn="1"><p><a id="ref-link" href="dsh://ref">the needle</a></p></div>`,
	);
}

function link(): HTMLAnchorElement {
	const anchor = document.getElementById("ref-link");
	if (!(anchor instanceof HTMLAnchorElement)) throw new Error("missing link");
	return anchor;
}

function bars(): readonly HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>(".dsh-session-ref-bar")];
}

const countText = (): string | undefined =>
	document.querySelector(".dsh-session-ref-count")?.textContent ?? undefined;

const badgeText = (): string | undefined =>
	document.querySelector(".dsh-session-ref-badge")?.textContent ?? undefined;

const noticeText = (): string | undefined =>
	document.querySelector(".dsh-session-ref-message")?.textContent ?? undefined;

function button(title: string): HTMLButtonElement | undefined {
	const found = [
		...document.querySelectorAll<HTMLButtonElement>("button"),
	].find((candidate) => candidate.getAttribute("aria-label") === title);
	return found;
}

function click(anchor: HTMLAnchorElement): MouseEvent {
	const event = new MouseEvent("click", {
		bubbles: true,
		cancelable: true,
		button: 0,
	});
	anchor.dispatchEvent(event);
	return event;
}

function highlightedText(): readonly string[] {
	return [
		...document.querySelectorAll<HTMLElement>("[data-session-ref-match]"),
	].map((span) => span.textContent ?? "");
}

const OLDER_LABEL = "Previous match (older, ↑ / Shift+Enter)";
const NEWER_LABEL = "Next match (newer, ↓ / Enter)";
const BACK_LABEL = "Back to original link";

describe("SessionRefNavigator", () => {
	test("ignores non-ref links and handles a bare dsh://ref link with beforeSeq", async () => {
		addOrigin();
		const h = createHarness();
		h.setChat(
			"origin",
			chatOf([
				{ key: "link-node", kind: "user", anchorSeq: 10 },
				{ key: "reply-node", kind: "assistant-step", finalSeq: 4 },
			]),
		);
		const restore = h.install();

		const plain = document.createElement("a");
		plain.href = "https://example.com";
		document.body.append(plain);
		expect(click(plain).defaultPrevented).toBe(false);
		expect(h.resolve).not.toHaveBeenCalled();

		const event = click(link());
		await flush();
		expect(event.defaultPrevented).toBe(true);
		expect(h.resolve).toHaveBeenCalledWith(
			{ originSessionId: "origin", query: "the needle", beforeSeq: 10 },
			expect.any(AbortSignal),
		);
		expect(h.retain).toHaveBeenCalledWith("origin", {
			source: "dsh-session-ref",
		});
		expect(h.loadThrough).toHaveBeenCalledWith(4);
		expect(h.release).toHaveBeenCalledOnce();
		expect(countText()).toBe("1 / 1");
		expect(highlightedText()).toEqual(["the ", "needle"]);
		const spans = [
			...document.querySelectorAll<HTMLElement>("[data-session-ref-match]"),
		];
		expect(
			spans.map((s) => s.getAttribute("data-session-ref-match-edge")),
		).toEqual(["start", "end"]);
		expect(bars()).toHaveLength(1);
		restore();
		expect(bars()).toHaveLength(0);
		expect(highlightedText()).toEqual([]);
	});

	test("uses an explicit q and role parameter and omits beforeSeq without a chat node", async () => {
		addOrigin({ withoutNodeKey: true });
		const original = document.getElementById("ref-link");
		if (!(original instanceof HTMLAnchorElement)) throw new Error("link");
		original.href = "dsh://ref?q=second+needle&role=user";
		original.textContent = "label";
		const h = createHarness({
			resolve: vi.fn(async () =>
				ok({
					hits: [hit({ seq: 2, role: "user", snippet: "second needle" })],
					hasMore: false,
					truncatedLineage: false,
				}),
			),
		});
		h.setChat(
			"origin",
			chatOf([
				{ key: "reply-node", kind: "assistant-step", finalSeq: 4 },
				{ key: "older-node", kind: "assistant-step", finalSeq: 2 },
			]),
		);
		const restore = h.install();
		click(original);
		await flush();
		expect(h.resolve).toHaveBeenCalledWith(
			{
				originSessionId: "origin",
				query: "second needle",
				role: "user",
			},
			expect.any(AbortSignal),
		);
		restore();
	});

	test("starts at earliest occurrence, cycles with R14a controls, and returns to origin", async () => {
		addOrigin();
		const scroller = document.querySelector<HTMLElement>(
			"[data-conversation-scroll]",
		);
		if (scroller === null) throw new Error("scroller");
		scroller.scrollTop = 420;
		const overlayStacks = new Map<
			SessionId,
			readonly { readonly kind: "session"; readonly target: SessionId }[]
		>();
		const h = createHarness({
			tabs: true,
			overlayStacks,
			resolve: vi.fn(async () =>
				ok({
					hits: [
						hit({ seq: 4 }),
						hit({ seq: 2 }),
						hit({
							sessionId: "parent" as SessionId,
							seq: 3,
							snippet: "needle parent",
						}),
					],
					hasMore: true,
					truncatedLineage: false,
				}),
			),
		});
		h.setChat(
			"origin",
			chatOf([
				{ key: "link-node", kind: "user", anchorSeq: 10 },
				{ key: "reply-node", kind: "assistant-step", finalSeq: 4 },
				{ key: "older-node", kind: "assistant-step", finalSeq: 2 },
			]),
		);
		h.setChat("parent", chatOf([{ key: "parent-node", kind: "user", seq: 3 }]));
		h.open.mockImplementation(
			(_host: SessionId, target: { target: SessionId }) => {
				overlayStacks.set("origin" as SessionId, [
					{ kind: "session", target: target.target },
				]);
				conversation(
					"parent",
					'<div data-chat-node-key="parent-node" data-chat-flow-key="parent-node"><p>the needle parent</p></div>',
				);
			},
		);
		h.closeOverlay.mockImplementation((host: SessionId) => {
			overlayStacks.delete(host);
		});
		const restore = h.install();
		click(link());
		await flush();

		// Starts at the earliest hit (parent hit, index 2) displayed as 1 / 3+.
		expect(h.open).toHaveBeenCalledWith("origin", {
			kind: "session",
			target: "parent",
		});
		expect(countText()).toBe("1 / 3+");
		expect(badgeText()).toBeUndefined();
		expect(button(OLDER_LABEL)?.disabled).toBe(true);
		expect(button(NEWER_LABEL)?.disabled).toBe(false);
		expect(button(BACK_LABEL)?.disabled).toBe(false);
		expect(highlightedText()).toEqual(["the needle"]);

		button(NEWER_LABEL)?.click();
		await flush();
		expect(h.closeOverlay).toHaveBeenCalledWith("origin", 0);
		expect(countText()).toBe("2 / 3+");
		expect(badgeText()).toBeUndefined();
		expect(highlightedText()).toEqual(["the needle"]);

		button(NEWER_LABEL)?.click();
		await flush();
		expect(countText()).toBe("3 / 3+");
		expect(button(NEWER_LABEL)?.disabled).toBe(true);
		expect(button(OLDER_LABEL)?.disabled).toBe(false);
		expect(highlightedText()).toEqual(["the ", "needle"]);

		// R14a keyboard shortcuts: ArrowUp/Shift+Enter = older, ArrowDown/Enter = newer.
		const bar = bars()[0];
		bar.focus();
		bar.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "ArrowUp",
				bubbles: true,
				cancelable: true,
			}),
		);
		await flush();
		expect(countText()).toBe("2 / 3+");
		bar.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Enter",
				bubbles: true,
				cancelable: true,
			}),
		);
		await flush();
		expect(countText()).toBe("3 / 3+");

		// Jump back to parent, then click Back: closes overlay, centers origin link, dismisses bar (R15a).
		button(OLDER_LABEL)?.click();
		await flush();
		button(OLDER_LABEL)?.click();
		await flush();
		expect(countText()).toBe("1 / 3+");
		Object.defineProperties(scroller, {
			clientHeight: { configurable: true, value: 400 },
			scrollHeight: { configurable: true, value: 2000 },
			getBoundingClientRect: {
				configurable: true,
				value: () => ({
					top: 0,
					bottom: 400,
					left: 0,
					right: 800,
					width: 800,
					height: 400,
				}),
			},
		});
		Object.defineProperty(link(), "getBoundingClientRect", {
			configurable: true,
			value: () => ({
				top: 500,
				bottom: 520,
				left: 20,
				right: 140,
				width: 120,
				height: 20,
			}),
		});
		scroller.scrollTop = 0;
		button(BACK_LABEL)?.click();
		await flush();
		// Centered: top(500) - portTop(0) - (clientHeight(400) - height(20)) / 2 = 310
		expect(scroller.scrollTop).toBe(310);
		expect(bars()).toHaveLength(0);
		expect(highlightedText()).toEqual([]);
		restore();
	});

	test("returns no-window without mutating Session Tabs in native view or non-root origin", async () => {
		conversation(
			"origin",
			'<div data-chat-node-key="reply-node"><p>the needle</p></div>',
			'<a id="ref-link" href="dsh://ref?q=needle">needle</a>',
		);
		const parentHit = [
			hit({
				sessionId: "parent" as SessionId,
				seq: 3,
				snippet: "needle parent",
			}),
		];
		const nativeHarness = createHarness({
			tabs: true,
			native: true,
			resolve: vi.fn(async () =>
				ok({ hits: parentHit, hasMore: false, truncatedLineage: false }),
			),
		});
		const restoreNative = nativeHarness.install();
		click(link());
		await flush();
		expect(nativeHarness.open).not.toHaveBeenCalled();
		expect(bars()[0]?.textContent).toContain(
			"Could not open the parent session window.",
		);
		restoreNative();

		document.body.innerHTML = "";
		conversation(
			"origin",
			'<div data-chat-node-key="reply-node"><p>the needle</p></div>',
			'<a id="ref-link" href="dsh://ref?q=needle">needle</a>',
		);
		const foreignRootHarness = createHarness({
			tabs: true,
			selectedId: "other" as SessionId,
			resolve: vi.fn(async () =>
				ok({ hits: parentHit, hasMore: false, truncatedLineage: false }),
			),
		});
		const restoreForeign = foreignRootHarness.install();
		click(link());
		await flush();
		expect(foreignRootHarness.open).not.toHaveBeenCalled();
		expect(bars()[0]?.textContent).toContain(
			"Could not open the parent session window.",
		);
		restoreForeign();
	});

	test("reopens parent subwindow when it was closed before Prev/Next", async () => {
		conversation(
			"origin",
			'<div data-chat-node-key="reply-node"><p>the needle</p></div>',
			'<a id="ref-link" href="dsh://ref?q=needle">needle</a>',
		);
		const overlayStacks = new Map<
			SessionId,
			readonly { readonly kind: "session"; readonly target: SessionId }[]
		>();
		const h = createHarness({
			tabs: true,
			overlayStacks,
			resolve: vi.fn(async () =>
				ok({
					hits: [
						hit({
							sessionId: "parent" as SessionId,
							seq: 3,
							snippet: "needle parent 3",
						}),
						hit({
							sessionId: "parent" as SessionId,
							seq: 1,
							snippet: "needle parent 1",
						}),
					],
					hasMore: false,
					truncatedLineage: false,
				}),
			),
		});
		h.setChat(
			"parent",
			chatOf([
				{ key: "p3", kind: "user", seq: 3 },
				{ key: "p1", kind: "user", seq: 1 },
			]),
		);
		const mountParent = () => {
			conversation(
				"parent",
				'<div data-chat-node-key="p3"><p>the needle parent 3</p></div><div data-chat-node-key="p1"><p>the needle parent 1</p></div>',
			);
		};
		h.open.mockImplementation(
			(_host: SessionId, target: { target: SessionId }) => {
				overlayStacks.set("origin" as SessionId, [
					{ kind: "session", target: target.target },
				]);
				mountParent();
			},
		);
		const restore = h.install();
		click(link());
		await flush();
		expect(h.open).toHaveBeenCalledTimes(1);

		// Simulate the user closing the parent window while the bar stays visible.
		overlayStacks.delete("origin" as SessionId);
		button(NEWER_LABEL)?.click();
		await flush();
		expect(h.open).toHaveBeenCalledTimes(2);
		expect(countText()).toBe("2 / 2");
		restore();
	});

	test("does not steal focus back when a slow jump finishes (R10)", async () => {
		addOrigin();
		const loadGate = Promise.withResolvers<void>();
		const h = createHarness();
		h.loadThrough.mockImplementationOnce(() => loadGate.promise);
		h.setChat(
			"origin",
			chatOf([
				{ key: "link-node", kind: "user", anchorSeq: 10 },
				{ key: "reply-node", kind: "assistant-step", finalSeq: 4 },
			]),
		);
		const input = document.createElement("input");
		document.body.append(input);
		const restore = h.install();
		click(link());
		await flush();
		input.focus();
		expect(document.activeElement).toBe(input);
		loadGate.resolve();
		await flush();
		expect(document.activeElement).toBe(input);
		restore();
	});

	test("Escape does not preempt foreground modal listeners or IME composition", async () => {
		conversation(
			"origin",
			'<div data-chat-node-key="reply-node"><p>the needle</p></div>',
			'<a id="ref-link" href="dsh://ref?q=needle">needle</a>',
		);
		const h = createHarness();
		h.setChat("origin", chatOf([{ key: "reply-node", kind: "user", seq: 4 }]));
		const restore = h.install();
		click(link());
		await flush();
		expect(bars()).toHaveLength(1);

		// A modal registered after the bar must own Escape when focus is outside the bar.
		const modal = document.createElement("div");
		document.body.append(modal);
		let modalClosed = false;
		const onModalKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented) {
				modalClosed = true;
			}
		};
		document.addEventListener("keydown", onModalKeyDown);
		modal.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Escape",
				bubbles: true,
				cancelable: true,
			}),
		);
		document.removeEventListener("keydown", onModalKeyDown);
		expect(modalClosed).toBe(true);
		expect(bars()).toHaveLength(1);

		// IME composition Escape inside the focused bar must not dismiss it.
		bars()[0].focus();
		bars()[0].dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Escape",
				isComposing: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(bars()).toHaveLength(1);
		restore();
	});

	test("cancels the previous resolve and jump when a newer click arrives", async () => {
		conversation(
			"origin",
			'<div data-chat-node-key="reply-node"><p>second needle</p></div><div data-chat-node-key="older-node"><p>first needle</p></div>',
			'<a id="ref-link" href="dsh://ref?q=first">first</a><a id="ref-link-two" href="dsh://ref?q=second">second</a>',
		);
		const firstPending = Promise.withResolvers<RemoteResult<ResolveResult>>();
		const secondPending = Promise.withResolvers<RemoteResult<ResolveResult>>();
		const signals: AbortSignal[] = [];
		const resolve = vi.fn((_request: ResolveRequest, signal: AbortSignal) => {
			signals.push(signal);
			return signals.length === 1
				? firstPending.promise
				: secondPending.promise;
		});
		const h = createHarness({ resolve });
		h.setChat(
			"origin",
			chatOf([
				{ key: "reply-node", kind: "assistant-step", finalSeq: 2 },
				{ key: "older-node", kind: "assistant-step", finalSeq: 1 },
			]),
		);
		const restore = h.install();
		const links = document.querySelectorAll("a");
		click(links[0] as HTMLAnchorElement);
		click(links[1] as HTMLAnchorElement);
		expect(signals[0].aborted).toBe(true);
		expect(signals[1].aborted).toBe(false);

		secondPending.resolve(
			ok({
				hits: [hit({ seq: 2, snippet: "second needle" })],
				hasMore: false,
				truncatedLineage: false,
			}),
		);
		await flush();
		expect(countText()).toBe("1 / 1");
		expect(highlightedText()).toEqual(["second"]);

		firstPending.resolve(
			ok({
				hits: [hit({ seq: 1, snippet: "first needle" })],
				hasMore: false,
				truncatedLineage: false,
			}),
		);
		await flush();
		expect(countText()).toBe("1 / 1");
		expect(highlightedText()).toEqual(["second"]);
		expect(h.retain).toHaveBeenCalledOnce();
		restore();
	});

	test("shows the zero-hit notice, mentions truncated lineage, and dismisses with Escape", async () => {
		addOrigin();
		const h = createHarness({
			resolve: vi.fn(async () =>
				ok({
					hits: [],
					hasMore: false,
					truncatedLineage: true,
				}),
			),
		});
		const restore = h.install();
		click(link());
		await flush();
		expect(noticeText()).toBe(
			'No match found for "the needle". Some parent sessions could not be searched (truncated lineage).',
		);
		expect(document.querySelector(".dsh-session-ref-count")).toBeNull();
		expect(highlightedText()).toEqual([]);
		expect(h.retain).not.toHaveBeenCalled();
		bars()[0].dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Escape",
				bubbles: true,
				cancelable: true,
			}),
		);
		expect(bars()).toHaveLength(0);
		restore();
	});

	test("degrades when a parent match needs the optional Session Tabs service", async () => {
		addOrigin();
		const h = createHarness({
			tabs: false,
			resolve: vi.fn(async () =>
				ok({
					hits: [hit({ sessionId: "parent" as SessionId })],
					hasMore: false,
					truncatedLineage: false,
				}),
			),
		});
		const restore = h.install();
		click(link());
		await flush();
		expect(noticeText()).toBe("Could not open the parent session window.");
		expect(h.retain).not.toHaveBeenCalled();
		restore();
	});

	test("reports a resolve failure without falling through to the browser", async () => {
		addOrigin();
		const h = createHarness({
			resolve: vi.fn(async () => {
				throw new Error("gateway down");
			}),
		});
		const spy = vi.spyOn(console, "error").mockImplementation(() => {});
		const restore = h.install();
		const event = click(link());
		await flush();
		expect(event.defaultPrevented).toBe(true);
		expect(noticeText()).toBe("Could not resolve this reference.");
		spy.mockRestore();
		restore();
	});
});
