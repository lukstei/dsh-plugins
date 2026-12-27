/**
 * PURPOSE: Tests for the new step loop against in-memory ports.
 * ALLOWED: runner/ and state/ files, the parser, document types.
 * FORBIDDEN: Imports from legacy runner/effects/fold/transitions files.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import { parseWorkflowDocument } from "../parser.ts";
import { fold, type RunEvent } from "../state/index.ts";
import type { SubagentDispatchResult, WorkflowInvocation } from "../types.ts";
import {
	type DisplayRecord,
	type RunPorts,
	SubagentFailure,
	type SubagentRequest,
} from "./ports.ts";
import { type RunResult, runSteps } from "./run.ts";

const OWNER = "s";
const RUN = "r";
const invocation: WorkflowInvocation = {
	targetPath: "t.yaml",
	runId: RUN,
	resolvedArgs: {},
};

interface Harness {
	readonly log: unknown[];
	readonly records: DisplayRecord[];
	readonly prompts: string[];
	readonly ports: RunPorts;
	readonly calls: SubagentRequest[];
	/** Replaceable behaviour of the subagent port. */
	agent: (
		request: SubagentRequest,
		signal: AbortSignal,
	) => Promise<SubagentDispatchResult> | SubagentDispatchResult;
}

type Turn = (
	harness: Harness,
	promptText: string,
) => Promise<{ readonly stopped: boolean }> | { readonly stopped: boolean };

function harness(stepCount: number, turn: Turn, written = new Set<string>()) {
	const log: unknown[] = [
		{ runId: RUN, owner: OWNER, type: "init", stepCount },
	];
	const records: DisplayRecord[] = [];
	const prompts: string[] = [];
	const self: Harness = {
		log,
		records,
		prompts,
		calls: [],
		agent: (request) => ({ outputText: `out:${request.stepLabel}` }),
		ports: {
			state: () => fold(log, OWNER).state,
			append: (event) => {
				log.push(event);
			},
			record: (record) => {
				records.push(record);
			},
			dispatchPrompt: async (promptText) => {
				prompts.push(promptText);
				return turn(self, promptText);
			},
			modelShortcuts: {},
			dispatchSubagent: async (request, signal) => {
				self.calls.push(request);
				return self.agent(request, signal);
			},
			checkFileWritten: async (path) => written.has(path),
			resolveOutputPath: (path) => `/base/${path}`,
			ensureScratchDirectory: async () => "/scratch",
		},
	};
	return self;
}

const run = (
	h: Harness,
	yaml: string,
	signal: AbortSignal = new AbortController().signal,
): Promise<RunResult> =>
	runSteps({
		ports: h.ports,
		doc: parseWorkflowDocument(yaml),
		invocation,
		signal,
		action: "execution",
	});

const finalState = (h: Harness) => {
	const result = fold(h.log, OWNER);
	assert.deepEqual(result.issues, []);
	return result.state;
};

const ok = { stopped: false };
const save = (h: Harness, name: string, value: string): void => {
	h.log.push({
		runId: RUN,
		owner: OWNER,
		type: "output",
		name,
		value,
	} satisfies RunEvent);
};

const TWO = `name: Two
steps:
  - name: a
    prompt: do a
  - name: b
    prompt: do b
`;

