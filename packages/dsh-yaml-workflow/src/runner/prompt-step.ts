/**
 * PURPOSE: Builds the prompt and print effects of the new runner's steps from the document (no state decisions).
 * ALLOWED: parser helpers, document types.
 * FORBIDDEN: I/O; imports from legacy runner/effects/fold/transitions files.
 */

import {
	evaluateStepCondition,
	formatStepPrompt,
	interpolateTemplate,
	reachableStepIndices,
	resolveGate,
	stepDisplayPosition,
} from "../parser.ts";
import type {
	WorkflowDocument,
	WorkflowInvocation,
	WorkflowStep,
} from "../types.ts";
import type { TemplateOutputs } from "./outputs.ts";

export type StepPlan =
	| { readonly kind: "skip" }
	| { readonly kind: "print"; readonly text: string }
	| {
			readonly kind: "prompt";
			readonly promptText: string;
			readonly stepLabel: string;
			readonly gate: string | undefined;
	  };

export interface PlanInput {
	readonly doc: WorkflowDocument;
	readonly invocation: WorkflowInvocation;
	readonly stepIndex: number;
	readonly step: Exclude<WorkflowStep, { kind: "subagent" }>;
	readonly outputs: TemplateOutputs;
	readonly resolvedOutputPaths: Readonly<Record<string, string>>;
	readonly rerun: boolean;
	readonly instructions: string | undefined;
}

/**
 * Purpose: Decide what one prompt or print step does and build its text.
 * Contract:
 * - Inputs: the step with its templating context.
 * - Outputs: `skip` for a false `if:` condition or a solo gate whose condition is off; otherwise the print text or the
 *   prompt text with its label and resolved gate.
 * - Throws: Template errors propagate from the parser.
 */
export function planStep(input: PlanInput): StepPlan {
	const { doc, invocation, stepIndex, step, outputs } = input;
	const args = invocation.resolvedArgs;
	if (step.if && !evaluateStepCondition(step.if, args, outputs))
		return { kind: "skip" };
	const stepName = interpolateTemplate(step.name, args, outputs);
	const pos = stepDisplayPosition(
		stepIndex,
		reachableStepIndices(doc, args),
	) ?? { index: stepIndex, total: doc.steps.length };
	const stepLabel = `Step ${pos.index + 1} of ${pos.total}: ${stepName}`;
	if (step.kind === "print") {
		return {
			kind: "print",
			text: interpolateTemplate(step.text, args, outputs),
		};
	}
	const gate = resolveGate(step.gate, args, outputs, stepName);
	if (step.isSoloGate && gate === undefined) return { kind: "skip" };
	const requirements = step.outputs
		? Object.entries(step.outputs).map(([name, def]) => ({
				name,
				type: def.type,
				...(def.type === "file" && input.resolvedOutputPaths[name]
					? { resolvedPath: input.resolvedOutputPaths[name] }
					: {}),
				...(def.type !== "file" && def.description
					? { description: def.description }
					: {}),
				...(def.type === "list" && def.min !== undefined
					? { min: def.min }
					: {}),
				...(def.type === "list" && def.max !== undefined
					? { max: def.max }
					: {}),
			}))
		: undefined;
	return {
		kind: "prompt",
		stepLabel,
		gate,
		promptText: formatStepPrompt({
			stepIndex: pos.index,
			totalSteps: pos.total,
			stepName,
			workflowName: doc.name ? interpolateTemplate(doc.name, args) : undefined,
			prompt: interpolateTemplate(step.prompt, args, outputs),
			isResumedStep: input.rerun,
			instructions: input.instructions,
			outputRequirements: requirements,
		}),
	};
}
