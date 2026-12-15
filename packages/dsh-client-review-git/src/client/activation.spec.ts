import assert from "node:assert/strict";
import { Context, type Plugin } from "@deepseek-ai/cordis";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type { TabOverlay } from "@lukstei/dsh-client-session-tabs/client-contract";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import { afterEach, expect, test, vi } from "vitest";
import * as zod from "zod";

afterEach(() => vi.unstubAllGlobals());

function isClientPlugin(value: unknown): value is Plugin.Object<void> {
	return (
		typeof value === "object" &&
		value !== null &&
		"apply" in value &&
		typeof value.apply === "function" &&
		"inject" in value &&
		Array.isArray(value.inject) &&
		value.inject.every((service: unknown) => typeof service === "string")
	);
}

const scope: PresentedReviewScope = {
	kind: "commit",
	repository: "/repo",
	commit: {
		sha: "a".repeat(40),
		subject: "Commit title",
		author: "Author",
		date: "2026-10-25T10:00:00Z",
	},
};

test.each(["absent", "before", "after"])(
	"dsh-client-review client activation with SessionTabs arriving: %s",
	async (splitTiming) => {
		const withSplit = splitTiming !== "absent";
		vi.resetModules();
		let clientPlugin: unknown;
		vi.stubGlobal("window", {
			__ModuleLoader__: {
				load: ({
					factory,
				}: {
					id: string;
					factory: (require: (mod: string) => unknown) => unknown;
				}) => {
					clientPlugin = factory((mod: string) => {
						if (mod === "react-dom") return ReactDOM;
						if (mod === "zod") return zod;
						if (mod === "react") {
							return React;
						}
						if (mod === "react/jsx-runtime") {
							return jsxRuntime;
						}
						if (mod === "@deepseek-ai/dsh-client-ui-primitives") {
							return {
								DiffBlock: () => null,
								Tooltip: ({ children }: { children: React.ReactNode }) =>
									children,
								Button: ({
									icon,
									...props
								}: React.ComponentProps<"button"> & {
									icon: React.ReactNode;
								}) =>
									React.createElement(
										"button",
										{ type: "button", ...props },
										icon,
									),
								IconBranchOutlineRegular: ({ size }: { size: number }) =>
									React.createElement("svg", { width: size, height: size }),
							};
						}
						return {};
					});
				},
			},
		});

		// @ts-expect-error Bundle output has no generated declaration file
		await import("../../dist/client.js");
		assert(isClientPlugin(clientPlugin));

		const ctx = new Context();
		const registeredSlots: Array<{
			name: string;
			key?: string;
			id?: string;
			inject?: () => {
				openReview: (sessionId: SessionId, scope: PresentedReviewScope) => void;
				canOpen: () => boolean;
			};
		}> = [];
		const registeredFactories: Array<{ name: string }> = [];
		const openOverlay = vi.fn();
		const overlays = new Map<SessionId, TabOverlay>();
		const provideSplit = () =>
			ctx.provide("sessionTabs", {
				getSnapshot: () => ({ overlays }),
				subscribe: () => () => {},
				open: openOverlay,
				closeOverlay: vi.fn(),
			});
		if (splitTiming === "before") provideSplit();

		const registeredEvents: unknown[] = [];
		ctx.provide("documentPreviews", { candidates: () => [] });
		ctx.provide("uiConversation", {
			events: {
				register: (definition: unknown) => {
					registeredEvents.push(definition);
					return () => {};
				},
			},
		});
		ctx.provide("remote.workspaceFiles", { readBytes: vi.fn() });
		ctx.provide("sidebarRight", { openResource: vi.fn() });

		ctx.provide("slots", {
			inject: (_key: string, cb: () => () => void) => cb(),
			register: (
				def: {
					name: string;
					key?: string;
					id?: string;
					order?: number;
					inject?: () => {
						openReview: (
							sessionId: SessionId,
							scope: PresentedReviewScope,
						) => void;
						canOpen: () => boolean;
					};
				},
				_component?: React.ComponentType<unknown>,
			) => {
				const validSlots = new Set([
					"conversation.chat.turnTail",
					"tool.call.toolview",
				]);
				if (!validSlots.has(def.name)) {
					throw new Error(`Undeclared slot registration: ${def.name}`);
				}
				registeredSlots.push(def);
				return () => {};
			},
			registerFactory: (def: {
				name: string;
				inject: (sessionId: string) => { api: object };
			}) => {
				if (def.name !== "gitdiff.review") {
					throw new Error(`Undeclared factory registration: ${def.name}`);
				}
				registeredFactories.push(def);
				return () => {};
			},
		});

		ctx.provide("remote", {
			$mount: async () => {
				ctx.provide("remote.workspaceReview", {});
				return () => {};
			},
		});

		const fiber = ctx.plugin(clientPlugin);
		try {
			await fiber.await();
			if (splitTiming === "after") {
				provideSplit();
				await vi.waitFor(() =>
					expect(
						registeredSlots
							.filter((slot) => slot.name === "conversation.chat.turnTail")
							.every((slot) => slot.inject?.().canOpen()),
					).toBe(withSplit),
				);
			}

			// 2 is FiberState.ACTIVE
			expect(fiber.state).toBe(2);

			expect(registeredFactories.map((factory) => factory.name)).toEqual([
				"gitdiff.review",
			]);
			expect(registeredEvents).toHaveLength(1);

			const reviewCards = registeredSlots.filter(
				(slot) => slot.name === "conversation.chat.turnTail",
			);
			expect(reviewCards).toHaveLength(1);
			const toolViews = registeredSlots.filter(
				(slot) => slot.name === "tool.call.toolview",
			);
			expect(toolViews).toHaveLength(1);
			expect(toolViews[0].key).toBe("git_review_present");

			const injected = reviewCards[0].inject?.();
			assert(injected);
			expect(injected.canOpen()).toBe(withSplit);
			injected.openReview(SessionId("owning-session"), scope);
			if (withSplit) {
				expect(openOverlay).toHaveBeenCalledExactlyOnceWith(
					SessionId("owning-session"),
					{
						kind: "slot",
						slotName: "gitdiff.review",
						title: "repo · aaaaaaa · Commit title",
						props: { scope },
						badge: "Review",
					},
				);
			} else {
				expect(openOverlay).not.toHaveBeenCalled();
			}
		} finally {
			await fiber.dispose();
		}
	},
);
