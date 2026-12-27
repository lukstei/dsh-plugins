import assert from "node:assert/strict";
import { Context, Service } from "@deepseek-ai/cordis";
import type { SessionPendingInteraction } from "@deepseek-ai/dsh-client-ui-session/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, getSessionAlert, hasRecentMessage, inject } from "./index.ts";
import * as notifyModule from "./notify.ts";
import type { SoundEvent } from "./sound.ts";
import * as soundModule from "./sound.ts";

describe("dsh-client-notify status debouncing", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("debounces 'Agent stopped' notification during rapid workflow step transitions", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{ event: { type: "assistant/message", time: Date.now() } },
						],
					},
				}),
			},
		});

		const sid = "session-1" as SessionId;

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: [sid],
					byId: {
						[sid]: { displayTitle: "Fix search", updatedAt: Date.now() },
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatchStatus = statusListener;

		// Step 1 starts
		dispatchStatus(sid, true);
		expect(showSpy).not.toHaveBeenCalled();

		// Step 1 finishes (settles to idle)
		dispatchStatus(sid, false);
		expect(showSpy).not.toHaveBeenCalled();

		// Advance 300ms (workflow runner advances to Step 2 before 1000ms debounce expires)
		await vi.advanceTimersByTimeAsync(300);
		expect(showSpy).not.toHaveBeenCalled();

		// Step 2 starts
		dispatchStatus(sid, true);

		// Advance past 1000ms from Step 1 finish
		await vi.advanceTimersByTimeAsync(1000);
		expect(showSpy).not.toHaveBeenCalled();

		// Step 2 finishes (workflow completes all steps)
		dispatchStatus(sid, false);
		expect(showSpy).not.toHaveBeenCalled();

		// 500ms elapsed: still debouncing
		await vi.advanceTimersByTimeAsync(500);
		expect(showSpy).not.toHaveBeenCalled();

		// Debounce time reaches 3000ms: fires exactly once
		await vi.advanceTimersByTimeAsync(2500);
		expect(showSpy).toHaveBeenCalledTimes(1);
		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Agent stopped",
			"allDone",
			{ data: { sessionId: sid }, tag: `stop:${sid}`, renotify: true },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("does not notify when subagents stop", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
		});

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["subagent-1" as SessionId],
					byId: {
						"subagent-1": { origin: "subagent" },
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatchStatus = statusListener;
		const sid = "subagent-1" as SessionId;
		dispatchStatus(sid, true);
		dispatchStatus(sid, false);

		vi.advanceTimersByTime(4000);
		expect(showSpy).not.toHaveBeenCalled();
	});

	it("suppresses parent notification while child subagents are running", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{ event: { type: "assistant/message", time: Date.now() } },
						],
					},
				}),
			},
		});

		const sessionsSnapshot = {
			ids: ["parent-1" as SessionId, "subagent-1" as SessionId],
			byId: {
				"parent-1": {
					displayTitle: "Parent task",
					running: false,
					updatedAt: Date.now(),
				},
				"subagent-1": {
					origin: "subagent",
					parentId: "parent-1" as SessionId,
					running: true,
				},
			},
		};

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => sessionsSnapshot,
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatchStatus = statusListener;

		// Parent step completes and settles to idle, but child subagent is actively running
		dispatchStatus("parent-1" as SessionId, true);
		dispatchStatus("parent-1" as SessionId, false);

		await vi.advanceTimersByTimeAsync(5000);
		expect(showSpy).not.toHaveBeenCalled();

		// Subagent finishes
		sessionsSnapshot.byId["subagent-1"].running = false;
		dispatchStatus("subagent-1" as SessionId, true);
		dispatchStatus("subagent-1" as SessionId, false);

		// Debounce arms on parent: still silent at 2000ms
		await vi.advanceTimersByTimeAsync(2000);
		expect(showSpy).not.toHaveBeenCalled();

		// At 3000ms, parent notification fires
		await vi.advanceTimersByTimeAsync(1000);
		expect(showSpy).toHaveBeenCalledTimes(1);
		expect(showSpy).toHaveBeenCalledWith(
			"Parent task",
			"Agent stopped",
			"allDone",
			{ data: { sessionId: "parent-1" }, tag: "stop:parent-1", renotify: true },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("suppresses parent notification while an unretained subagent reports running via sessionStatus", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{ event: { type: "assistant/message", time: Date.now() } },
						],
					},
				}),
			},
		});

		const sessionsSnapshot = {
			ids: ["parent-1" as SessionId],
			byId: {
				"parent-1": {
					displayTitle: "Parent task",
					running: false,
					updatedAt: Date.now(),
				},
				// Catalog-only subagent row reports running: false when unretained.
				"subagent-1": {
					origin: "subagent",
					parentId: "parent-1" as SessionId,
					running: false,
				},
			},
		};

		const statuses = new Map<SessionId, { running: boolean }>([
			["subagent-1" as SessionId, { running: true }],
		]);

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => sessionsSnapshot,
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => statuses,
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatchStatus = statusListener;

		// Parent finishes while subagent is still running only in sessionStatus.
		dispatchStatus("parent-1" as SessionId, true);
		dispatchStatus("parent-1" as SessionId, false);
		await vi.advanceTimersByTimeAsync(5000);
		expect(showSpy).not.toHaveBeenCalled();

		// Subagent finishes in live sessionStatus.
		statuses.set("subagent-1" as SessionId, { running: false });
		dispatchStatus("subagent-1" as SessionId, true);
		dispatchStatus("subagent-1" as SessionId, false);

		await vi.advanceTimersByTimeAsync(3000);
		expect(showSpy).toHaveBeenCalledTimes(1);
		expect(showSpy).toHaveBeenCalledWith(
			"Parent task",
			"Agent stopped",
			"allDone",
			{ data: { sessionId: "parent-1" }, tag: "stop:parent-1", renotify: true },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("cancels parent debounce if a subsequent subagent starts running", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
		});

		const sessionsSnapshot = {
			ids: [
				"parent-1" as SessionId,
				"subagent-1" as SessionId,
				"subagent-2" as SessionId,
			],
			byId: {
				"parent-1": { running: false },
				"subagent-1": {
					origin: "subagent",
					parentId: "parent-1" as SessionId,
					running: false,
				},
				"subagent-2": {
					origin: "subagent",
					parentId: "parent-1" as SessionId,
					running: true,
				},
			},
		};

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => sessionsSnapshot,
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatchStatus = statusListener;

		// Subagent-1 finishes, parent is idle
		dispatchStatus("subagent-1" as SessionId, true);
		dispatchStatus("subagent-1" as SessionId, false);

		// Advance 1000ms into debounce
		vi.advanceTimersByTime(1000);
		expect(showSpy).not.toHaveBeenCalled();

		// Subagent-2 starts running
		dispatchStatus("subagent-2" as SessionId, true);

		// Advance well past 3000ms
		vi.advanceTimersByTime(5000);
		expect(showSpy).not.toHaveBeenCalled();
	});
});

