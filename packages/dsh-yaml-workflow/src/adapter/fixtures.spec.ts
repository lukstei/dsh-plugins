/**
 * PURPOSE: Golden fixture tests for the new runner over the ported legacy workflow scenarios.
 * ALLOWED: reading ported fixtures from src/e2e/fixtures, the in-memory test runner and adapter entry.
 * FORBIDDEN: Real I/O; deciding run state. `case.json` keeps the ported fixture's actions and behavior,
 * `golden.json` pins the new runner's observable summary.
 */

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandResult } from "@deepseek-ai/dsh-commands";
import { expect, test, vi } from "vitest";
import { WorkflowTestRunner } from "../e2e/test-runner.ts";
import type { WorkflowRunnerBehavior } from "../e2e/types.ts";
import { parseInvocationInput } from "../parser.ts";
import { readRunEvents } from "../runner/records.ts";
import { fold } from "../state/index.ts";
import { validateWorkflowInvocation } from "./commands.ts";
import { discardNewRun, requestNewResume, startNewRun } from "./entry.ts";

const FIXTURES_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../e2e/fixtures",
);

type FixtureAction =
	| {
			readonly type: "execute";
			readonly targetPath: string;
			readonly runId?: string;
			readonly abortBeforeStart?: boolean;
			readonly pauseBeforeStart?: boolean;
	  }
	| {
			readonly type: "resume";
			readonly instructions?: string;
			readonly abortBeforeStart?: boolean;
			readonly pauseBeforeStart?: boolean;
	  }
	| { readonly type: "discard" }
	| {
			readonly type: "write";
			readonly targetPath: string;
			readonly content: string;
	  };

interface FixtureCase {
	readonly sessionId?: string;
	readonly targetPath?: string;
	readonly files?: Record<string, string>;
	readonly modelShortcuts?: Record<string, string>;
	readonly resume?: { readonly instructions?: string };
	readonly actions?: readonly FixtureAction[];
	readonly behavior?: WorkflowRunnerBehavior;
}

interface GoldenDisplay {
	readonly kind: "step" | "print";
	readonly step: number;
	readonly label?: string;
	readonly text?: string;
}

interface GoldenSummary {
	readonly status: "running" | "paused" | "completed" | "aborted" | "none";
	readonly step: number | null;
	readonly pauseReason: "gate" | "interrupted" | "failed" | null;
	readonly outputs: Record<string, string>;
	readonly title: string | null;
	readonly prompts: number;
	readonly subagents: number;
	readonly displays: readonly GoldenDisplay[];
	readonly lastResult: "success" | "error" | "none";
}

function actionsOf(caseDef: FixtureCase): readonly FixtureAction[] {
	if (caseDef.actions && caseDef.actions.length > 0) return caseDef.actions;
	const target = caseDef.targetPath ?? "workflow.yaml";
	return [
		{ type: "execute", targetPath: target },
		...(caseDef.resume !== undefined
			? [{ type: "resume", instructions: caseDef.resume.instructions } as const]
			: []),
	];
}

async function settled(runner: WorkflowTestRunner) {
	await vi.waitFor(() => {
		const state = fold(readRunEvents(runner.events), runner.sessionId).state;
		assert.notEqual(state?.status, "running");
	});
}

function displaysOf(runner: WorkflowTestRunner): readonly GoldenDisplay[] {
	const displays: GoldenDisplay[] = [];
	for (const event of runner.events) {
		if (event.type !== "command/run") continue;
		const data = event.data as
			| { readonly name?: unknown; readonly args?: unknown }
			| undefined;
		if (data?.name !== "wf-run" || typeof data.args !== "string") continue;
		const record = JSON.parse(data.args) as {
			readonly kind?: unknown;
			readonly display?: {
				readonly kind?: unknown;
				readonly step?: unknown;
				readonly label?: unknown;
				readonly text?: unknown;
			};
		};
		if (record.kind !== "display" || record.display === undefined) continue;
		if (record.display.kind === "step") {
			displays.push({
				kind: "step",
				step: Number(record.display.step),
				label: String(record.display.label),
			});
		} else if (record.display.kind === "print") {
			displays.push({
				kind: "print",
				step: Number(record.display.step),
				text: String(record.display.text),
			});
		}
	}
	return displays;
}

