/**
 * PURPOSE: Scenario and seeded property tests for the pure state core (spec sections 5 and 8).
 * ALLOWED: sibling files of state/, node:fs for the import-boundary check.
 * FORBIDDEN: Imports from legacy files.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, test } from "vitest";
import {
	fold,
	type RunEvent,
	type RunState,
	reduce,
	repairOrphan,
	selectorsForTest,
	waveItemKey,
} from "./test-support.ts";

const R = "run-1";
const O = "s1";
const env = { runId: R, owner: O };
const init = (stepCount = 3): RunEvent => ({ ...env, type: "init", stepCount });
const done = (step: number): RunEvent => ({
	...env,
	type: "step-completed",
	step,
});
const gate = (resumeAt: number): RunEvent => ({
	...env,
	type: "paused",
	reason: { kind: "gate", resumeAt },
});
const interrupted = (resumeAt: number): RunEvent => ({
	...env,
	type: "paused",
	reason: { kind: "interrupted", resumeAt },
});
const failed = (resumeAt: number): RunEvent => ({
	...env,
	type: "paused",
	reason: { kind: "failed", resumeAt, error: "boom" },
});
const resumed: RunEvent = { ...env, type: "resumed" };
const aborted: RunEvent = { ...env, type: "aborted" };

const last = (log: readonly RunEvent[], owner = O): RunState => {
	const { state } = fold(log, owner);
	assert.ok(state);
	return state;
};

describe("scenarios", () => {
	test("happy path completes after the last step", () => {
		assert.equal(last([init(), done(0), done(1), done(2)]).status, "completed");
	});

	test("gate pause resumes at the stored position, not step+1 recomputed", () => {
		const s = last([init(), done(0), gate(2), resumed]);
		assert.equal(s.status, "running");
		assert.equal(s.status === "running" && s.step, 2);
	});

	test("interrupted and failed pauses re-run the paused step", () => {
		for (const pause of [interrupted(1), failed(1)]) {
			const s = last([init(), done(0), pause, resumed]);
			assert.equal(s.status === "running" && s.step, 1);
		}
	});

	test("gate on the last step resumes into completed", () => {
		assert.equal(
			last([init(2), done(0), gate(2), resumed]).status,
			"completed",
		);
	});

	test("abort is terminal and keeps outputs; later events are reported and ignored", () => {
		const log: RunEvent[] = [
			init(),
			{ ...env, type: "output", name: "a", value: "1" },
			aborted,
			resumed,
			done(0),
		];
		const { state, issues } = fold(log, O);
		assert.equal(state?.status, "aborted");
		assert.deepEqual(state?.outputs, { a: "1" });
		assert.equal(issues.length, 2);
	});

	test("completion beats a late abort", () => {
		const { state, issues } = fold([init(1), done(0), aborted], O);
		assert.equal(state?.status, "completed");
		assert.equal(issues.length, 1);
	});

	test("wave progress survives a pause and resume, and is cleared when the step completes", () => {
		const wave: RunEvent = {
			...env,
			type: "wave-item-done",
			item: "0:a",
			value: "x",
		};
		const s = last([init(), wave, interrupted(0), resumed]);
		assert.deepEqual(s.status === "running" && s.wave?.done, { "0:a": "x" });
		assert.equal(
			last([init(), wave, done(0)]).status === "running" &&
				(last([init(), wave, done(0)]) as { wave: unknown }).wave,
			undefined,
		);
	});

	test("a gate pause drops the gated step's wave results but keeps later steps'", () => {
		const item = (step: number): RunEvent => ({
			...env,
			type: "wave-item-done",
			item: waveItemKey(step, undefined),
			value: "x",
		});
		const paused = last([init(), item(0), item(1), gate(1)]);
		assert.equal(paused.status, "paused");
		assert.deepEqual(paused.status === "paused" && paused.wave?.done, {
			"1:_": "x",
		});
		const resumedState = last([init(), item(0), gate(1), resumed]);
		assert.equal(
			resumedState.status === "running" && resumedState.wave,
			undefined,
		);
	});

	test("completing a step keeps the wave results of later steps", () => {
		const item = (step: number): RunEvent => ({
			...env,
			type: "wave-item-done",
			item: waveItemKey(step, undefined),
			value: "x",
		});
		const s = last([init(), item(0), item(1), done(0)]);
		assert.deepEqual(s.status === "running" && s.wave?.done, { "1:_": "x" });
	});

	test("a failed wave item that later succeeds moves to done", () => {
		const s = last([
			init(),
			{ ...env, type: "wave-item-failed", item: "a", error: "e" },
			{ ...env, type: "wave-item-done", item: "a", value: "v" },
		]);
		assert.deepEqual(s.status === "running" && s.wave, {
			done: { a: "v" },
			failed: {},
		});
	});

	test("a late output after a pause is kept; after completion it is ignored", () => {
		const out: RunEvent = { ...env, type: "output", name: "k", value: "v" };
		assert.deepEqual(last([init(), interrupted(0), out]).outputs, { k: "v" });
		assert.deepEqual(last([init(1), done(0), out]).outputs, {});
	});

	test("another owner's and another run's events never touch the run (D9)", () => {
		const foreign: RunEvent[] = [
			{ runId: "other", owner: "parent", type: "init", stepCount: 5 },
			{ runId: "other", owner: "parent", type: "aborted" },
		];
		assert.equal(fold([...foreign, init()], O).state?.runId, R);
		assert.equal(fold([...foreign], O).state, undefined);
		const { state, issues } = fold(
			[init(), { runId: "other", owner: O, type: "aborted" }],
			O,
		);
		assert.equal(state?.status, "running");
		assert.equal(issues.length, 1, "same-owner foreign runId is reported (D6)");
		assert.equal(
			fold([{ ...env, type: "output", name: "a", value: "1" }], O).issues
				.length,
			1,
		);
	});

	test("a pause whose resumeAt contradicts the step or kind is rejected and cannot skip a step (D5)", () => {
		const bad = [gate(1), gate(3), interrupted(2), interrupted(0), failed(2)];
		for (const pause of bad) {
			const { state, issues } = fold([init(2), done(0), pause, resumed], O);
			assert.equal(issues.length, 2, JSON.stringify(pause));
			assert.equal(state?.status, "running");
			assert.equal(state?.status === "running" && state.step, 1);
		}
	});

	test("the latest init of the owner defines the current run; outputs never cross runs", () => {
		const second = { runId: "run-2", owner: O };
		const s = last([
			init(),
			{ ...env, type: "output", name: "a", value: "old" },
			{ ...second, type: "init", stepCount: 2 },
		]);
		assert.equal(s.runId, "run-2");
		assert.deepEqual(s.outputs, {});
	});

	test("malformed events are reported, not thrown", () => {
		const { state, issues } = fold([init(), { type: "nope" }, null], O);
		assert.equal(state?.status, "running");
		assert.equal(issues.length, 2);
	});

	test("liveness repair: only a driver-less running run becomes interrupted at its current step", () => {
		const running = last([init(), done(0)]);
		const event = repairOrphan(running, false);
		assert.deepEqual(event?.type === "paused" && event.reason, {
			kind: "interrupted",
			resumeAt: 1,
		});
		assert.equal(repairOrphan(running, true), undefined);
		assert.equal(repairOrphan(last([init(), gate(1)]), false), undefined);
	});

	test("selectors answer every status and pause kind", () => {
		const {
			canResume,
			canDiscard,
			isTerminal,
			resumeAt,
			offerSaveOutput,
			stepDisplay,
		} = selectorsForTest;
		const table: ReadonlyArray<{
			name: string;
			log: RunEvent[];
			want: [boolean, boolean, boolean, number | undefined, boolean];
			display: string[];
		}> = [
			{
				name: "running",
				log: [init(3), done(0)],
				want: [false, true, false, undefined, true],
				display: ["done", "running", "pending"],
			},
			{
				name: "gate",
				log: [init(3), gate(1)],
				want: [true, true, false, 1, false],
				display: ["paused", "pending", "pending"],
			},
			{
				name: "interrupted",
				log: [init(3), done(0), interrupted(1)],
				want: [true, true, false, 1, false],
				display: ["done", "paused", "pending"],
			},
			{
				name: "failed",
				log: [init(3), done(0), failed(1)],
				want: [true, true, false, 1, false],
				display: ["done", "failed", "pending"],
			},
			{
				name: "aborted",
				log: [init(3), done(0), aborted],
				want: [false, false, true, undefined, false],
				display: ["done", "aborted", "pending"],
			},
			{
				name: "completed",
				log: [init(2), done(0), done(1)],
				want: [false, false, true, undefined, false],
				display: ["done", "done"],
			},
		];
		for (const row of table) {
			const state = last(row.log);
			assert.deepEqual(
				[
					canResume(state),
					canDiscard(state),
					isTerminal(state),
					resumeAt(state),
					offerSaveOutput(state),
				],
				row.want,
				row.name,
			);
			assert.deepEqual(stepDisplay(state), row.display, row.name);
		}
	});
});

const ownEvent = (runId: string, owner: string): fc.Arbitrary<RunEvent> => {
	const e = { runId, owner };
	const small = fc.integer({ min: 0, max: 4 });
	const name = fc.constantFrom("a", "b", "c");
	return fc.oneof(
		{
			weight: 1,
			arbitrary: fc
				.integer({ min: 1, max: 4 })
				.map((stepCount): RunEvent => ({ ...e, type: "init", stepCount })),
		},
		{
			weight: 3,
			arbitrary: small.map(
				(step): RunEvent => ({ ...e, type: "step-completed", step }),
			),
		},
		{
			weight: 2,
			arbitrary: fc
				.tuple(name, fc.string())
				.map(
					([n, value]): RunEvent => ({ ...e, type: "output", name: n, value }),
				),
		},
		{
			weight: 1,
			arbitrary: name.map(
				(item): RunEvent => ({
					...e,
					type: "wave-item-done",
					item,
					value: "x",
				}),
			),
		},
		{
			weight: 1,
			arbitrary: name.map(
				(item): RunEvent => ({
					...e,
					type: "wave-item-failed",
					item,
					error: "e",
				}),
			),
		},
		{
			weight: 2,
			arbitrary: fc
				.tuple(fc.constantFrom("gate", "interrupted", "failed"), small)
				.map(
					([kind, resumeAt]): RunEvent => ({
						...e,
						type: "paused",
						reason:
							kind === "failed"
								? { kind, resumeAt, error: "x" }
								: { kind, resumeAt },
					}),
				),
		},
		{ weight: 2, arbitrary: fc.constant<RunEvent>({ ...e, type: "resumed" }) },
		{ weight: 1, arbitrary: fc.constant<RunEvent>({ ...e, type: "aborted" }) },
	);
};

/** One `init` followed by arbitrary events; extra inits are excluded because the fold treats them as a new run. */
const ownLog = fc
	.tuple(
		fc.integer({ min: 1, max: 4 }),
		fc.array(
			ownEvent(R, O).filter((e) => e.type !== "init"),
			{ maxLength: 14 },
		),
	)
	.map(([stepCount, events]): RunEvent[] =>
		alignPauses([init(stepCount), ...events]),
	);