describe("showBrowserNotification", () => {
	const originalNavigator = globalThis.navigator;

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		delete (globalThis as unknown as { window?: unknown }).window;
		delete (globalThis as unknown as { document?: unknown }).document;
		Object.defineProperty(globalThis, "navigator", {
			value: originalNavigator,
			configurable: true,
			writable: true,
		});
	});

	it("prefers ServiceWorker showNotification when registered", async () => {
		const showNotificationMock = vi.fn().mockResolvedValue(undefined);
		const getRegistrationMock = vi.fn().mockResolvedValue({
			showNotification: showNotificationMock,
		});

		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};

		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					getRegistration: getRegistrationMock,
				},
			},
			configurable: true,
			writable: true,
		});

		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";

		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"DeepSeek Harness",
			"Test message",
			"attention",
		);

		await Promise.resolve();
		await Promise.resolve();

		expect(showNotificationMock).toHaveBeenCalledWith("DeepSeek Harness", {
			body: "Test message",
			icon: "/favicon.svg",
		});
		expect(mockNotification).not.toHaveBeenCalled();
	});

	it("passes rich presentation fields to Service Worker showNotification", async () => {
		const showNotificationMock = vi.fn().mockResolvedValue(undefined);
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					getRegistration: vi.fn().mockResolvedValue({
						showNotification: showNotificationMock,
					}),
				},
			},
			configurable: true,
			writable: true,
		});
		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"Fix search",
			"Tool approval requested: bash",
			"attention",
			{
				actions: [
					{ action: "approve", title: "Allow" },
					{ action: "reject", title: "Reject" },
				],
				data: { interactionKey: "approval:1", sessionId: "session-1" },
				tag: "approval:session-1",
				renotify: true,
				requireInteraction: true,
			},
		);

		await vi.waitFor(() => {
			expect(showNotificationMock).toHaveBeenCalledWith("Fix search", {
				body: "Tool approval requested: bash",
				icon: "/favicon.svg",
				actions: [
					{ action: "approve", title: "Allow" },
					{ action: "reject", title: "Reject" },
				],
				data: { interactionKey: "approval:1", sessionId: "session-1" },
				tag: "approval:session-1",
				renotify: true,
				requireInteraction: true,
			});
		});
		expect(mockNotification).not.toHaveBeenCalled();
	});

	it("keeps the Notification constructor fallback plain", () => {
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
			writable: true,
		});
		const mockNotification = vi.fn().mockReturnValue({
			onclick: null,
			close: vi.fn(),
		});
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"Fix search",
			"Tool approval requested: bash",
			"attention",
			{
				actions: [{ action: "approve", title: "Allow" }],
				data: { interactionKey: "approval:1", sessionId: "session-1" },
				tag: "approval:session-1",
			},
		);

		expect(mockNotification).toHaveBeenCalledWith("Fix search", {
			body: "Tool approval requested: bash",
			icon: "/favicon.svg",
		});
	});

	it("falls back to Notification constructor when ServiceWorker is unavailable", async () => {
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};

		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
			writable: true,
		});

		const mockNotification = vi.fn().mockReturnValue({
			onclick: null,
			close: vi.fn(),
		});
		(mockNotification as unknown as { permission: string }).permission =
			"granted";

		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"DeepSeek Harness",
			"Direct message",
			"attention",
		);

		expect(mockNotification).toHaveBeenCalledWith("DeepSeek Harness", {
			body: "Direct message",
			icon: "/favicon.svg",
		});
	});

	it("handles constructor exception safely on platforms forbidding new Notification()", async () => {
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};

		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
			writable: true,
		});

		const mockNotification = vi.fn().mockImplementation(() => {
			throw new TypeError("Illegal constructor");
		});
		(mockNotification as unknown as { permission: string }).permission =
			"granted";

		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		expect(() => {
			notifyModule.showBrowserNotification(
				"DeepSeek Harness",
				"Error test",
				"attention",
			);
		}).not.toThrow();
	});

	it("uses navigator.serviceWorker.ready when getRegistration returns undefined", async () => {
		const showNotificationMock = vi.fn().mockResolvedValue(undefined);
		const getRegistrationMock = vi.fn().mockResolvedValue(undefined);

		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};

		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					getRegistration: getRegistrationMock,
					ready: Promise.resolve({
						showNotification: showNotificationMock,
					}),
				},
			},
			configurable: true,
			writable: true,
		});

		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";

		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"DeepSeek Harness",
			"Ready message",
			"attention",
		);

		await vi.waitFor(() => {
			expect(showNotificationMock).toHaveBeenCalledWith("DeepSeek Harness", {
				body: "Ready message",
				icon: "/favicon.svg",
			});
		});
		expect(mockNotification).not.toHaveBeenCalled();
	});

	it("does not suppress notifications on mobile devices even when document is focused and visible", () => {
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => true,
			hidden: false,
		};

		Object.defineProperty(globalThis, "navigator", {
			value: {
				maxTouchPoints: 5,
			},
			configurable: true,
			writable: true,
		});

		const mockNotification = vi.fn().mockReturnValue({
			onclick: null,
			close: vi.fn(),
		});
		(mockNotification as unknown as { permission: string }).permission =
			"granted";

		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			matchMedia: () => ({ matches: true }),
			focus: vi.fn(),
		};

		notifyModule.showBrowserNotification(
			"DeepSeek Harness",
			"Mobile alert",
			"attention",
		);

		expect(mockNotification).toHaveBeenCalledWith("DeepSeek Harness", {
			body: "Mobile alert",
			icon: "/favicon.svg",
		});
	});
});