function summaryOf(
	runner: WorkflowTestRunner,
	last: CommandResult | undefined,
): GoldenSummary {
	const state = fold(readRunEvents(runner.events), runner.sessionId).state;
	let title: string | null = null;
	for (const event of runner.events) {
		if (event.type !== "session/title") continue;
		const data = event.data as { readonly title?: unknown } | undefined;
		if (typeof data?.title === "string") title = data.title;
	}
	return {
		status: state?.status ?? "none",
		step:
			state === undefined
				? null
				: state.status === "completed"
					? state.stepCount
					: state.step,
		pauseReason: state?.status === "paused" ? state.reason.kind : null,
		outputs: Object.fromEntries(
			Object.entries(state?.outputs ?? {}).sort(([a], [b]) =>
				a.localeCompare(b),
			),
		),
		title,
		prompts: runner.dispatchedPrompts.length,
		subagents: runner.dispatchedSubagents.length,
		displays: displaysOf(runner),
		lastResult: last?.kind ?? "none",
	};
}

async function runFixture(name: string): Promise<GoldenSummary> {
	const dir = path.join(FIXTURES_DIR, name);
	const caseDef = JSON.parse(
		await readFile(path.join(dir, "case.json"), "utf-8"),
	) as FixtureCase;
	let workflow = "";
	try {
		workflow = await readFile(path.join(dir, "workflow.yaml"), "utf-8");
	} catch (error: unknown) {
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
			throw error;
		// scenarios without a workflow file rely on `files`
	}
	const runner = new WorkflowTestRunner({
		sessionId: caseDef.sessionId,
		behavior: caseDef.behavior,
		modelShortcuts: caseDef.modelShortcuts,
	});
	for (const [p, content] of Object.entries(caseDef.files ?? {}))
		runner.registerWorkflow(p, content);
	const actions = actionsOf(caseDef);
	const first = actions[0];
	const defaultTarget =
		caseDef.targetPath ??
		(first?.type === "execute" ? first.targetPath : "workflow.yaml");
	if (workflow)
		runner.registerWorkflow(
			parseInvocationInput(defaultTarget).targetPath,
			workflow,
		);
	let last: CommandResult | undefined;
	let executes = 0;
	for (const action of actions) {
		const markedAbort =
			("abortBeforeStart" in action && action.abortBeforeStart) ||
			("pauseBeforeStart" in action && action.pauseBeforeStart);
		if (runner.abortController.signal.aborted && !markedAbort)
			runner.resetAbortController();
		switch (action.type) {
			case "write":
				runner.writeFile(action.targetPath, action.content);
				break;
			case "execute": {
				executes++;
				const runId =
					action.runId ??
					(executes === 1
						? `${runner.sessionId}-run`
						: `${runner.sessionId}-run-${executes}`);
				if (action.abortBeforeStart) runner.abortController.abort();
				else if (action.pauseBeforeStart)
					runner.abortController.abort({ kind: "pause" });
				const signal = runner.abortController.signal;
				const validated = await validateWorkflowInvocation(
					action.targetPath,
					runner,
					runId,
					signal,
				);
				last =
					validated.kind === "error"
						? validated
						: await startNewRun(
								{ doc: validated.doc, invocation: validated.invocation },
								runner,
								signal,
							);
				break;
			}
			case "resume": {
				if (action.abortBeforeStart) runner.abortController.abort();
				else if (action.pauseBeforeStart)
					runner.abortController.abort({ kind: "pause" });
				last = await requestNewResume(
					runner,
					action.instructions ?? "",
					runner.abortController.signal,
				);
				await settled(runner);
				break;
			}
			case "discard":
				last = await discardNewRun(runner);
				break;
			default:
				throw new Error("unsupported fixture action");
		}
	}
	return summaryOf(runner, last);
}

const names = (await readdir(FIXTURES_DIR, { withFileTypes: true }))
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.sort();

for (const name of names) {
	test(`golden fixture: ${name}`, async () => {
		const dir = path.join(FIXTURES_DIR, name);
		const goldenPath = path.join(dir, "golden.json");
		const summary = await runFixture(name);
		const expected = JSON.parse(
			await readFile(goldenPath, "utf-8"),
		) as GoldenSummary;
		expect(summary).toEqual(expected);
	});
}
