import { describe, expect, it } from "vitest";
import {
	readSessionLog,
	type SessionEventRecord,
	type SessionLogSource,
} from "./session-log-refold.ts";

function sourceOf(events: readonly SessionEventRecord[]): SessionLogSource & {
	events: readonly SessionEventRecord[];
} {
	return {
		events,
		snapshotEvents() {
			return this.events;
		},
	};
}

describe("readSessionLog", () => {
	it("returns the append-ordered raw log the session exposes", () => {
		const events = [
			{ type: "session/title", data: { title: "demo" } },
			{ type: "command/run", data: { name: "wf-event", args: "{}" } },
		];
		expect(readSessionLog(sourceOf(events))).toEqual(events);
	});

	it("re-reads the log after an append", () => {
		const source = sourceOf([{ type: "session/title" }]);
		readSessionLog(source);
		source.events = [...source.events, { type: "command/run" }];
		expect(readSessionLog(source)).toHaveLength(2);
	});

	it("keeps two sessions' logs apart even at the same length", () => {
		const left = sourceOf([{ type: "session/title", data: { title: "left" } }]);
		const right = sourceOf([
			{ type: "session/title", data: { title: "right" } },
		]);
		expect(readSessionLog(left)).toEqual([
			{ type: "session/title", data: { title: "left" } },
		]);
		expect(readSessionLog(right)).toEqual([
			{ type: "session/title", data: { title: "right" } },
		]);
	});

	it("fails explicitly when the snapshot contract returns no array", () => {
		const source = {
			snapshotEvents: () => undefined,
		} as unknown as SessionLogSource;
		expect(() => readSessionLog(source)).toThrow(/no event array/u);
	});
});
