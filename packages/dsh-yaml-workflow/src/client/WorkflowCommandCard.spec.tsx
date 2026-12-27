import assert from "node:assert/strict";
import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
// @ts-expect-error react-dom lacks bundled type declarations in devDependencies
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { validateWorkflowInvocation } from "../adapter/commands.ts";
import { startNewRun } from "../adapter/entry.ts";
import { WorkflowTestRunner } from "../e2e/test-runner.ts";
import { parseInvocationInput, resolveWorkflowArgs } from "../parser.ts";
import type { WorkflowInvocation } from "../types.ts";
import type { ClientRun } from "./run.ts";
import { runState } from "./test-support.ts";
import {
	getPausedGateDetails,
	resolveWorkflowCommand,
	WorkflowCommandCard,
} from "./WorkflowCommandCard.tsx";

const workflow = `args:
  effort:
    type: choice
    default: high
    choices: [low, alias, high]
    mappings:
      low: "acp-codex-acp/gpt-6.1-sol:low"
      alias: "acp-codex-acp/gpt-6.1-sol:low"
      high: "acp-codex-acp/gpt-6.1-sol:high"
  environment:
    type: choice
    default: staging
    choices: [staging, production]
    mapping:
      cluster_url:
        staging: "https://staging.internal"
        production: "https://production.internal"
  instructions:
    type: string
    default: None
    required: false
  review:
    type: bool
    default: true
  smells:
    type: bool
    default: true
steps:
  - print: "{{args.effort}} {{args.cluster_url}} {{args.instructions}} {{args.review}} {{args.smells}}"
`;

function createNode(run: ClientRun): ChatNode<"wf-state"> {
	return {
		key: "copy-test",
		kind: "wf-state",
		id: "copy-test",
		target: "chat",
		anchorSeq: 1,
		location: { kind: "unresolved" },
		visibility: "visible",
		data: run,
	};
}

describe("workflow command copy", () => {
	it.each([
		"review effort=low",
		"review effort=alias",
		"review",
		'review effort=high review=false smells=false instructions="check edge cases"',
		"review environment=production check edge cases",
		'"review flow.yaml" effort=low instructions=\'check "quotes"\'',
		"  review\teffort=low  ",
	])(
		"preserves input through execution and event replay: %s",
		async (input) => {
			const runner = new WorkflowTestRunner({ sessionId: "copy-test" });
			runner.registerWorkflow("review", workflow);
			runner.registerWorkflow("review flow.yaml", workflow);
			const validated = await validateWorkflowInvocation(input, runner);
			assert.equal(validated.kind, "valid");
			assert.ok(validated.kind === "valid");
			const result = await startNewRun(
				{ doc: validated.doc, invocation: validated.invocation },
				runner,
			);
			assert.equal(result.kind, "success");

			const replayed = runner.getLatestRun();
			assert.ok(replayed);
			const command = resolveWorkflowCommand(replayed.invocation);
			assert.equal(command, `/wf ${input.trim()}`);
			assert.ok(command);
			const parsed = parseInvocationInput(command.slice("/wf ".length));
			assert.deepEqual(
				resolveWorkflowArgs({
					declarations: replayed.workflow.args,
					explicitArgs: parsed.explicitArgs,
					implicitInstructions: parsed.implicitInstructions,
				}),
				validated.invocation.resolvedArgs,
			);
			assert.equal(replayed.invocation.rawInput, input);
		},
	);

	it("keeps execution values expanded while copying choice names", async () => {
		const runner = new WorkflowTestRunner({ sessionId: "copy-test" });
		runner.registerWorkflow("review", workflow);
		const validated = await validateWorkflowInvocation(
			"review effort=low",
			runner,
		);
		assert.ok(validated.kind === "valid");
		expect({
			command: resolveWorkflowCommand(validated.invocation),
			resolvedArgs: validated.invocation.resolvedArgs,
		}).toMatchInlineSnapshot(`
			{
			  "command": "/wf review effort=low",
			  "resolvedArgs": {
			    "cluster_url": "https://staging.internal",
			    "effort": "acp-codex-acp/gpt-6.1-sol:low",
			    "environment": "staging",
			    "instructions": "None",
			    "review": "true",
			    "smells": "true",
			  },
			}
		`);
	});

	it.each([true, false])(
		"renders Copy availability with recorded input: %s",
		async (recorded) => {
			const runner = new WorkflowTestRunner({ sessionId: "copy-test" });
			runner.registerWorkflow("review", workflow);
			const validated = await validateWorkflowInvocation(
				"review effort=low",
				runner,
			);
			assert.ok(validated.kind === "valid");
			const invocation: WorkflowInvocation = recorded
				? validated.invocation
				: {
						targetPath: validated.invocation.targetPath,
						resolvedArgs: validated.invocation.resolvedArgs,
						runId: validated.invocation.runId,
					};
			const run: ClientRun = {
				workflow: validated.doc,
				invocation,
				state: runState({ step: 0, status: "running" }),
			};
			const html = renderToStaticMarkup(
				<WorkflowCommandCard node={createNode(run)} />,
			);
			const button = html.match(/<button[^>]*>/);
			assert.ok(button);
			expect(button[0]).toMatchSnapshot();
			assert.equal(resolveWorkflowCommand(invocation) === undefined, !recorded);
		},
	);
});

