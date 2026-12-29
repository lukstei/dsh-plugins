/**
 * PURPOSE: Tests for the outcome mapping and the driver registry, including replay through the state core.
 * ALLOWED: sibling files of runner/, the state/ public surface.
 * FORBIDDEN: Imports from legacy files.
 */

import assert from "node:assert/strict";
import * as fc from "fast-check";
import { describe, test } from "vitest";
import { fold, type RunEvent, type RunningState } from "../state/index.ts";
import { DriverRegistry } from "./driver.ts";
import { outcomeToEvents, type StepOutcome } from "./outcome.ts";

const env = { runId: "r", owner: "s" };
const init = (stepCount: number): RunEvent => ({
	...env,
	type: "init",
	stepCount,
});
const running = (step: number, stepCount = 3): RunningState => {
	const { state } = fold(
		[
			init(stepCount),
			...Array.from(
				{ length: step },
				(_, i): RunEvent => ({ ...env, type: "step-completed", step: i }),
			),
		],
		"s",
	);
	assert.equal(state?.status, "running");
	return state as RunningState;
};
const base: StepOutcome = {
	finished: false,
	gated: false,
	signal: "none",
	inactiveContext: false,
	silentStop: false,
	error: undefined,
};

describe("outcomeToEvents", () => {
	test("a finished step completes; a late discard does not beat it", () => {
		const events = outcomeToEvents(running(1), {
			...base,
			finished: true,
			signal: "discard",
		});
		assert.deepEqual(events, [{ ...env, type: "step-completed", step: 1 }]);
	});
	test("a finished gated step pauses on the gate one step ahead", () => {
		const events = outcomeToEvents(running(1), {
			...base,
			finished: true,
			gated: true,
		});
		assert.deepEqual(events, [
			{ ...env, type: "paused", reason: { kind: "gate", resumeAt: 2 } },
		]);
	});
	test("discard beats pause and failure", () => {
		const [event] = outcomeToEvents(running(0), {
			...base,
			signal: "discard",
			inactiveContext: true,
			error: "boom",
		});
		assert.equal(event.type, "aborted");
	});
	test("pause signal, inactive context and silent stop are interruptions that beat failure", () => {
		for (const patch of [
			{ signal: "pause" as const },
			{ inactiveContext: true },
			{ silentStop: true },
		]) {
			assert.deepEqual(
				outcomeToEvents(running(2), { ...base, ...patch, error: "x" }),
				[
					{
						...env,
						type: "paused",
						reason: { kind: "interrupted", resumeAt: 2 },
					},
				],
			);
		}
	});
	test("a failure pauses with its error", () => {
		assert.deepEqual(outcomeToEvents(running(0), { ...base, error: "boom" }), [
			{
				...env,
				type: "paused",
				reason: { kind: "failed", resumeAt: 0, error: "boom" },
			},
		]);
	});
	test("every outcome yields events the reducer accepts", () => {
		const outcome = fc.record({
			finished: fc.boolean(),
			gated: fc.boolean(),
			signal: fc.constantFrom("none", "pause", "discard"),
			inactiveContext: fc.boolean(),
			silentStop: fc.boolean(),
			error: fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
		});
		fc.assert(
			fc.property(fc.integer({ min: 0, max: 2 }), outcome, (step, o) => {
				const state = running(step);
				const events = outcomeToEvents(state, o);
				const result = fold([init(3), ...history(step), ...events], "s");
				assert.deepEqual(result.issues, []);
			}),
			{ numRuns: 2000 },
		);
	});
});

function history(step: number): RunEvent[] {
	return Array.from(
		{ length: step },
		(_, i): RunEvent => ({ ...env, type: "step-completed", step: i }),
	);
}

describe("DriverRegistry", () => {
	test("admits one driver per session and frees the slot on release", () => {
		const registry = new DriverRegistry();
		const release = registry.claim("s");
		assert.ok(release);
		assert.equal(registry.claim("s"), undefined);
		assert.ok(registry.claim("other"));
		release();
		release();
		assert.ok(registry.claim("s"));
	});
	test("repairs a driver-less running run exactly when no driver is live", () => {
		const registry = new DriverRegistry();
		const state = running(1);
		assert.equal(registry.repair("s", state)?.type, "paused");
		registry.claim("s");
		assert.equal(registry.repair("s", state), undefined);
	});
});
