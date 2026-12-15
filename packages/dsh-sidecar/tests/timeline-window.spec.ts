import { describe, expect, it } from "vitest";
import {
	RECENT_ROWS,
	type RowClass,
	windowTimeline,
} from "../src/client/timeline-window.ts";

interface Row {
	readonly name: string;
	readonly kind: RowClass;
}

const row = (name: string, kind: RowClass): Row => ({ name, kind });
const classify = (entry: Row): RowClass => entry.kind;
const names = (rows: readonly Row[]): string[] => rows.map((r) => r.name);

describe("windowTimeline", () => {
	it("folds a past goal even when the other rows fit the window", () => {
		const flow = [
			row("goal", "goal"),
			row("q1", "countable"),
			row("open", "open"),
		];
		const window = windowTimeline(flow, classify, false);
		// A past goal folds under Show earlier even when everything else fits.
		expect(names(window.listed)).toEqual(["q1", "open"]);
		expect(window.earlierAvailable).toBe(true);
	});

	it("keeps the newest countable rows and every open row when collapsed", () => {
		const countable = Array.from({ length: RECENT_ROWS + 2 }, (_, index) =>
			row(`q${index + 1}`, "countable"),
		);
		const flow = [row("open", "open"), ...countable];
		const window = windowTimeline(flow, classify, false);
		expect(names(window.listed)).toEqual(["open", "q3", "q4", "q5"]);
		expect(window.earlierAvailable).toBe(true);
	});

	it("never lists resolved rows while collapsed, even with spare slots", () => {
		const flow = [row("resolved", "resolved"), row("q1", "countable")];
		const window = windowTimeline(flow, classify, false);
		expect(names(window.listed)).toEqual(["q1"]);
		expect(window.earlierAvailable).toBe(true);
	});

	it("does not count resolved rows toward the recent window", () => {
		const countable = Array.from({ length: RECENT_ROWS }, (_, index) =>
			row(`q${index + 1}`, "countable"),
		);
		const flow = [row("resolved", "resolved"), ...countable];
		const window = windowTimeline(flow, classify, false);
		expect(names(window.listed)).toEqual(["q1", "q2", "q3"]);
		expect(window.earlierAvailable).toBe(true);
	});

	it("lists the whole flow in order when expanded", () => {
		const flow = [
			row("goal", "goal"),
			row("resolved", "resolved"),
			row("q1", "countable"),
			row("open", "open"),
		];
		const window = windowTimeline(flow, classify, true);
		expect(names(window.listed)).toEqual(["goal", "resolved", "q1", "open"]);
		expect(window.earlierAvailable).toBe(true);
	});

	it("reports nothing to fold when every row is listed collapsed", () => {
		const flow = [row("open", "open"), row("q1", "countable")];
		const window = windowTimeline(flow, classify, false);
		expect(names(window.listed)).toEqual(["open", "q1"]);
		expect(window.earlierAvailable).toBe(false);
	});

	it("reports a fold for a past goal alone", () => {
		const flow = [row("old goal", "goal")];
		const window = windowTimeline(flow, classify, false);
		expect(window.listed).toEqual([]);
		expect(window.earlierAvailable).toBe(true);
	});
});