describe("getPausedGateDetails", () => {
	it("returns undefined if run state is not paused", () => {
		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [{ kind: "prompt", name: "Step 1", prompt: "p", gate: true }],
			},
			invocation: { targetPath: "test.yaml", runId: "r1", resolvedArgs: {} },
			state: runState({ step: 0, status: "running" }),
		};
		assert.equal(getPausedGateDetails(run), undefined);
	});

	it("resolves boolean and templated gates including whitespace and embedded templates", () => {
		const makeRun = (
			gate: string | boolean | undefined,
			resolvedArgs: Record<string, string>,
		): ClientRun => ({
			workflow: {
				args: {},
				steps: [
					{ kind: "prompt", name: "Deploy Step", prompt: "p", gate },
					{ kind: "prompt", name: "Next Step", prompt: "next" },
				],
			},
			invocation: { targetPath: "test.yaml", runId: "r1", resolvedArgs },
			state: runState({ step: 0, status: "paused", reason: "gate" }),
		});

		// gate: true -> stepName
		const resTrue = getPausedGateDetails(makeRun(true, {}));
		assert.equal(resTrue?.gate, "Deploy Step");
		assert.equal(resTrue?.nextStepLabel, "Step 2 of 2: Next Step");

		// gate: false -> undefined
		const resFalse = getPausedGateDetails(makeRun(false, {}));
		assert.equal(resFalse?.gate, undefined);

		// gate: "  {{args.wait}}  " with wait: "true" -> stepName
		const resTemplatedTrue = getPausedGateDetails(
			makeRun("  {{args.wait}}  ", { wait: "true" }),
		);
		assert.equal(resTemplatedTrue?.gate, "Deploy Step");

		// gate: "  {{args.wait}}  " with wait: "false" -> undefined
		const resTemplatedFalse = getPausedGateDetails(
			makeRun("  {{args.wait}}  ", { wait: "false" }),
		);
		assert.equal(resTemplatedFalse?.gate, undefined);

		// gate: "Verify {{args.env}} cluster" -> interpolated string
		const resEmbedded = getPausedGateDetails(
			makeRun("Verify {{args.env}} cluster", { env: "prod" }),
		);
		assert.equal(resEmbedded?.gate, "Verify prod cluster");
	});
});

describe("failed workflow card", () => {
	it("shows the failure, the failed step and a retry hint", () => {
		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{ kind: "prompt", name: "Plan", prompt: "plan" },
					{ kind: "prompt", name: "Implement", prompt: "implement" },
				],
			},
			invocation: {
				targetPath: "test.yaml",
				runId: "r1",
				resolvedArgs: {},
			},
			state: runState({
				step: 1,
				status: "paused",
				reason: "failed",
				error: "provider returned 500",
			}),
		};

		const html = renderToStaticMarkup(
			<WorkflowCommandCard node={createNode(run)} />,
		);
		assert.match(html, /dsh-wf-badge-failed/);
		assert.match(
			html,
			/Failed at Step 2 of 2: Implement: provider returned 500/,
		);
		assert.match(html, /Press Retry to run this step again/);
		assert.match(html, /data-state="failed"/);
	});
});

describe("aborted workflow card", () => {
	it("names the step a discarded run stopped at", () => {
		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{ kind: "prompt", name: "Plan", prompt: "plan" },
					{ kind: "prompt", name: "Implement", prompt: "implement" },
				],
			},
			invocation: {
				targetPath: "test.yaml",
				runId: "r1",
				resolvedArgs: {},
			},
			state: runState({
				step: 1,
				status: "aborted",
			}),
		};

		const html = renderToStaticMarkup(
			<WorkflowCommandCard node={createNode(run)} />,
		);
		assert.match(html, /Workflow discarded at step 2 of 2/);
	});

	it("uses reachable step numbering when earlier or branched steps are skipped", () => {
		const run: ClientRun = {
			workflow: {
				args: {},
				steps: [
					{ kind: "prompt", name: "Brief", prompt: "brief" },
					{
						kind: "prompt",
						name: "Comments",
						if: '{{args.action}} == "comments"',
						prompt: "comments",
					},
					{
						kind: "prompt",
						name: "Plan",
						if: '{{args.action}} == "plan"',
						prompt: "plan",
					},
					{
						kind: "prompt",
						name: "Fix",
						if: '{{args.action}} == "fix"',
						prompt: "fix",
					},
				],
			},
			invocation: {
				targetPath: "review.yaml",
				runId: "r-skip",
				resolvedArgs: { action: "fix" },
			},
			state: runState({
				step: 0,
				status: "paused",
				reason: "gate",
			}),
		};

		const paused = getPausedGateDetails(run);
		// gate resumeAt is raw step 1 (Comments, skipped), so it advances to raw step 3 (Fix = 2 of 2).
		assert.equal(paused?.nextStepLabel, "Step 2 of 2: Fix");
		assert.equal(paused?.targetName, "Fix");

		const failedHtml = renderToStaticMarkup(
			<WorkflowCommandCard
				node={createNode({
					...run,
					state: runState({
						step: 3,
						status: "paused",
						reason: "failed",
						error: "boom",
					}),
				})}
			/>,
		);
		assert.match(failedHtml, /Failed at Step 2 of 2: Fix: boom/);

		const abortedHtml = renderToStaticMarkup(
			<WorkflowCommandCard
				node={createNode({
					...run,
					state: runState({ step: 3, status: "aborted" }),
				})}
			/>,
		);
		assert.match(abortedHtml, /Workflow discarded at step 2 of 2/);
	});
});