describe("registerServiceWorker", () => {
	const originalNavigator = globalThis.navigator;

	afterEach(() => {
		Object.defineProperty(globalThis, "navigator", {
			value: originalNavigator,
			configurable: true,
			writable: true,
		});
	});

	it("calls navigator.serviceWorker.register with /sw.js", () => {
		const registerMock = vi.fn().mockReturnValue(Promise.resolve());
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					register: registerMock,
				},
			},
			configurable: true,
			writable: true,
		});

		notifyModule.registerServiceWorker();

		expect(registerMock).toHaveBeenCalledWith("/sw.js", { scope: "/" });
	});
});

describe("getSessionAlert", () => {
	it("returns question for standard questions", () => {
		const interaction: SessionPendingInteraction = {
			key: "q-1",
			kind: "question",
			sessionId: "s1" as SessionId,
		};
		expect(getSessionAlert(interaction)).toBe("question");
	});

	it("returns permission for approval interactions", () => {
		const interaction: SessionPendingInteraction = {
			key: "app-1",
			kind: "approval",
			sessionId: "s1" as SessionId,
		};
		expect(getSessionAlert(interaction)).toBe("permission");
	});

	it("returns permission for acp-permission key prefixes", () => {
		const interaction: SessionPendingInteraction = {
			key: "acp-permission:fs-1",
			kind: "question",
			sessionId: "s1" as SessionId,
		};
		expect(getSessionAlert(interaction)).toBe("permission");
	});

	it("returns permission for question interactions containing acp-permission question IDs", () => {
		const interaction = {
			key: "interaction-1",
			kind: "question",
			sessionId: "s1" as SessionId,
			questions: [{ id: "acp-permission:cmd-1" }],
		} as unknown as SessionPendingInteraction;
		expect(getSessionAlert(interaction)).toBe("permission");
	});

	it("handles non-object questions safely without throwing", () => {
		const interaction = {
			key: "interaction-null",
			kind: "question",
			sessionId: "s1" as SessionId,
			questions: [null, undefined, "not an object"],
		} as unknown as SessionPendingInteraction;
		expect(getSessionAlert(interaction)).toBe("question");
	});

	it("returns error for other non-plan-review interactions", () => {
		const interaction: SessionPendingInteraction = {
			key: "err-1",
			kind: "error",
			sessionId: "s1" as SessionId,
		};
		expect(getSessionAlert(interaction)).toBe("error");
	});

	it("returns undefined for plan-review interactions", () => {
		const interaction: SessionPendingInteraction = {
			key: "plan-1",
			kind: "plan-review",
			sessionId: "s1" as SessionId,
		};
		expect(getSessionAlert(interaction)).toBeUndefined();
	});
});

describe("showBrowserNotification sound routing", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		delete (globalThis as unknown as { window?: unknown }).window;
		delete (globalThis as unknown as { document?: unknown }).document;
	});

	it.each<SoundEvent>(["attention", "sessionDone", "allDone"])(
		"plays the requested %s sound",
		(sound) => {
			const playSpy = vi
				.spyOn(soundModule, "playSound")
				.mockImplementation(() => {});

			(globalThis as unknown as { document: unknown }).document = {
				hasFocus: () => false,
				hidden: true,
			};
			(globalThis as unknown as { window: unknown }).window = {
				Notification: { permission: "denied" },
			};

			notifyModule.showBrowserNotification("Title", "Message", sound);
			expect(playSpy).toHaveBeenCalledTimes(1);
			expect(playSpy).toHaveBeenCalledWith(sound);
		},
	);
});

