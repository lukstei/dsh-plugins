import { CommandId } from "@deepseek-ai/dsh-commands";
import type {
	Session,
	SessionEvent,
	SessionEventMap,
} from "@deepseek-ai/dsh-session";
import { describe, expect, it } from "vitest";
import { commandRuns } from "../folds.ts";
import { appendPluginRecord } from "./plugin-record.ts";

interface Append {
	readonly type: "command/run" | "command/done";
	readonly data: unknown;
}

/**
 * A one-method structural session: the primitive only calls `append`, and a real
 * `Session` would need two more packages just to construct a log here.
 */
function recordingSession(): { session: Session; appends: Append[] } {
	const appends: Append[] = [];
	const session = {
		append(type: Append["type"], data: unknown): readonly [] {
			appends.push({ type, data });
			return [];
		},
	} as unknown as Session;
	return { session, appends };
}

function runOf(appends: readonly Append[]): SessionEventMap["command/run"] {
	return appends[0].data as SessionEventMap["command/run"];
}

function doneOf(appends: readonly Append[]): SessionEventMap["command/done"] {
	return appends[1].data as SessionEventMap["command/done"];
}

describe("appendPluginRecord", () => {
	it("appends a run and its done with the same id, name, args and text", () => {
		const { session, appends } = recordingSession();
		const id = appendPluginRecord(session, {
			name: "plugin-demo",
			args: '{"turn":1}',
			done: { kind: "success", text: "demo recorded" },
		});

		expect(appends.map((entry) => entry.type)).toEqual([
			"command/run",
			"command/done",
		]);
		const run = runOf(appends);
		const done = doneOf(appends);
		expect(run).toEqual({
			commandId: id,
			name: "plugin-demo",
			args: '{"turn":1}',
			source: { kind: "user" },
		});
		expect(done).toEqual({
			commandId: id,
			kind: "success",
			text: "demo recorded",
		});
		expect(run.commandId).toBe(done.commandId);
	});

	it("derives `<name>-<uuid>` ids and keeps two calls distinct", () => {
		const { session, appends } = recordingSession();
		const first = appendPluginRecord(session, {
			name: "plugin-demo",
			args: "null",
		});
		const second = appendPluginRecord(session, {
			name: "plugin-demo",
			args: "null",
		});

		expect(first).toMatch(/^plugin-demo-[0-9a-f-]{36}$/);
		expect(second).toMatch(/^plugin-demo-[0-9a-f-]{36}$/);
		expect(first).not.toBe(second);
		expect(runOf(appends).commandId).toBe(first);
	});

	it("uses the caller's command id when it encodes meaning", () => {
		const { session, appends } = recordingSession();
		const commandId = CommandId("plugin-demo-stable");
		const returned = appendPluginRecord(session, {
			name: "plugin-demo",
			args: "null",
			commandId,
			done: { kind: "error" },
		});

		expect(returned).toBe(commandId);
		expect(runOf(appends).commandId).toBe(commandId);
		expect(doneOf(appends).kind).toBe("error");
	});

	it("writes no done for a run-only record and omits an unsupplied text", () => {
		const { session, appends } = recordingSession();
		appendPluginRecord(session, { name: "plugin-marker", args: "" });
		expect(appends.map((entry) => entry.type)).toEqual(["command/run"]);
		expect(runOf(appends).args).toBe("");

		const second = recordingSession();
		appendPluginRecord(second.session, {
			name: "plugin-demo",
			args: "null",
			done: { kind: "success" },
		});
		expect(Object.hasOwn(doneOf(second.appends), "text")).toBe(false);
	});

	it("round-trips the appended run through the public command reader", () => {
		const { session, appends } = recordingSession();
		appendPluginRecord(session, {
			name: "plugin-demo",
			args: '{"turn":3,"callId":"c1"}',
			done: { kind: "success", text: "demo recorded" },
		});

		const events = appends.map((entry, seq) => ({
			type: entry.type,
			seq,
			time: seq,
			data: entry.data,
		})) as unknown as SessionEvent[];
		const runs = [...commandRuns(events, "plugin-demo")];

		expect(runs).toHaveLength(1);
		expect(runs[0].args).toBe('{"turn":3,"callId":"c1"}');
		expect(runs[0].payload).toEqual({ turn: 3, callId: "c1" });
	});
});