describe("runSteps", () => {
	test("runs every step and completes", async () => {
		const h = harness(2, () => ok);
		const result = await run(h, TWO);
		assert.equal(result.kind, "success");
		assert.equal(finalState(h)?.status, "completed");
		assert.equal(h.prompts.length, 2);
	});

	test("a print step records its text and completes", async () => {
		const h = harness(1, () => ok);
		await run(h, `name: P\nsteps:\n  - name: say\n    print: hello\n`);
		assert.deepEqual(h.records, [
			{
				kind: "print",
				id: `wf-print-${RUN}-0`,
				runId: RUN,
				step: 0,
				text: "hello",
			},
		]);
		assert.equal(finalState(h)?.status, "completed");
	});

	test("a gate pauses on the gated step and resumes after it", async () => {
		const h = harness(2, () => ok);
		const yaml = `name: G\nsteps:\n  - name: a\n    prompt: do a\n    gate: review\n  - name: b\n    prompt: do b\n`;
		const result = await run(h, yaml);
		assert.equal(result.kind, "success");
		const paused = finalState(h);
		assert.equal(paused?.status, "paused");
		assert.equal(paused?.status === "paused" && paused.reason.resumeAt, 1);
		h.log.push({ runId: RUN, owner: OWNER, type: "resumed" });
		await run(h, yaml);
		assert.equal(finalState(h)?.status, "completed");
		assert.equal(h.prompts.length, 2);
		assert.ok(!h.prompts[1].includes("workflow-resume"));
	});

	test("a thrown step error pauses as failed at that step, then a resume re-runs it", async () => {
		let calls = 0;
		const h = harness(2, () => {
			calls++;
			if (calls === 2) throw new Error("boom");
			return ok;
		});
		const result = await run(h, TWO);
		assert.equal(result.kind, "error");
		assert.match(result.text, /failed at step 2\/2: boom/);
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.reason.kind === "failed",
			true,
		);
		h.log.push({ runId: RUN, owner: OWNER, type: "resumed", hint: "retry it" });
		await run(h, TWO);
		assert.equal(finalState(h)?.status, "completed");
		assert.ok(h.prompts[2].includes("workflow-resume"));
		assert.ok(h.prompts[2].includes("retry it"));
	});

	test("a pause signal pauses as interrupted at the running step", async () => {
		const controller = new AbortController();
		const h = harness(2, () => {
			controller.abort({ kind: "pause" });
			return ok;
		});
		const result = await run(h, TWO, controller.signal);
		assert.equal(result.kind, "success");
		const paused = finalState(h);
		assert.equal(paused?.status, "paused");
		assert.equal(paused?.status === "paused" && paused.reason.resumeAt, 0);
	});

	test("a discard signal aborts the run", async () => {
		const controller = new AbortController();
		const h = harness(2, () => {
			controller.abort();
			return ok;
		});
		const result = await run(h, TWO, controller.signal);
		assert.equal(result.kind, "error");
		assert.equal(finalState(h)?.status, "aborted");
	});

	test("a silent stop (turn ended, no signal) pauses as interrupted (D3)", async () => {
		const h = harness(2, () => ({ stopped: true }));
		await run(h, TWO);
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.reason.kind === "interrupted",
			true,
		);
	});

	test("a silent stop on an output-retry turn pauses as interrupted, not failed (D3)", async () => {
		// First turn finishes without the declared output; the retry turn is stopped by the user.
		const h = harness(1, () =>
			h.prompts.length === 1 ? ok : { stopped: true },
		);
		const yaml = `name: O\nsteps:\n  - name: a\n    prompt: do a\n    outputs:\n      summary:\n        type: string\n`;
		const result = await run(h, yaml);
		const paused = finalState(h);
		assert.equal(h.prompts.length, 2);
		assert.equal(
			paused?.status === "paused" && paused.reason.kind === "interrupted",
			true,
		);
		assert.equal(result.kind, "success");
	});

	test("an if-skipped step still advances the run without prompting", async () => {
		const h = harness(2, () => ok);
		const yaml = `name: S\nsteps:\n  - name: a\n    prompt: do a\n    if: "false"\n  - name: b\n    prompt: do b\n`;
		await run(h, yaml);
		assert.equal(finalState(h)?.status, "completed");
		assert.equal(h.prompts.length, 1);
	});

	test("a skipped first step after a resume never logs a stale pause (invariant 9)", async () => {
		const h = harness(2, () => ok);
		const yaml = `name: S\nsteps:\n  - name: a\n    prompt: do a\n    if: "false"\n  - name: b\n    prompt: do b\n`;
		h.log.push(
			{
				runId: RUN,
				owner: OWNER,
				type: "paused",
				reason: { kind: "interrupted", resumeAt: 0 },
			},
			{ runId: RUN, owner: OWNER, type: "resumed" },
		);
		await run(h, yaml);
		const pauses = h.log.filter(
			(e) => (e as { type: string }).type === "paused",
		);
		assert.equal(pauses.length, 1);
		assert.equal(finalState(h)?.status, "completed");
	});

	test("declared outputs are read from this run's state; missing ones are re-prompted, then fail", async () => {
		const yaml = `name: O\nsteps:\n  - name: a\n    prompt: do a\n    outputs:\n      summary:\n        type: string\n`;
		const good = harness(1, (h) => {
			save(h, "summary", "done");
			return ok;
		});
		await run(good, yaml);
		assert.equal(finalState(good)?.status, "completed");

		const bad = harness(1, () => ok);
		const result = await run(bad, yaml);
		assert.equal(bad.prompts.length, 3);
		assert.match(result.text, /output verification failed after 3 attempts/);
		assert.equal(finalState(bad)?.status, "paused");

		const late = harness(1, (h) => {
			if (h.prompts.length === 2) save(h, "summary", "late");
			return ok;
		});
		await run(late, yaml);
		assert.equal(finalState(late)?.status, "completed");
		assert.equal(late.prompts.length, 2);
	});

	test("a declared file output is verified on disk and recorded as an output event", async () => {
		const yaml = `name: F\nsteps:\n  - name: a\n    prompt: do a\n    outputs:\n      report:\n        type: file\n        path: out.md\n`;
		const h = harness(1, () => ok, new Set(["/base/out.md"]));
		await run(h, yaml);
		const state = finalState(h);
		assert.equal(state?.status, "completed");
		assert.equal(state?.outputs.report, "/base/out.md");
	});

	test("list outputs are parsed and feed later templates", async () => {
		const yaml = `name: L\nsteps:\n  - name: a\n    prompt: do a\n    outputs:\n      items:\n        type: list\n  - print: "got {{outputs.items}}"\n`;
		const h = harness(2, (hh) => {
			save(hh, "items", '["x","y"]');
			return ok;
		});
		await run(h, yaml);
		assert.equal(finalState(h)?.status, "completed");
		assert.deepEqual(h.records.at(-1), {
			kind: "print",
			id: `wf-print-${RUN}-1`,
			runId: RUN,
			step: 1,
			text: "got - x\n- y",
		});
	});

	test("outputs of another run are never used", async () => {
		const yaml = `name: O\nsteps:\n  - name: a\n    prompt: do a\n    outputs:\n      summary:\n        type: string\n`;
		const h = harness(1, () => ok);
		h.log.unshift(
			{ runId: "old-run", owner: OWNER, type: "init", stepCount: 1 },
			{
				runId: "old-run",
				owner: OWNER,
				type: "output",
				name: "summary",
				value: "stale",
			},
		);
		await run(h, yaml);
		assert.equal(finalState(h)?.status, "paused");
	});
});

