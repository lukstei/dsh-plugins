import type { IncomingMessage, ServerResponse } from "node:http";
import vm from "node:vm";
import { Context } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import {
	apply,
	Config,
	DEFAULT_NOTIFY_EVENTS,
	SERVICE_WORKER_SCRIPT,
	type WebRoute,
} from "./index.ts";

describe("dsh-client-notify host service worker route", () => {
	it("registers /sw.js and /tsctl/sw.js exact routes on webServer", () => {
		const ctx = new Context();
		const registeredRoutes: WebRoute[] = [];

		ctx.provide("webServer", {
			register: (route: WebRoute) => {
				registeredRoutes.push(route);
				return () => {};
			},
		});

		apply(ctx);

		expect(registeredRoutes).toHaveLength(2);
		expect(registeredRoutes[0]?.path).toBe("/sw.js");
		expect(registeredRoutes[0]?.kind).toBe("exact");
		expect(registeredRoutes[1]?.path).toBe("/tsctl/sw.js");
		expect(registeredRoutes[1]?.kind).toBe("exact");
		expect(registeredRoutes.map((route) => route.auth)).toEqual([
			"anonymous",
			"anonymous",
		]);

		// Test handler response
		const headers: Record<string, string> = {};
		let responseBody = "";
		let responseStatus = 0;

		const mockReq = {} as unknown as IncomingMessage;
		const mockRes = {
			writeHead: vi.fn((status: number, hdrs: Record<string, string>) => {
				responseStatus = status;
				Object.assign(headers, hdrs);
			}),
			end: vi.fn((body: string) => {
				responseBody = body;
			}),
		} as unknown as ServerResponse;

		registeredRoutes[0]?.handler(mockReq, mockRes);

		expect(responseStatus).toBe(200);
		expect(headers["content-type"]).toBe(
			"application/javascript; charset=utf-8",
		);
		expect(headers["service-worker-allowed"]).toBe("/");
		expect(responseBody).toBe(SERVICE_WORKER_SCRIPT);
		expect(responseBody).toContain("notificationclick");
	});

	it("throws if webServer is not available", () => {
		const ctx = new Context();
		expect(() => apply(ctx)).toThrow();
	});
});

function createServiceWorkerHarness(
	clients: Array<{
		focus?: () => Promise<unknown>;
		postMessage?: (message: unknown) => void;
	}>,
) {
	let clickHandler:
		| ((event: {
				notification: { close: () => void; data?: unknown };
				action: string;
				waitUntil: (promise: Promise<unknown>) => void;
		  }) => void)
		| undefined;
	const self = {
		skipWaiting: vi.fn(),
		clients: {
			claim: vi.fn(() => Promise.resolve()),
			matchAll: vi.fn(() => Promise.resolve(clients)),
			openWindow: vi.fn(() => Promise.resolve()),
		},
		addEventListener: vi.fn((type: string, handler: typeof clickHandler) => {
			if (type === "notificationclick") clickHandler = handler;
		}),
	};
	vm.runInNewContext(SERVICE_WORKER_SCRIPT, { self });
	return {
		self,
		click(action: string, data?: unknown) {
			if (clickHandler === undefined) {
				throw new Error("notificationclick listener was not registered");
			}
			const close = vi.fn();
			let waited: Promise<unknown> | undefined;
			clickHandler({
				notification: { close, data },
				action,
				waitUntil: (promise) => {
					waited = promise;
				},
			});
			return { close, waited };
		},
	};
}

describe("dsh-client-notify service worker notificationclick", () => {
	it("focuses an existing client on a default click", async () => {
		const client = {
			focus: vi.fn(() => Promise.resolve()),
			postMessage: vi.fn(),
		};
		const harness = createServiceWorkerHarness([client]);
		const { close, waited } = harness.click("", { sessionId: "session-1" });
		await waited;
		expect(close).toHaveBeenCalledTimes(1);
		expect(client.postMessage).toHaveBeenCalledWith({
			type: "dsh-notify:focus",
			sessionId: "session-1",
		});
		expect(client.focus).toHaveBeenCalledTimes(1);
		expect(harness.self.clients.openWindow).not.toHaveBeenCalled();
	});

	it("posts approve/reject actions to all clients without focusing", async () => {
		const first = {
			focus: vi.fn(() => Promise.resolve()),
			postMessage: vi.fn(),
		};
		const second = {
			focus: vi.fn(() => Promise.resolve()),
			postMessage: vi.fn(),
		};
		const harness = createServiceWorkerHarness([first, second]);
		const { close, waited } = harness.click("approve", {
			interactionKey: "approval:1",
			sessionId: "session-1",
		});
		await waited;
		expect(close).toHaveBeenCalledTimes(1);
		for (const client of [first, second]) {
			expect(client.postMessage).toHaveBeenCalledWith({
				type: "dsh-notify:action",
				interactionKey: "approval:1",
				sessionId: "session-1",
				decision: "approve",
			});
			expect(client.focus).not.toHaveBeenCalled();
		}
		expect(harness.self.clients.openWindow).not.toHaveBeenCalled();
	});

	it("opens / when an approval action has no window clients", async () => {
		const harness = createServiceWorkerHarness([]);
		const { waited } = harness.click("reject", {
			interactionKey: "approval:1",
			sessionId: "session-1",
		});
		await waited;
		expect(harness.self.clients.openWindow).toHaveBeenCalledWith("/");
	});

	it("ignores malformed and unknown actions", () => {
		const harness = createServiceWorkerHarness([
			{ focus: vi.fn(), postMessage: vi.fn() },
		]);
		const malformed = harness.click("approve", { interactionKey: "" });
		expect(malformed.waited).toBeUndefined();
		const unknown = harness.click("later", {
			interactionKey: "approval:1",
			sessionId: "session-1",
		});
		expect(unknown.waited).toBeUndefined();
		expect(harness.self.clients.matchAll).not.toHaveBeenCalled();
		expect(harness.self.clients.openWindow).not.toHaveBeenCalled();
	});
});

describe("dsh-client-notify Config schema", () => {
	it("defaults both notifications and sound to all enabled", () => {
		const resolved = Config({});
		expect(resolved.notifications.get()).toEqual(DEFAULT_NOTIFY_EVENTS);
		expect(resolved.sound.get()).toEqual(DEFAULT_NOTIFY_EVENTS);
	});

	it("preserves explicit approval-only notifications with all sounds enabled", () => {
		const resolved = Config({
			notifications: {
				stop: false,
				permission: true,
				question: false,
				error: false,
			},
		});
		expect(resolved.notifications.get()).toEqual({
			stop: false,
			permission: true,
			question: false,
			error: false,
		});
		expect(resolved.sound.get()).toEqual(DEFAULT_NOTIFY_EVENTS);
	});
});
