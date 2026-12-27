/**
 * PURPOSE: Pure unit tests for durable wf-subagent-output records on the parent session log.
 * ALLOWED: In-memory fake sessions and lossless JSON assertions.
 */

import assert from "node:assert/strict";
import type { Session } from "@deepseek-ai/dsh-session";
import { assertLosslessJson } from "@lukstei/dsh-util/json";
import { describe, it } from "vitest";
import type { RunState } from "./state/index.ts";
import {
	activeSubagentContract,
	declaredStringOutputNames,
	hasSubagentContractRecord,
	readSubagentOutputs,
	SUBAGENT_OUTPUT_RECORD_NAME,
	saveSubagentOutput,
	writeSubagentOutputRecord,
} from "./subagent-output.ts";

function fakeSession(): {
	session: Session;
	events: { type: string; data: unknown }[];
} {
	const events: { type: string; data: unknown }[] = [];
	const session = {
		append(type: string, data: unknown) {
			assertLosslessJson(data);
			events.push({ type, data });
		},
	} as unknown as Session;
	return { session, events };
}

function runningState(runId: string): RunState {
	return {
		runId,
		owner: "parent-1",
		status: "running",
		step: 0,
		stepCount: 1,
		outputs: {},
	} as unknown as RunState;
}

describe("subagent-output durable records", () => {
	it("declaredStringOutputNames returns only type: string keys", () => {
		assert.deepEqual(declaredStringOutputNames(undefined), []);
		assert.deepEqual(
			declaredStringOutputNames({
				report: { type: "file", path: "r.md", base: "workspace" },
				verdict: { type: "string" },
				summary: { type: "string", description: "short" },
			}),
			["verdict", "summary"],
		);
	});

	it("opens, reads, overwrites (last write wins), and closes contracts", () => {
		const { session, events } = fakeSession();
		const run = runningState("run-1");

		writeSubagentOutputRecord(session, {
			kind: "contract",
			childId: "child-a",
			runId: "run-1",
			stepKey: "step-0",
			allowedNames: ["verdict", "notes"],
			active: true,
		});
		assert.equal(hasSubagentContractRecord(events, "child-a"), true);
		assert.equal(hasSubagentContractRecord(events, "child-b"), false);
		assert.deepEqual(activeSubagentContract(events, "child-a", run), {
			childId: "child-a",
			runId: "run-1",
			stepKey: "step-0",
			allowedNames: ["verdict", "notes"],
		});

		// Reject undeclared name and empty value without appending a value record
		const before = events.length;
		const badName = saveSubagentOutput({
			parentSession: session,
			parentEvents: events,
			parentRunState: run,
			childId: "child-a",
			name: "report",
			value: "x",
		});
		assert.equal(badName.success, false);
		assert.match(badName.message, /not a declared string output/);
		const empty = saveSubagentOutput({
			parentSession: session,
			parentEvents: events,
			parentRunState: run,
			childId: "child-a",
			name: "verdict",
			value: "",
		});
		assert.equal(empty.success, false);
		assert.match(empty.message, /cannot be empty/);
		assert.equal(events.length, before);

		// Valid saves and overwrite
		assert.equal(
			saveSubagentOutput({
				parentSession: session,
				parentEvents: events,
				parentRunState: run,
				childId: "child-a",
				name: "verdict",
				value: "draft",
			}).success,
			true,
		);
		assert.equal(
			saveSubagentOutput({
				parentSession: session,
				parentEvents: events,
				parentRunState: run,
				childId: "child-a",
				name: "verdict",
				value: "pass",
			}).success,
			true,
		);
		assert.deepEqual(readSubagentOutputs(events, "child-a", "step-0"), {
			verdict: "pass",
		});
		// Different child or stepKey is isolated
		assert.deepEqual(readSubagentOutputs(events, "child-b", "step-0"), {});
		assert.deepEqual(readSubagentOutputs(events, "child-a", "step-1"), {});

		// Close contract -> fails closed
		writeSubagentOutputRecord(session, {
			kind: "contract",
			childId: "child-a",
			runId: "run-1",
			stepKey: "step-0",
			allowedNames: [],
			active: false,
		});
		assert.equal(activeSubagentContract(events, "child-a", run), undefined);
		const closed = saveSubagentOutput({
			parentSession: session,
			parentEvents: events,
			parentRunState: run,
			childId: "child-a",
			name: "notes",
			value: "late",
		});
		assert.equal(closed.success, false);
		// Record name stays distinct from parent wf-run
		assert.equal(
			events.every(
				(e) =>
					e.type !== "command/run" ||
					(e.data as { name: string }).name === SUBAGENT_OUTPUT_RECORD_NAME,
			),
			true,
		);
	});

	it("invalidates orphaned active contract when parent run is not running or runId differs", () => {
		const { session, events } = fakeSession();
		writeSubagentOutputRecord(session, {
			kind: "contract",
			childId: "child-x",
			runId: "run-1",
			stepKey: "step-0",
			allowedNames: ["verdict"],
			active: true,
		});
		assert.equal(
			activeSubagentContract(events, "child-x", undefined),
			undefined,
		);
		assert.equal(
			activeSubagentContract(events, "child-x", {
				...runningState("run-1"),
				status: "paused",
			} as RunState),
			undefined,
		);
		assert.equal(
			activeSubagentContract(events, "child-x", runningState("run-2")),
			undefined,
		);
	});
});