describe("dsh-client-notify pending interaction alerts", () => {
	let showSpy: ReturnType<typeof vi.spyOn>;
	let snapshotMap: Map<
		SessionId,
		{ pendingInteraction?: SessionPendingInteraction }
	>;
	let statusListeners: Array<() => void>;

	beforeEach(() => {
		showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});
		snapshotMap = new Map();
		statusListeners = [];
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	function setupPlugin() {
		const ctx = new Context();
		ctx.provide("remote", {
			$on: () => () => {},
		});
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["session-1" as SessionId, "subagent-1" as SessionId],
					byId: {
						"session-1": { displayTitle: "Fix search", running: true },
						"subagent-1": {
							displayTitle: "Subagent task",
							origin: "subagent",
							parentId: "session-1",
						},
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: (id: SessionId) =>
				id === "subagent-1" ? ("subagent-addr" as never) : undefined,
		});
		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => snapshotMap,
				subscribe: (listener: () => void) => {
					statusListeners.push(listener);
					return () => {
						const idx = statusListeners.indexOf(listener);
						if (idx >= 0) statusListeners.splice(idx, 1);
					};
				},
			},
		});

		apply(ctx);
	}

	it("dispatches alert sound for questions", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "q-1",
				kind: "question",
				sessionId: "session-1" as SessionId,
				questions: [{ question: "Which file?" }],
			} as unknown as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Question: Which file?",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("dispatches alert sound for approvals", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "app-1",
				kind: "approval",
				sessionId: "session-1" as SessionId,
				toolName: "bash",
				answer: vi.fn().mockResolvedValue(undefined),
				answerable: true,
			} as unknown as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Tool approval requested: bash",
			"attention",
			{
				actions: [
					{ action: "approve", title: "Allow" },
					{ action: "reject", title: "Reject" },
				],
				data: { interactionKey: "app-1", sessionId: "session-1" },
				tag: "approval:session-1",
				renotify: true,
				requireInteraction: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("shows question-style approvals without action buttons", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "q-approval",
				kind: "question",
				sessionId: "session-1" as SessionId,
				questions: [
					{
						id: "scope",
						question: "Allow access?",
						intent: { kind: "approval", approve: "Allow", reject: "Deny" },
					},
				],
				answer: vi.fn().mockResolvedValue(undefined),
			} as unknown as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Tool approval requested: Allow access?",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("dispatches alert sound for ACP permissions using question text when available", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "acp-permission:read_file",
				kind: "question",
				sessionId: "session-1" as SessionId,
				questions: [{ question: "Read file .env?" }],
			} as unknown as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Tool approval requested: Read file .env?",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("falls back to tool when ACP permission has no question text", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "acp-permission:read_file",
				kind: "question",
				sessionId: "session-1" as SessionId,
			} as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Tool approval requested: tool",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("dispatches alert sound for other non-stop reasons / errors", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "err-1",
				kind: "execution-error",
				sessionId: "session-1" as SessionId,
			} as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Fix search",
			"Action required: execution-error",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("alerts for a subagent's request", () => {
		setupPlugin();
		snapshotMap.set("subagent-1" as SessionId, {
			pendingInteraction: {
				key: "app-sub",
				kind: "approval",
				sessionId: "subagent-1" as SessionId,
				toolName: "bash",
				answer: vi.fn().mockResolvedValue(undefined),
				answerable: true,
			} as unknown as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).toHaveBeenCalledWith(
			"Subagent task",
			"Tool approval requested: bash",
			"attention",
			{
				actions: [
					{ action: "approve", title: "Allow" },
					{ action: "reject", title: "Reject" },
				],
				data: { interactionKey: "app-sub", sessionId: "subagent-1" },
				tag: "approval:subagent-1",
				renotify: true,
				requireInteraction: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("ignores plan-review", () => {
		setupPlugin();
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				key: "plan-1",
				kind: "plan-review",
				sessionId: "session-1" as SessionId,
			} as SessionPendingInteraction,
		});

		for (const l of statusListeners) l();

		expect(showSpy).not.toHaveBeenCalled();
	});
});

