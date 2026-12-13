// @vitest-environment happy-dom
import type { StoredEntry } from "@deepseek-ai/dsh-client-ui-slots";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	PANEL_STORAGE_KEY,
	projectSections,
	SessionPanelStore,
	sessionPanelStore,
} from "../src/client/panel-store.ts";

/** One section registration as the slot ledger stores it. */
function section(
	id: string | undefined,
	label: string | undefined,
	order?: number,
): StoredEntry {
	return {
		component: () => null,
		options: {
			...(id === undefined ? undefined : { id }),
			...(label === undefined ? undefined : { label }),
			...(order === undefined ? undefined : { order }),
		},
	};
}

beforeEach(() => {
	localStorage.removeItem(PANEL_STORAGE_KEY);
});

afterEach(() => {
	sessionPanelStore.clear();
});

describe("projectSections", () => {
	it("orders sections by ascending order and keeps registration order for ties", () => {
		expect(
			projectSections([
				section("last", "Last", 50),
				section("first", "First", -10),
				section("second", "Second"),
				section("third", "Third"),
			]),
		).toEqual([
			{ id: "first", label: "First" },
			{ id: "second", label: "Second" },
			{ id: "third", label: "Third" },
			{ id: "last", label: "Last" },
		]);
	});

	it("resolves a label thunk at read time", () => {
		const sections = projectSections([
			{ component: () => null, options: { id: "a", label: () => "Sidecar" } },
		]);
		expect(sections).toEqual([{ id: "a", label: "Sidecar" }]);
	});

	it("leaves out a section without an id or a title", () => {
		expect(
			projectSections([
				section(undefined, "No id"),
				section("no-label", undefined),
				section("empty-label", ""),
				section("kept", "Kept"),
			]),
		).toEqual([{ id: "kept", label: "Kept" }]);
	});
});

describe("SessionPanelStore", () => {
	it("shows the panel by default and persists a close", () => {
		const store = new SessionPanelStore();
		expect(store.getSnapshot()).toEqual({
			measured: false,
			docked: true,
			open: true,
			sections: [],
		});

		store.toggle();
		expect(store.getSnapshot().open).toBe(false);
		expect(localStorage.getItem(PANEL_STORAGE_KEY)).toBe("false");
		expect(new SessionPanelStore().getSnapshot().open).toBe(false);

		store.toggle();
		expect(localStorage.getItem(PANEL_STORAGE_KEY)).toBe("true");
		expect(new SessionPanelStore().getSnapshot().open).toBe(true);
	});

	it("keeps the default for a stored value that is not a close", () => {
		localStorage.setItem(PANEL_STORAGE_KEY, "garbage");
		expect(new SessionPanelStore().getSnapshot().open).toBe(true);
	});

	it("starts the floating card hidden and keeps the docked choice apart", () => {
		const store = new SessionPanelStore();
		store.setDocked(false);
		expect(store.getSnapshot().open).toBe(false);

		store.toggle();
		expect(store.getSnapshot().open).toBe(true);
		store.toggle();
		// Closing the floating card does not hide the docked one.
		expect(localStorage.getItem(PANEL_STORAGE_KEY)).toBeNull();
		store.setDocked(true);
		expect(store.getSnapshot().open).toBe(true);
	});

	it("counts the first measurement even when it confirms the docked default", () => {
		const store = new SessionPanelStore();
		store.setDocked(true);
		expect(store.getSnapshot().measured).toBe(true);
	});

	it("publishes only when the roster changes", () => {
		const store = new SessionPanelStore();
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});
		const sections = [{ id: "sidecar", label: "Sidecar" }];

		store.setSections(sections);
		const afterFirst = store.getSnapshot();
		expect(afterFirst.sections).toEqual(sections);
		expect(notifications).toBe(1);

		// The same content in a fresh array is not a change.
		store.setSections([{ id: "sidecar", label: "Sidecar" }]);
		expect(store.getSnapshot()).toBe(afterFirst);
		expect(notifications).toBe(1);

		store.setSections([{ id: "sidecar", label: "Renamed" }]);
		expect(store.getSnapshot().sections).toEqual([
			{ id: "sidecar", label: "Renamed" },
		]);
		expect(notifications).toBe(2);
	});

	it("drops the roster on dispose and resets everything on clear", () => {
		const store = new SessionPanelStore();
		store.setSections([{ id: "sidecar", label: "Sidecar" }]);
		store.dispose();
		expect(store.getSnapshot().sections).toEqual([]);

		store.setOpen(false);
		store.clear();
		expect(store.getSnapshot()).toEqual({
			measured: false,
			docked: true,
			open: true,
			sections: [],
		});
		expect(localStorage.getItem(PANEL_STORAGE_KEY)).toBeNull();
	});
});