/** Rewrites each pause's `resumeAt` to the value D5 requires for the live step, so generated pauses are legal. */
function alignPauses(log: readonly RunEvent[]): RunEvent[] {
	let live: RunState | undefined;
	return log.map((event) => {
		const aligned: RunEvent =
			event.type === "paused" && live?.status === "running"
				? {
						...event,
						reason: {
							...event.reason,
							resumeAt:
								event.reason.kind === "gate" ? live.step + 1 : live.step,
						},
					}
				: event;
		const r = reduce(live, aligned);
		if (r.ok) live = r.state;
		return aligned;
	});
}

function assertValid(state: RunState): void {
	assert.ok(state.stepCount > 0);
	if (state.status === "completed") {
		assert.deepEqual(Object.keys(state).sort(), [
			"outputs",
			"owner",
			"runId",
			"status",
			"stepCount",
		]);
		return;
	}
	assert.ok(state.step >= 0 && state.step < state.stepCount, "step in range");
	if (state.status === "paused") {
		assert.equal(
			state.reason.resumeAt,
			state.reason.kind === "gate" ? state.step + 1 : state.step,
		);
		assert.equal("error" in state.reason, state.reason.kind === "failed");
	}
	if (state.status === "aborted") assert.equal("wave" in state, false);
}

describe("properties (fast-check)", () => {
	const NUM_RUNS = 10_000;

	test("every prefix folds to a valid state; terminals are absorbing; replay equals live reduction", () => {
		fc.assert(
			fc.property(ownLog, (log) => {
				let live: RunState | undefined;
				let terminal: RunState | undefined;
				log.forEach((event, i) => {
					const r = reduce(live, event);
					if (r.ok) live = r.state;
					if (terminal) assert.deepEqual(live, terminal, "terminal changed");
					if (
						live &&
						(live.status === "completed" || live.status === "aborted")
					)
						terminal = live;
					const folded = fold(log.slice(0, i + 1), O).state;
					assert.deepEqual(folded, live, `replay mismatch at ${i}`);
					if (folded) assertValid(folded);
				});
			}),
			{ numRuns: NUM_RUNS },
		);
	});

	test("foreign owners and runs never change the fold", () => {
		const foreign = fc
			.tuple(
				fc.constantFrom("other", R),
				fc.constantFrom("parent", O),
				ownEvent(R, O),
			)
			.filter(([runId, owner]) => !(runId === R && owner === O))
			.map(([runId, owner, e]): RunEvent => ({ ...e, runId, owner }))
			// A foreign init for the same owner legitimately replaces the run.
			.filter((e) => !(e.type === "init" && e.owner === O));
		fc.assert(
			fc.property(
				ownLog,
				fc.array(foreign, { maxLength: 14 }),
				(own, noise) => {
					const mixed = own.flatMap((e, i): RunEvent[] =>
						noise[i] ? [e, noise[i]] : [e],
					);
					assert.deepEqual(fold(mixed, O).state, fold(own, O).state);
				},
			),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe("import boundary", () => {
	test("state/ imports only zod, node builtins and its own files", () => {
		const dir = dirname(fileURLToPath(import.meta.url));
		for (const file of readdirSync(dir).filter(
			(f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"),
		)) {
			const src = readFileSync(join(dir, file), "utf8");
			for (const m of src.matchAll(/(?:from|import)\s+"([^"]+)"/g)) {
				const spec = m[1] as string;
				const ok =
					spec === "zod" ||
					spec.startsWith("node:") ||
					/^\.\/[\w-]+\.ts$/.test(spec);
				assert.ok(ok, `${file} imports ${spec}`);
			}
		}
	});
});
