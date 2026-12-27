// @vitest-environment happy-dom
import type { ISession } from "@deepseek-ai/dsh-api-session-controller/client";
import type { UseChat } from "@deepseek-ai/dsh-client-ui-chat/client";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { KanbanMatchJump } from "../src/client/KanbanMatchJump.tsx";

const highlights = new Map<string, { readonly ranges: Range[] }>();
const loadThrough = vi.fn(async () => {});
let unmount: () => void;

beforeEach(() => {
	vi.useFakeTimers();
	highlights.clear();
	loadThrough.mockClear();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("CSS", { highlights, escape: (value: string) => value });
	vi.stubGlobal(
		"Highlight",
		class {
			readonly ranges: Range[];
			constructor(...ranges: Range[]) {
				this.ranges = ranges;
			}
		},
	);
});

afterEach(() => {
	act(() => unmount());
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Mount a transcript of raw rows and jump to seq 7, letting every retry run out. */
async function jumpTo(node: object | undefined, rows: string) {
	const nodes = new Map(node === undefined ? [] : [["row", node]]);
	const container = document.createElement("div");
	const root = createRoot(container);
	const children = null;
	unmount = () => root.unmount();
	act(() =>
		root.render(
			createElement(KanbanMatchJump, {
				jump: { seq: 7, query: "pool teardown" },
				open: true,
				// edge case: only the loader is exercised on the partial session
				history: { loadThrough } as unknown as ISession,
				// edge case: only the node store is read from the partial snapshot
				useChat: ((select: (chat: object) => unknown) =>
					select({ nodes })) as UseChat,
				children,
			}),
		),
	);
	// edge case: the rows stand in for DSH Chat's markup, which React does not manage here
	container
		.querySelector(".dsh-kanban-preview-jump")
		?.insertAdjacentHTML("beforeend", rows);
	await act(() => vi.advanceTimersByTimeAsync(5000));
	return {
		notice: container.querySelector('[role="status"]')?.textContent,
		marked: [...container.querySelectorAll("[data-kanban-match]")].map(
			(row) => row.id,
		),
		highlighted: highlights
			.get("dsh-kanban-match")
			?.ranges.map((range) => range.toString()),
		container,
	};
}

const assistant = (blocks: readonly object[]) => ({
	key: "row",
	kind: "assistant-step",
	visibility: "visible",
	data: { finalNode: { seq: 7 }, blocks },
});

const row = (id: string, text: string, part = "response") =>
	`<div id="${id}" data-chat-node-key="row" data-chat-group-part="${part}"><p>${text}</p></div>`;

describe("KanbanMatchJump", () => {
	test("lands on the reply, not the reasoning, and cleans up on disposal", async () => {
		const result = await jumpTo(
			assistant([{ kind: "text", text: "The pool teardown is fixed." }]),
			row("thinking", "pool teardown", "reasoning") +
				row("reply", "The pool teardown is fixed."),
		);
		expect([result.notice, result.marked, result.highlighted]).toEqual([
			undefined,
			["reply"],
			["pool", "teardown"],
		]);

		act(() => unmount());
		unmount = () => {};
		expect(highlights.size).toBe(0);
	});

	test("gives up with a notice when history never yields the message", async () => {
		const result = await jumpTo(undefined, "");
		expect(result.notice).toBe("Could not show this match in the preview.");
		expect(loadThrough).toHaveBeenCalledWith(7);
		expect(loadThrough.mock.calls.length).toBeLessThanOrEqual(15);
	});
});