const sub = (name: string, extra = ""): string =>
	`  - name: ${name}\n    subagent: true\n    prompt: work ${name}\n${extra}`;
const wf = (...steps: string[]): string => `name: W\nsteps:\n${steps.join("")}`;
const resume = (h: Harness, hint?: string): void => {
	h.log.push({ runId: RUN, owner: OWNER, type: "resumed", hint });
};

describe("subagent waves", () => {
	test("consecutive subagent steps dispatch together before any of them completes", async () => {
		const h = harness(3, () => ok);
		let inFlight = 0;
		let peak = 0;
		h.agent = async (request) => {
			inFlight++;
			peak = Math.max(peak, inFlight);
			await Promise.resolve();
			inFlight--;
			return { outputText: request.stepLabel };
		};
		const result = await run(h, wf(sub("a"), sub("b"), sub("c")));
		assert.equal(result.kind, "success");
		assert.equal(peak, 3);
		assert.equal(h.calls.length, 3);
		assert.equal(finalState(h)?.status, "completed");
	});

	test("a gated subagent step ends its wave and pauses after it", async () => {
		const h = harness(3, () => ok);
		const yaml = wf(sub("a", "    gate: look\n"), sub("b"), sub("c"));
		await run(h, yaml);
		assert.equal(h.calls.length, 1);
		const paused = finalState(h);
		assert.equal(paused?.status === "paused" && paused.reason.kind, "gate");
		assert.equal(paused?.status === "paused" && paused.reason.resumeAt, 1);
		resume(h);
		await run(h, yaml);
		assert.equal(h.calls.length, 3);
		assert.equal(finalState(h)?.status, "completed");
	});

	test("a failed item pauses at its step; the retry only re-dispatches that item and hands back its failure record", async () => {
		const h = harness(2, () => ok);
		h.agent = (request) => {
			if (request.stepLabel.includes(": b"))
				throw new SubagentFailure("stopped by max-tokens", "record-b");
			return { outputText: "fine" };
		};
		const yaml = wf(sub("a", "    output: ra\n"), sub("b"));
		const result = await run(h, yaml);
		assert.equal(result.kind, "error");
		assert.match(
			result.text,
			/failed at step 2\/2: 1 of 2 subagent step\(s\) failed/,
		);
		const paused = finalState(h);
		assert.equal(paused?.status, "paused");
		assert.equal(paused?.status === "paused" && paused.step, 1);
		assert.equal(
			paused?.status === "paused" && paused.wave?.failed["1:_"],
			"record-b",
		);
		assert.equal(paused?.outputs.ra, "fine");
		h.agent = () => ({ outputText: "now fine" });
		resume(h);
		await run(h, yaml);
		assert.equal(finalState(h)?.status, "completed");
		assert.equal(h.calls.length, 3);
		assert.equal(h.calls[2].previousFailure, "record-b");
		assert.equal(h.calls[1].previousFailure, undefined);
	});

	test("a failure of a later step is not retried inside the same call", async () => {
		const h = harness(2, () => ok);
		h.agent = (request) => {
			if (request.stepLabel.includes(": b")) throw new Error("nope");
			return { outputText: "x" };
		};
		await run(h, wf(sub("a"), sub("b")));
		assert.equal(h.calls.length, 2);
	});

	test("a pause signal leaves running items pending and pauses as interrupted", async () => {
		const controller = new AbortController();
		const h = harness(2, () => ok);
		h.agent = () => {
			controller.abort({ kind: "pause" });
			return { outputText: "late" };
		};
		const result = await run(h, wf(sub("a"), sub("b")), controller.signal);
		assert.equal(result.kind, "success");
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.reason.kind,
			"interrupted",
		);
		assert.equal(paused?.status === "paused" && paused.reason.resumeAt, 0);
		assert.equal(paused?.status === "paused" && paused.wave, undefined);
	});

	test("an unloaded context interrupts instead of failing", async () => {
		const h = harness(1, () => ok);
		h.agent = () => {
			throw Object.assign(new Error("gone"), { name: "AbortError" });
		};
		await run(h, wf(sub("a")));
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.reason.kind,
			"interrupted",
		);
	});

	test("string outputs come from the structured result", async () => {
		const h = harness(1, () => ok);
		h.agent = () => ({ outputText: "t", structured: { verdict: "pass" } });
		await run(
			h,
			wf(sub("a", "    outputs:\n      verdict:\n        type: string\n")),
		);
		assert.equal(finalState(h)?.outputs.verdict, "pass");
	});

	test("a result missing a declared output fails that item and is re-dispatched on retry", async () => {
		const h = harness(1, () => ok);
		h.agent = () => ({ outputText: "t", structured: {} });
		const yaml = wf(
			sub("a", "    outputs:\n      verdict:\n        type: string\n"),
		);
		const result = await run(h, yaml);
		assert.match(result.text, /'verdict' is missing or empty/);
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.wave?.done["0:_"],
			undefined,
		);
		assert.ok(paused?.status === "paused" && paused.wave?.failed["0:_"]);
		h.agent = () => ({ outputText: "t", structured: { verdict: "ok" } });
		resume(h);
		await run(h, yaml);
		assert.equal(h.calls.length, 2);
		assert.equal(finalState(h)?.outputs.verdict, "ok");
	});

	test("a file output is verified directly on disk without structured output", async () => {
		const yaml = wf(
			sub(
				"a",
				"    outputs:\n      doc:\n        type: file\n        path: r.md\n",
			),
		);
		const missing = harness(1, () => ok);
		missing.agent = () => ({ outputText: "t" });
		assert.match((await run(missing, yaml)).text, /missing or unwritten/);
		const state = finalState(missing);
		assert.equal(
			state?.status === "paused" &&
				state.wave?.done["0:_"] === undefined &&
				state.wave?.failed["0:_"] !== undefined,
			true,
		);

		const good = harness(1, () => ok, new Set(["/base/r.md"]));
		good.agent = () => ({ outputText: "t" });
		await run(good, yaml);
		assert.equal(finalState(good)?.outputs.doc, "/base/r.md");
	});

	test("a pre-existing untouched file fails initial verification (R10a)", async () => {
		const yaml = wf(
			sub(
				"a",
				"    outputs:\n      doc:\n        type: file\n        path: r.md\n",
			),
		);
		const versions = new Map<string, number>([["/base/r.md", 1]]);
		const stale = harness(1, () => ok, new Set(["/base/r.md"]));
		stale.ports.snapshotFile = async (p) => {
			const v = versions.get(p);
			return v === undefined ? undefined : { size: 10, mtimeMs: v, ino: 1 };
		};
		stale.ports.checkFileWritten = async (p, since) => {
			const v = versions.get(p);
			if (v === undefined) return false;
			if (since === undefined) return true;
			return v !== since.mtimeMs;
		};
		stale.agent = () => ({ outputText: "untouched" });
		assert.match((await run(stale, yaml)).text, /missing or unwritten/);
		const state = finalState(stale);
		assert.equal(
			state?.status === "paused" &&
				state.wave?.done["0:_"] === undefined &&
				state.wave?.failed["0:_"] !== undefined,
			true,
		);

		const fresh = harness(1, () => ok, new Set(["/base/r.md"]));
		const freshVersions = new Map<string, number>([["/base/r.md", 1]]);
		fresh.ports.snapshotFile = async (p) => {
			const v = freshVersions.get(p);
			return v === undefined ? undefined : { size: 10, mtimeMs: v, ino: 1 };
		};
		fresh.ports.checkFileWritten = async (p, since) => {
			const v = freshVersions.get(p);
			if (v === undefined) return false;
			if (since === undefined) return true;
			return v !== since.mtimeMs;
		};
		fresh.agent = () => {
			freshVersions.set("/base/r.md", 2);
			return { outputText: "rewritten" };
		};
		await run(fresh, yaml);
		assert.equal(finalState(fresh)?.outputs.doc, "/base/r.md");
	});

	test("a step whose if: is false is skipped without dispatching", async () => {
		const h = harness(2, () => ok);
		await run(h, wf(sub("a", '    if: "false"\n'), sub("b")));
		assert.equal(h.calls.length, 1);
		assert.equal(finalState(h)?.status, "completed");
	});
});

