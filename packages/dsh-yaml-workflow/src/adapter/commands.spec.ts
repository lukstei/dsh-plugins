/**
 * PURPOSE: Tests for command-level validation and listing helpers.
 * ALLOWED: the in-memory harness, parser/rules fixtures.
 * FORBIDDEN: Real I/O.
 */

import assert from "node:assert/strict";
import { test } from "vitest";
import { WorkflowTestRunner } from "../e2e/test-runner.ts";
import type { SubagentConfig } from "../types.ts";
import {
	listWorkflows,
	validateWorkflowInvocation,
	validateWorkflowTarget,
} from "./commands.ts";

const VALID = `name: Valid Workflow
args:
  env:
    type: choice
    choices: [dev, prod]
    default: dev
steps:
  - name: First
    prompt: "Work on {{args.env}}"
  - print: "done"
`;

test("validateWorkflowTarget validates without writing events", async () => {
	const runner = new WorkflowTestRunner();
	runner.registerWorkflow("flow.yaml", VALID);
	const result = await validateWorkflowTarget("flow.yaml", runner);
	assert.equal(result.kind, "success");
	assert.match(result.text ?? "", /Valid Workflow/);
	assert.equal(runner.events.length, 0);
});

test("validateWorkflowTarget reports usage, parse, argument and route errors", async () => {
	const runner = new WorkflowTestRunner();
	runner.registerWorkflow("flow.yaml", VALID);
	assert.deepEqual(await validateWorkflowTarget("", runner), {
		kind: "error",
		text: "Usage: /wf-validate <workflow.yaml> [key=value ...]",
	});
	const missing = await validateWorkflowTarget("missing.yaml", runner);
	assert.equal(missing.kind, "error");
	assert.match(missing.text ?? "", /Failed to load workflow/);

	runner.registerWorkflow("broken.yaml", "steps: [");
	const broken = await validateWorkflowTarget("broken.yaml", runner);
	assert.equal(broken.kind, "error");
	assert.match(broken.text ?? "", /Failed to parse workflow/);

	const badChoice = await validateWorkflowTarget("flow.yaml env=qa", runner);
	assert.equal(badChoice.kind, "error");
	assert.match(badChoice.text ?? "", /Argument error in workflow/);

	runner.registerWorkflow(
		"sub.yaml",
		"steps:\n  - prompt: review\n    subagent:\n      provider: invalid-provider\n    output: found\n  - print: '{{outputs.found}}'\n",
	);
	const badRoute = await validateWorkflowTarget("sub.yaml", runner);
	assert.equal(badRoute.kind, "error");
	assert.match(badRoute.text ?? "", /is not registered/);
});

test("validateWorkflowInvocation resolves args and records the original input", async () => {
	const runner = new WorkflowTestRunner();
	runner.registerWorkflow("flow.yaml", VALID);
	const validated = await validateWorkflowInvocation(
		"flow.yaml env=prod",
		runner,
		"run-1",
	);
	assert.equal(validated.kind, "valid");
	if (validated.kind !== "valid") return;
	assert.equal(validated.invocation.runId, "run-1");
	assert.equal(validated.invocation.rawInput, "flow.yaml env=prod");
	assert.equal(validated.invocation.resolvedArgs.env, "prod");
	assert.equal(validated.doc.name, "Valid Workflow");
	const missingSession = new WorkflowTestRunner({
		behavior: { missingSessionId: true },
	});
	const noSession = await validateWorkflowInvocation(
		"flow.yaml",
		missingSession,
	);
	assert.equal(noSession.kind, "error");
	assert.match(noSession.text ?? "", /agent session ID is required/);
});

test("workflow validation rejects an unknown model and accepts a resolved shortcut", async () => {
	const validatedConfigs: SubagentConfig[] = [];
	const runner = new WorkflowTestRunner({
		modelShortcuts: { known: "deepseek/deepseek-chat" },
		behavior: {
			subagentRouteValidation(config) {
				validatedConfigs.push(config);
				if (config.model === "wf") {
					return "Model 'wf' is not available on LLM provider 'deepseek'; available models: deepseek-chat";
				}
				return undefined;
			},
		},
	});
	runner.registerWorkflow(
		"review.yaml",
		`name: Review
args:
  model:
    type: string
    default: inherit
steps:
  - name: Check
    prompt: "Review the change"
    subagent: "{{args.model}}"
    output: found
  - print: "{{outputs.found}}"
`,
	);

	const inherited = await validateWorkflowTarget("review.yaml", runner);
	assert.equal(inherited.kind, "success", inherited.text ?? "");
	assert.equal(validatedConfigs.length, 1);
	assert.equal(validatedConfigs[0].model, undefined);

	validatedConfigs.length = 0;
	const unknown = await validateWorkflowTarget("review.yaml model=wf", runner);
	assert.equal(unknown.kind, "error");
	assert.match(
		unknown.text ?? "",
		/Model 'wf' is not available on LLM provider 'deepseek'; available models: deepseek-chat/,
	);

	const invocation = await validateWorkflowInvocation(
		"review.yaml model=wf",
		runner,
	);
	assert.equal(invocation.kind, "error");
	assert.match(invocation.text ?? "", /Model 'wf' is not available/);

	validatedConfigs.length = 0;
	const shortcut = await validateWorkflowTarget(
		"review.yaml model=known",
		runner,
	);
	assert.equal(shortcut.kind, "success");
	assert.equal(validatedConfigs.length, 1);
	assert.equal(validatedConfigs[0].llmProvider, "deepseek");
	assert.equal(validatedConfigs[0].model, "deepseek-chat");
});

test("listWorkflows lists local and common workflows and skips invalid ones", async () => {
	const runner = new WorkflowTestRunner();
	runner.registerWorkflow(".agents/wf/local.yaml", VALID);
	runner.registerWorkflow("~/.agents/wf/common.yaml", VALID);
	runner.registerWorkflow(".agents/wf/broken.yaml", "steps: [");
	const result = await listWorkflows(runner);
	assert.equal(result.kind, "success");
	assert.match(result.text ?? "", /Local Workflows \(\.agents\/wf\)/);
	assert.match(result.text ?? "", /Common Workflows \(~\/\.agents\/wf\)/);
	assert.match(result.text ?? "", /Valid Workflow/);
});