describe("dsh-client-notify service worker approval actions", () => {
	const originalNavigator = globalThis.navigator;

	afterEach(() => {
		vi.restoreAllMocks();
		Object.defineProperty(globalThis, "navigator", {
			value: originalNavigator,
			configurable: true,
			writable: true,
		});
	});

	function setupPlugin(interaction: SessionPendingInteraction | undefined) {
		const sid = "session-1" as SessionId;
		const snapshotMap = new Map<
			SessionId,
			{ pendingInteraction?: SessionPendingInteraction }
		>();
		if (interaction !== undefined) {
			snapshotMap.set(sid, { pendingInteraction: interaction });
		}
		let onMessage: ((event: MessageEvent) => void) | undefined;
		const removeEventListener = vi.fn();
		const serviceWorker = {
			register: vi.fn(() => Promise.resolve()),
			addEventListener: vi.fn(
				(type: string, listener: (event: MessageEvent) => void) => {
					if (type === "message") onMessage = listener;
				},
			),
			removeEventListener,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: { serviceWorker },
			configurable: true,
			writable: true,
		});

		const ctx = new Context();
		ctx.provide("remote", { $on: () => () => {} });
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: [sid],
					byId: { [sid]: { displayTitle: "Fix search", running: false } },
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => snapshotMap,
				subscribe: () => () => {},
			},
		});
		apply(ctx);
		return { onMessage, serviceWorker };
	}

	it("answers the matching pending approval", () => {
		const answer = vi.fn().mockResolvedValue(undefined);
		const { onMessage } = setupPlugin({
			key: "approval:1",
			kind: "approval",
			sessionId: "session-1" as SessionId,
			toolName: "bash",
			answer,
			answerable: true,
		} as unknown as SessionPendingInteraction);

		onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "session-1",
				decision: "approve",
			},
		} as MessageEvent);

		expect(answer).toHaveBeenCalledWith("allowed-once");
	});

	it("maps reject to the rejected outcome", () => {
		const answer = vi.fn().mockResolvedValue(undefined);
		const { onMessage } = setupPlugin({
			key: "approval:1",
			kind: "approval",
			sessionId: "session-1" as SessionId,
			answer,
			answerable: true,
		} as unknown as SessionPendingInteraction);

		onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "session-1",
				decision: "reject",
			},
		} as MessageEvent);

		expect(answer).toHaveBeenCalledWith("rejected");
	});

	it("ignores stale, mismatched and malformed messages", () => {
		const answer = vi.fn().mockResolvedValue(undefined);
		const { onMessage } = setupPlugin({
			key: "approval:1",
			kind: "approval",
			sessionId: "session-1" as SessionId,
			answer,
			answerable: true,
		} as unknown as SessionPendingInteraction);

		onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "approval:2",
				sessionId: "session-1",
				decision: "approve",
			},
		} as MessageEvent);
		onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "session-2",
				decision: "approve",
			},
		} as MessageEvent);
		onMessage?.({
			data: { type: "dsh-notify:action", decision: "allow" },
		} as MessageEvent);

		expect(answer).not.toHaveBeenCalled();
	});

	it("ignores non-approval and already-settled interactions", () => {
		const questionAnswer = vi.fn().mockResolvedValue(undefined);
		const question = setupPlugin({
			key: "question:1",
			kind: "question",
			sessionId: "session-1" as SessionId,
			questions: [],
			answer: questionAnswer,
		} as unknown as SessionPendingInteraction);
		question.onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "question:1",
				sessionId: "session-1",
				decision: "approve",
			},
		} as MessageEvent);
		expect(questionAnswer).not.toHaveBeenCalled();

		const settledAnswer = vi.fn().mockResolvedValue(undefined);
		const settled = setupPlugin({
			key: "approval:1",
			kind: "approval",
			sessionId: "session-1" as SessionId,
			answer: settledAnswer,
			answerable: false,
		} as unknown as SessionPendingInteraction);
		settled.onMessage?.({
			data: {
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "session-1",
				decision: "approve",
			},
		} as MessageEvent);
		expect(settledAnswer).not.toHaveBeenCalled();
	});
});

describe("hasRecentMessage", () => {
	const page = (time: number) => ({
		ok: true,
		value: { records: [{ event: { type: "assistant/message", time } }] },
	});

	it("returns true when the last message is within the window", async () => {
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi.fn().mockResolvedValue(page(Date.now() - 5_000)),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-1" as SessionId);
		expect(result).toBe(true);
	});

	it("returns false when the last message is older than the window", async () => {
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi.fn().mockResolvedValue(page(Date.now() - 90_000)),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-1" as SessionId);
		expect(result).toBe(false);
	});

	it("ignores summary.updatedAt and reads the message log", async () => {
		const events = vi.fn().mockResolvedValue(page(Date.now() - 90_000));
		const ctx = new Context();
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					byId: { "sess-1": { updatedAt: Date.now() } },
				}),
			},
		});
		ctx.provide("remote", { session: { events } });

		const result = await hasRecentMessage(ctx, "sess-1" as SessionId);
		expect(result).toBe(false);
		expect(events).toHaveBeenCalledTimes(1);
	});

	it("returns false when session has no messages", async () => {
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi.fn().mockResolvedValue({ ok: true, value: { records: [] } }),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-empty" as SessionId);
		expect(result).toBe(false);
	});

	it("returns true when remote.session.events rejects", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi.fn().mockRejectedValue(new Error("RPC failure")),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-error" as SessionId);
		expect(result).toBe(true);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("returns true when remote.session.events resolves with an error", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi
					.fn()
					.mockResolvedValue({ ok: false, error: new Error("denied") }),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-denied" as SessionId);
		expect(result).toBe(true);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("reads one message page and skips trailing non-message records", async () => {
		const events = vi.fn().mockResolvedValue({
			ok: true,
			value: {
				records: [
					{ event: { type: "command/done", time: Date.now() } },
					{ event: { type: "tool/result", time: Date.now() } },
					{ event: { type: "assistant/message", time: Date.now() - 90_000 } },
				],
			},
		});
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", { session: { events } });

		const result = await hasRecentMessage(ctx, "sess-tail" as SessionId);

		expect(result).toBe(false);
		expect(events).toHaveBeenCalledWith(
			expect.objectContaining({ maxMessages: 1 }),
		);
	});

	it("reports a recent message even when non-message records trail it", async () => {
		const ctx = new Context();
		ctx.provide("sessions", { list: { getSnapshot: () => ({ byId: {} }) } });
		ctx.provide("remote", {
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{ event: { type: "assistant/message", time: Date.now() } },
							{ event: { type: "command/done", time: Date.now() } },
						],
					},
				}),
			},
		});

		const result = await hasRecentMessage(ctx, "sess-trailing" as SessionId);

		expect(result).toBe(true);
	});
});