describe("subagent foreach", () => {
	const FILES = `  - name: list\n    prompt: list files\n    outputs:\n      files:\n        type: list\n`;
	const each = (extra: string): string =>
		sub("each", `    foreach: "{{outputs.files}}"\n${extra}`).replace(
			"work each",
			"review {{item}}",
		);

	test("dispatches one item per list value and collects the replies as a list output", async () => {
		const h = harness(2, (hh) => {
			save(hh, "files", '["a","b"]');
			return ok;
		});
		h.agent = (request) => ({
			outputText: `r:${request.promptText.split("\n")[0]}`,
		});
		await run(h, wf(FILES, each("    output: reviews\n")));
		assert.deepEqual(
			h.calls.map((c) => c.promptText.split("\n")[0]),
			["review a", "review b"],
		);
		assert.match(h.calls[1].stepLabel, /\(2\/2\)/);
		assert.equal(finalState(h)?.outputs.reviews, '["r:review a","r:review b"]');
	});

	test("an empty list records empty list outputs and dispatches nothing", async () => {
		const h = harness(2, (hh) => {
			save(hh, "files", "[]");
			return ok;
		});
		await run(h, wf(FILES, each("    output: reviews\n")));
		assert.equal(h.calls.length, 0);
		assert.equal(finalState(h)?.outputs.reviews, "[]");
		assert.equal(finalState(h)?.status, "completed");
	});

	test("a missing list fails the step", async () => {
		const h = harness(2, () => ok);
		const result = await run(h, wf(FILES, each("    output: reviews\n")));
		assert.equal(result.kind, "error");
	});

	test("finished items survive a failed sibling, and only the failed one runs again", async () => {
		const h = harness(2, (hh) => {
			save(hh, "files", '["a","b"]');
			return ok;
		});
		h.agent = (request) => {
			if (request.promptText.startsWith("review b"))
				throw new SubagentFailure("died", "rec");
			return { outputText: "ok-a" };
		};
		const yaml = wf(FILES, each("    output: reviews\n"));
		await run(h, yaml);
		const paused = finalState(h);
		assert.equal(
			paused?.status === "paused" && paused.wave?.done["1:0"] !== undefined,
			true,
		);
		h.agent = () => ({ outputText: "ok-b" });
		resume(h);
		await run(h, yaml);
		assert.deepEqual(
			h.calls.map((c) => c.promptText.split("\n")[0]),
			["review a", "review b", "review b"],
		);
		assert.equal(h.calls[2].previousFailure, "rec");
		assert.equal(finalState(h)?.outputs.reviews, '["ok-a","ok-b"]');
	});
});

describe("import boundary", () => {
	test("runner/ imports only the allowed legacy-free modules", () => {
		const dir = dirname(fileURLToPath(import.meta.url));
		const allowed = new Set([
			"../parser.ts",
			"../types.ts",
			"../state/index.ts",
			"zod",
			"@lukstei/dsh-util/hack/cordis-inactive-context",
			"@lukstei/dsh-util/json",
			"node:path",
		]);
		for (const file of readdirSync(dir).filter(
			(f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"),
		)) {
			const src = readFileSync(join(dir, file), "utf8");
			for (const m of src.matchAll(/(?:from|import)\s+"([^"]+)"/g)) {
				const spec = m[1] as string;
				assert.ok(
					allowed.has(spec) || /^\.\/[\w-]+\.ts$/.test(spec),
					`${file} imports ${spec}`,
				);
			}
		}
	});
});
