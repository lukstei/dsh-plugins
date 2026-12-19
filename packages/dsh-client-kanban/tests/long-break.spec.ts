import { afterEach, describe, expect, it, vi } from "vitest";
import {
	isLongBreak,
	LAST_ACTIVE_STORAGE_KEY,
	LONG_BREAK_MS,
	readLastActive,
	resetBoardAfterLongBreak,
	writeLastActive,
} from "../src/client/long-break.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("long break", () => {
	it("needs a stored timestamp at least the break long", () => {
		const now = 1_000_000_000_000;
		expect(isLongBreak(undefined, now)).toBe(false);
		expect(isLongBreak(Number.NaN, now)).toBe(false);
		expect(isLongBreak(now - LONG_BREAK_MS + 1, now)).toBe(false);
		expect(isLongBreak(now - LONG_BREAK_MS, now)).toBe(true);
		expect(isLongBreak(now + LONG_BREAK_MS, now)).toBe(false);
	});

	it("stores and reads the last active timestamp", () => {
		const storage = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
		});
		expect(readLastActive()).toBeUndefined();
		writeLastActive(1234);
		expect(storage.get(LAST_ACTIVE_STORAGE_KEY)).toBe("1234");
		expect(readLastActive()).toBe(1234);
		storage.set(LAST_ACTIVE_STORAGE_KEY, "not-a-number");
		expect(readLastActive()).toBeUndefined();
	});

	it("ignores unavailable or failing storage", () => {
		expect(readLastActive()).toBeUndefined();
		writeLastActive(1234);
		vi.stubGlobal("localStorage", {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("quota");
			},
		});
		expect(readLastActive()).toBeUndefined();
		expect(() => writeLastActive(1234)).not.toThrow();
	});

	it("selects the board only after a long break in Kanban mode", () => {
		const now = 2 * LONG_BREAK_MS;
		const selectBoard = vi.fn();
		expect(
			resetBoardAfterLongBreak({
				lastActiveAt: 0,
				now,
				sidebarMode: "workspaces",
				selectBoard,
			}),
		).toBe(false);
		expect(
			resetBoardAfterLongBreak({
				lastActiveAt: now - 1000,
				now,
				sidebarMode: "kanban",
				selectBoard,
			}),
		).toBe(false);
		expect(selectBoard).not.toHaveBeenCalled();
		expect(
			resetBoardAfterLongBreak({
				lastActiveAt: 0,
				now,
				sidebarMode: "kanban",
				selectBoard,
			}),
		).toBe(true);
		expect(selectBoard).toHaveBeenCalledOnce();
	});
});