describe("background script notification suppression", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("suppresses stop notification when a background script runs silently without messages", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{
								event: {
									type: "assistant/message",
									time: Date.now() - 300_000,
								},
							},
						],
					},
				}),
			},
		});

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["sess-bg" as SessionId],
					byId: {
						"sess-bg": {
							running: false,
							updatedAt: Date.now() - 300_000,
						},
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const sid = "sess-bg" as SessionId;

		// Background script starts
		statusListener(sid, true);
		// Background script finishes silent poll
		statusListener(sid, false);

		// Advance past 3000ms debounce
		await vi.advanceTimersByTimeAsync(3500);

		// Stop notification should be suppressed!
		expect(showSpy).not.toHaveBeenCalled();
	});

	it("fires stop notification when a background script emits waking prompt and assistant messages", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{
								event: {
									type: "assistant/message",
									time: Date.now(),
								},
							},
						],
					},
				}),
			},
		});

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["sess-bg" as SessionId],
					byId: {
						"sess-bg": {
							running: false,
							updatedAt: Date.now() - 300_000,
						},
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const sid = "sess-bg" as SessionId;

		// Script woke agent with prompt -> agent runs -> model produced assistant message
		statusListener(sid, true);
		statusListener(sid, false);

		await vi.advanceTimersByTimeAsync(3500);

		// Stop notification fires because assistant message was committed in the last minute
		expect(showSpy).toHaveBeenCalledTimes(1);
		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"allDone",
			{ data: { sessionId: sid }, tag: `stop:${sid}`, renotify: true },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("stays silent when a long run appended no chat message", async () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});

		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{
								event: {
									type: "assistant/message",
									time: Date.now() - 300_000,
								},
							},
						],
					},
				}),
			},
		});

		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["sess-long" as SessionId],
					byId: {
						"sess-long": {
							running: false,
							updatedAt: Date.now() - 300_000,
						},
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});

		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => new Map(),
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const sid = "sess-long" as SessionId;

		statusListener(sid, true);
		// Only the message window counts: subagent, print and gate steps append no chat message.
		await vi.advanceTimersByTimeAsync(120_000);
		expect(showSpy).not.toHaveBeenCalled();

		statusListener(sid, false);
		await vi.advanceTimersByTimeAsync(3500);

		expect(showSpy).not.toHaveBeenCalled();
	});
});

