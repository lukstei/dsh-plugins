import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
	nextReachableStepIndex,
	reachableStepIndices,
	stepDisplayPosition,
} from "./boolean.ts";
import type { WorkflowDocument } from "./types.ts";

const reviewLikeDoc: Pick<WorkflowDocument, "steps"> = {
	steps: [
		{ kind: "prompt", name: "Define Scope & Brief", prompt: "scope" },
		{ kind: "print", name: "Scope Brief", text: "brief" },
		{
			kind: "prompt",
			name: "Bugs Review",
			if: '{{args.mode}} == "all" || {{args.mode}} == "bugs"',
			prompt: "bugs",
		},
		{
			kind: "prompt",
			name: "Antipattern Scan",
			if: '{{args.mode}} == "all" || {{args.mode}} == "smells"',
			prompt: "smells",
		},
		{ kind: "prompt", name: "Consolidated Triage", prompt: "triage" },
		{ kind: "print", name: "Review Triage", text: "report" },
		{
			kind: "prompt",
			name: "Gate",
			prompt: "",
			gate: "{{args.wait}}",
			isSoloGate: true,
		},
		{
			kind: "prompt",
			name: "Propose PR Comments",
			if: '{{args.action}} == "comments"',
			prompt: "comments",
		},
		{
			kind: "prompt",
			name: "Remediation Plan",
			if: '{{args.action}} == "plan"',
			prompt: "plan",
		},
		{
			kind: "prompt",
			name: "Fix & Verify",
			if: '{{args.action}} == "fix"',
			prompt: "fix",
		},
	],
};

describe("reachableStepIndices", () => {
	it("excludes unreachable branches and disabled solo gates while keeping print steps", () => {
		const reachable = reachableStepIndices(reviewLikeDoc, {
			mode: "bugs",
			action: "fix",
			wait: "false",
		});
		assert.deepEqual(reachable, [0, 1, 2, 4, 5, 9]);
		assert.deepEqual(stepDisplayPosition(9, reachable), { index: 5, total: 6 });
		assert.equal(stepDisplayPosition(3, reachable), undefined);
	});

	it("counts all active branches and enabled solo gate", () => {
		const reachable = reachableStepIndices(reviewLikeDoc, {
			mode: "all",
			action: "fix",
			wait: "true",
		});
		assert.deepEqual(reachable, [0, 1, 2, 3, 4, 5, 6, 9]);
		assert.equal(nextReachableStepIndex(7, reachable), 9);
	});

	it("keeps steps whose if or solo gate references outputs conservatively", () => {
		const doc: Pick<WorkflowDocument, "steps"> = {
			steps: [
				{ kind: "prompt", name: "First", prompt: "first" },
				{
					kind: "prompt",
					name: "Output If",
					if: '{{args.mode}} == "bugs" && {{outputs.found}} == "true"',
					prompt: "conditional",
				},
				{
					kind: "prompt",
					name: "Output Gate",
					prompt: "",
					gate: "{{outputs.pause_reason}}",
					isSoloGate: true,
				},
			],
		};
		assert.deepEqual(reachableStepIndices(doc, { mode: "smells" }), [0, 1, 2]);
	});

	it("returns undefined from nextReachableStepIndex when only skipped steps follow", () => {
		const reachable = reachableStepIndices(reviewLikeDoc, {
			mode: "bugs",
			action: "none",
			wait: "false",
		});
		assert.equal(nextReachableStepIndex(7, reachable), undefined);
	});
});
