import type { WorkspaceId } from "@deepseek-ai/dsh-api-workspace-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { describe, expect, it } from "vitest";
import { KanbanSearchViewStore } from "../src/client/search-state.ts";

const sid = (id: string) => id as SessionId;
const wid = (id: string) => id as WorkspaceId;

describe("KanbanSearchViewStore", () => {
	it("starts empty", () => {
		expect(new KanbanSearchViewStore().getSnapshot()).toEqual({ query: "" });
	});

	it("keeps the query and the focused result for the next reader", () => {
		const store = new KanbanSearchViewStore();
		store.set({ query: "auth", focusedId: sid("s1") });
		expect(store.getSnapshot()).toEqual({
			query: "auth",
			focusedId: sid("s1"),
		});
	});

	it("drops the focused result when the query is cleared", () => {
		const store = new KanbanSearchViewStore();
		store.set({ query: "auth", focusedId: sid("s1") });
		store.set({ query: "", focusedId: sid("s1") });
		expect(store.getSnapshot()).toEqual({ query: "" });
	});

	it("keeps the results scroll offset for the same query and resets it on a new one", () => {
		const store = new KanbanSearchViewStore();
		expect(store.getResultsScrollTop()).toBe(0);
		store.setResultsScrollTop(140);
		store.set({ query: "auth" });
		expect(store.getResultsScrollTop()).toBe(0);
		store.setResultsScrollTop(140);
		store.set({ query: "auth", focusedId: sid("s1") });
		expect(store.getResultsScrollTop()).toBe(140);
		store.set({ query: "" });
		expect(store.getResultsScrollTop()).toBe(0);
	});

	it("keeps the offset and the raw text for a whitespace-only query edit", () => {
		const store = new KanbanSearchViewStore();
		store.set({ query: "auth" });
		store.setResultsScrollTop(140);
		store.set({ query: "  auth  " });
		expect(store.getResultsScrollTop()).toBe(140);
		expect(store.getSnapshot()).toEqual({ query: "  auth  " });
	});

	it("resets the offset on a workspace change and keeps it for the same workspace", () => {
		const store = new KanbanSearchViewStore();
		store.set({ query: "auth", workspaceId: wid("ws-1") });
		store.setResultsScrollTop(140);
		store.set({
			query: "auth",
			workspaceId: wid("ws-1"),
			focusedId: sid("s1"),
		});
		expect(store.getResultsScrollTop()).toBe(140);
		store.set({ query: "auth", workspaceId: wid("ws-2") });
		expect(store.getResultsScrollTop()).toBe(0);
		store.setResultsScrollTop(90);
		store.set({ query: "auth", workspaceId: "ungrouped" });
		expect(store.getResultsScrollTop()).toBe(0);
	});

	it("keeps the mode only while a query is present and resets the offset when it changes", () => {
		const store = new KanbanSearchViewStore();
		store.set({ query: "auth", mode: "user" });
		expect(store.getSnapshot()).toEqual({ query: "auth", mode: "user" });
		store.setResultsScrollTop(140);
		store.set({ query: "auth", mode: "user", focusedId: sid("s1") });
		expect(store.getResultsScrollTop()).toBe(140);
		store.set({ query: "auth", mode: "assistant" });
		expect(store.getResultsScrollTop()).toBe(0);
		store.setResultsScrollTop(90);
		store.set({ query: "  auth  ", mode: "assistant" });
		expect(store.getResultsScrollTop()).toBe(90);
		expect(store.getSnapshot()).toEqual({
			query: "  auth  ",
			mode: "assistant",
		});
		store.set({ query: "", mode: "assistant" });
		expect(store.getSnapshot()).toEqual({ query: "" });
	});
});