describe("dsh-client-notify stop sound selection", () => {
	const sid = "session-1" as SessionId;
	const otherId = "session-2" as SessionId;
	let showSpy: ReturnType<typeof vi.spyOn>;

	type SessionStatusMap = Map<
		SessionId,
		{ running?: boolean; pendingInteraction?: SessionPendingInteraction }
	>;

	beforeEach(() => {
		vi.useFakeTimers();
		showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	function setupPlugin(statuses: SessionStatusMap) {
		const ctx = new Context();
		let statusListener:
			| ((sessionId: SessionId, running: boolean) => void)
			| undefined;

		ctx.provide("remote", {
			$on: (
				_event: string,
				listener: (sessionId: SessionId, running: boolean) => void,
			) => {
				statusListener = listener;
				return () => {
					statusListener = undefined;
				};
			},
			session: {
				events: vi.fn().mockResolvedValue({
					ok: true,
					value: {
						records: [
							{ event: { type: "assistant/message", time: Date.now() } },
						],
					},
				}),
			},
		});
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["session-1" as SessionId, "session-2" as SessionId],
					byId: {
						"session-1": { running: false, updatedAt: Date.now() },
						"session-2": { running: false, updatedAt: Date.now() },
					},
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		ctx.provide("uiSession", {
			sessionStatus: {
				getSnapshot: () => statuses,
				subscribe: () => () => {},
			},
		});

		apply(ctx);

		assert.ok(statusListener);
		const dispatch = statusListener;
		return (running: boolean) => {
			dispatch(sid, running);
		};
	}

	it("plays allDone when no other session is running", async () => {
		const dispatch = setupPlugin(new Map([[sid, { running: false }]]));

		dispatch(true);
		dispatch(false);
		await vi.advanceTimersByTimeAsync(3500);

		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"allDone",
			{
				data: { sessionId: "session-1" },
				tag: "stop:session-1",
				renotify: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("plays sessionDone when another session is running", async () => {
		const dispatch = setupPlugin(
			new Map([
				[sid, { running: false }],
				[otherId, { running: true }],
			]),
		);

		dispatch(true);
		dispatch(false);
		await vi.advanceTimersByTimeAsync(3500);

		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"sessionDone",
			{
				data: { sessionId: "session-1" },
				tag: "stop:session-1",
				renotify: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("does not count a session waiting for input as running", async () => {
		const dispatch = setupPlugin(
			new Map([
				[sid, { running: false }],
				[
					otherId,
					{
						running: false,
						pendingInteraction: {
							key: "q-1",
							kind: "question",
							sessionId: otherId,
						} as SessionPendingInteraction,
					},
				],
			]),
		);

		dispatch(true);
		dispatch(false);
		await vi.advanceTimersByTimeAsync(3500);

		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"allDone",
			{
				data: { sessionId: "session-1" },
				tag: "stop:session-1",
				renotify: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("ignores the reporting session's own running flag", async () => {
		const dispatch = setupPlugin(new Map([[sid, { running: true }]]));

		dispatch(true);
		dispatch(false);
		await vi.advanceTimersByTimeAsync(3500);

		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"allDone",
			{
				data: { sessionId: "session-1" },
				tag: "stop:session-1",
				renotify: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});

	it("checks other running sessions when the notification fires", async () => {
		const statuses: SessionStatusMap = new Map([
			[sid, { running: false }],
			[otherId, { running: false }],
		]);
		const dispatch = setupPlugin(statuses);

		dispatch(true);
		dispatch(false);
		await vi.advanceTimersByTimeAsync(1000);

		statuses.set(otherId, { running: true });
		await vi.advanceTimersByTimeAsync(2500);

		expect(showSpy).toHaveBeenCalledWith(
			"DeepSeek Harness",
			"Agent stopped",
			"sessionDone",
			{
				data: { sessionId: "session-1" },
				tag: "stop:session-1",
				renotify: true,
			},
			expect.objectContaining({ notification: true, sound: true }),
		);
	});
});

describe("dsh-client-notify remote injection", () => {
	it("reads session events through the traced remote.session service", async () => {
		const events = vi
			.fn()
			.mockResolvedValue({ ok: true, value: { records: [] } });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const ctx = new Context();
		const sessionService = { events };

		// The gateway installs each remote namespace as its own traced service
		// from a sibling fiber, so `ctx.remote.session` resolves through
		// "remote.session" and needs that name in `inject`.
		class RemoteService extends Service {
			readonly session = sessionService;
			constructor(gatewayCtx: Context) {
				super(gatewayCtx, "remote");
			}
			$on(): () => void {
				return () => {};
			}
		}

		await ctx.plugin({
			name: "api-gateway",
			apply: (gatewayCtx) => {
				new RemoteService(gatewayCtx);
			},
		});
		await ctx.plugin({
			name: "api-session",
			apply: (sessionCtx) => {
				sessionCtx.provide("remote:session", sessionService);
			},
		});
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({ ids: [], byId: {} }),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		const sessionStatus = {
			getSnapshot: () => new Map(),
			subscribe: () => () => {},
		};
		ctx.provide("uiSession", { sessionStatus });
		ctx.provide("uiSession:sessionStatus", sessionStatus);
		ctx.provide("uiWorkspace", { openSession: vi.fn() });

		let pluginCtx: Context | undefined;
		await ctx.plugin({
			name: "dsh-client-notify",
			inject,
			apply: (child) => {
				pluginCtx = child;
				apply(child);
			},
		});

		const result = await hasRecentMessage(
			pluginCtx as Context,
			"sess-1" as SessionId,
		);
		expect(events).toHaveBeenCalledTimes(1);
		expect(warn).not.toHaveBeenCalled();
		expect(result).toBe(false);
	});
});

describe("showBrowserNotification delivery gating", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		delete (globalThis as unknown as { window?: unknown }).window;
		delete (globalThis as unknown as { document?: unknown }).document;
	});

	it("suppresses desktop notification while still playing sound when notification is false", () => {
		const playSpy = vi
			.spyOn(soundModule, "playSound")
			.mockImplementation(() => {});
		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
		});

		notifyModule.showBrowserNotification(
			"Title",
			"Agent stopped",
			"sessionDone",
			undefined,
			{ notification: false, sound: true },
		);

		expect(mockNotification).not.toHaveBeenCalled();
		expect(playSpy).toHaveBeenCalledWith("sessionDone");
	});

	it("shows desktop notification without playing sound when sound is false", () => {
		const playSpy = vi
			.spyOn(soundModule, "playSound")
			.mockImplementation(() => {});
		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
		});

		notifyModule.showBrowserNotification(
			"Title",
			"Tool approval requested: bash",
			"attention",
			undefined,
			{ notification: true, sound: false },
		);

		expect(mockNotification).toHaveBeenCalledTimes(1);
		expect(playSpy).not.toHaveBeenCalled();
	});

	it("skips both notification and sound when both are false", () => {
		const playSpy = vi
			.spyOn(soundModule, "playSound")
			.mockImplementation(() => {});
		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
		};

		notifyModule.showBrowserNotification(
			"Title",
			"Agent stopped",
			"allDone",
			undefined,
			{ notification: false, sound: false },
		);

		expect(mockNotification).not.toHaveBeenCalled();
		expect(playSpy).not.toHaveBeenCalled();
	});

	it("suppresses both desktop notification and sound when desktop tab is focused and visible", () => {
		const playSpy = vi
			.spyOn(soundModule, "playSound")
			.mockImplementation(() => {});
		const mockNotification = vi.fn();
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => true,
			hidden: false,
		};
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
		});

		notifyModule.showBrowserNotification(
			"Title",
			"Agent stopped",
			"sessionDone",
			undefined,
			{ notification: true, sound: true },
		);

		expect(mockNotification).not.toHaveBeenCalled();
		expect(playSpy).not.toHaveBeenCalled();
	});
});

describe("dsh-client-notify synced config gating", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	function createSyncedRef<T>(initial: T | undefined) {
		let current = initial;
		return {
			get: () => current,
			getSnapshot: () => current,
			subscribe: () => () => {},
			set(next: T | undefined) {
				current = next;
			},
		};
	}

	it("reads notifications and sound flags dynamically and falls back when undefined", () => {
		const showSpy = vi
			.spyOn(notifyModule, "showBrowserNotification")
			.mockImplementation(() => {});
		const snapshotMap = new Map<
			SessionId,
			{ pendingInteraction?: SessionPendingInteraction }
		>();
		const listeners: Array<() => void> = [];

		const ctx = new Context();
		ctx.provide("remote", { $on: () => () => {} });
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({
					ids: ["session-1" as SessionId],
					byId: { "session-1": { displayTitle: "Fix search", running: true } },
				}),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		const sessionStatus = {
			getSnapshot: () => snapshotMap,
			subscribe: (cb: () => void) => {
				listeners.push(cb);
				return () => {};
			},
		};
		ctx.provide("uiSession", { sessionStatus });
		ctx.provide("uiSession:sessionStatus", sessionStatus);

		const notificationsRef = createSyncedRef<
			| {
					stop: boolean;
					permission: boolean;
					question: boolean;
					error: boolean;
			  }
			| undefined
		>({
			stop: false,
			permission: true,
			question: false,
			error: false,
		});
		const soundRef = createSyncedRef<
			| {
					stop: boolean;
					permission: boolean;
					question: boolean;
					error: boolean;
			  }
			| undefined
		>(undefined);

		apply(ctx, {
			notifications: notificationsRef,
			sound: soundRef,
		});

		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				kind: "question",
				key: "q-1",
				sessionId: "session-1" as SessionId,
				questions: [{ question: "Continue?" }],
			} as unknown as SessionPendingInteraction,
		});
		for (const listener of listeners) listener();

		expect(showSpy).toHaveBeenLastCalledWith(
			"Fix search",
			"Question: Continue?",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: false, sound: true }),
		);

		notificationsRef.set({
			stop: false,
			permission: true,
			question: true,
			error: false,
		});
		snapshotMap.set("session-1" as SessionId, {
			pendingInteraction: {
				kind: "question",
				key: "q-2",
				sessionId: "session-1" as SessionId,
				questions: [{ question: "Deploy?" }],
			} as unknown as SessionPendingInteraction,
		});
		for (const listener of listeners) listener();

		expect(showSpy).toHaveBeenLastCalledWith(
			"Fix search",
			"Question: Deploy?",
			"attention",
			{ data: { sessionId: "session-1" } },
			expect.objectContaining({ notification: true, sound: true }),
		);
	});
});

describe("dsh-client-notify click-to-focus session", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		delete (globalThis as unknown as { window?: unknown }).window;
		delete (globalThis as unknown as { document?: unknown }).document;
	});

	it("invokes delivery.onClick on plain Notification onclick fallback", () => {
		let instance:
			| { onclick?: () => void; close: ReturnType<typeof vi.fn> }
			| undefined;
		const mockNotification = vi.fn().mockImplementation(function (this: {
			onclick?: () => void;
			close: ReturnType<typeof vi.fn>;
		}) {
			this.close = vi.fn();
			instance = this;
		});
		(mockNotification as unknown as { permission: string }).permission =
			"granted";
		const focusMock = vi.fn();
		const onClick = vi.fn();
		(globalThis as unknown as { document: unknown }).document = {
			hasFocus: () => false,
			hidden: true,
		};
		(globalThis as unknown as { window: unknown }).window = {
			Notification: mockNotification,
			focus: focusMock,
		};
		Object.defineProperty(globalThis, "navigator", {
			value: {},
			configurable: true,
		});

		notifyModule.showBrowserNotification(
			"Fix search",
			"Question: Continue?",
			"attention",
			{ data: { sessionId: "session-1" } },
			{ notification: true, sound: false, onClick },
		);

		expect(instance?.onclick).toBeTypeOf("function");
		instance?.onclick?.();
		expect(focusMock).toHaveBeenCalledTimes(1);
		expect(onClick).toHaveBeenCalledTimes(1);
		expect(instance?.close).toHaveBeenCalledTimes(1);
	});

	it("calls uiWorkspace.openSession on dsh-notify:focus service worker messages", () => {
		let messageListener: ((event: MessageEvent) => void) | undefined;
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					addEventListener: vi.fn(
						(type: string, listener: (event: MessageEvent) => void) => {
							if (type === "message") messageListener = listener;
						},
					),
					removeEventListener: vi.fn(),
				},
			},
			configurable: true,
		});

		const openSession = vi.fn();
		const ctx = new Context();
		ctx.provide("remote", { $on: () => () => {} });
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({ ids: [], byId: {} }),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		const sessionStatus = {
			getSnapshot: () => new Map(),
			subscribe: () => () => {},
		};
		ctx.provide("uiSession", { sessionStatus });
		ctx.provide("uiSession:sessionStatus", sessionStatus);
		ctx.provide("uiWorkspace", { openSession });

		apply(ctx);

		messageListener?.({
			data: { type: "dsh-notify:focus", sessionId: "session-42" },
		} as MessageEvent);

		expect(openSession).toHaveBeenCalledWith("session-42");
	});

	it("prefers sessionTabs.select when sessionTabs is mounted", async () => {
		let messageListener: ((event: MessageEvent) => void) | undefined;
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					addEventListener: vi.fn(
						(type: string, listener: (event: MessageEvent) => void) => {
							if (type === "message") messageListener = listener;
						},
					),
					removeEventListener: vi.fn(),
				},
			},
			configurable: true,
		});

		const openSession = vi.fn();
		const select = vi.fn();
		const ctx = new Context();
		ctx.provide("remote", { $on: () => () => {} });
		ctx.provide("sessions", {
			list: {
				getSnapshot: () => ({ ids: [], byId: {} }),
				subscribe: () => () => {},
			},
			subagentAddress: () => undefined,
		});
		const sessionStatus = {
			getSnapshot: () => new Map(),
			subscribe: () => () => {},
		};
		ctx.provide("uiSession", { sessionStatus });
		ctx.provide("uiSession:sessionStatus", sessionStatus);
		ctx.provide("uiWorkspace", { openSession });
		ctx.provide("sessionTabs", { select });

		apply(ctx);
		await new Promise((resolve) => setTimeout(resolve, 0));

		messageListener?.({
			data: { type: "dsh-notify:focus", sessionId: "session-99" },
		} as MessageEvent);

		expect(select).toHaveBeenCalledWith("session-99");
		expect(openSession).not.toHaveBeenCalled();
	});
});
