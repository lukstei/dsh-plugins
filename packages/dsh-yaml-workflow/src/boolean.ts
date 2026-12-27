/**
 * PURPOSE: Pure boolean parsing, template interpolation, and gate resolution helper functions.
 * ALLOWED: Pure computation, string parsing, template interpolation.
 * FORBIDDEN: No I/O, no framework dependencies, no side effects.
 */

import type { WorkflowDocument } from "./types.ts";

const OUTPUT_REF_PATTERN = /\{\{outputs\./;

/**
 * Converts a boolean, string, or unknown value into a strict boolean (true/false) or undefined if not a boolean representation.
 * CONTRACT:
 * - Input: unknown value (boolean, string, undefined, null, etc.).
 * - Output: boolean true for true / "true" (case-insensitive), false for false / "false" (case-insensitive), undefined otherwise.
 */
export function parseBoolean(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value === "string") {
		const trimmed = value.trim().toLowerCase();
		if (trimmed === "true") return true;
		if (trimmed === "false") return false;
	}
	return undefined;
}

/**
 * Interpolates {{args.<name>}} and {{outputs.<name>}} template variables in a text string.
 * CONTRACT:
 * - Input: raw template string, args map, and optional outputs map.
 * - Output: string with all {{args.*}} and {{outputs.*}} variables replaced.
 * - Throws: Error if an {{args.*}} variable is unresolvable.
 */
export function interpolateTemplate(
	template: string,
	args: Record<string, string>,
	outputs?: Record<string, string | readonly string[]>,
	context?: { readonly item?: string },
): string {
	let result = template.replace(
		/\{\{args\.([a-zA-Z0-9_-]+)\}\}/g,
		(_match, key: string) => {
			const value = args[key];
			if (value === undefined) {
				throw new Error(`Unresolved workflow argument: {{args.${key}}}`);
			}
			return value;
		},
	);
	if (context?.item !== undefined) {
		result = result.replace(/\{\{item\}\}/g, context.item);
	}
	if (outputs !== undefined) {
		result = result.replace(
			/\{\{outputs\.([a-zA-Z0-9_-]+)\}\}/g,
			(_match, key: string) => {
				const val = outputs[key];
				if (val === undefined) return String(val);
				if (Array.isArray(val)) {
					if (val.length === 0) return "";
					return val.map((item) => `- ${item}`).join("\n");
				}
				return String(val);
			},
		);
	}
	return result;
}

/**
 * Resolves a step gate declaration (boolean, templated string, or explicit description) into an active gate criteria string, or undefined if inactive.
 * CONTRACT:
 * - Input: gate (string | boolean | undefined), args map, optional outputs map, optional fallback stepName.
 * - Output: resolved gate description string if active, or undefined if inactive (false, "false", empty, or undefined).
 */
export function resolveGate(
	gate: string | boolean | undefined,
	args: Record<string, string> = {},
	outputs?: Record<string, string | readonly string[]>,
	stepName?: string,
): string | undefined {
	if (gate === undefined) {
		return undefined;
	}
	if (typeof gate === "boolean") {
		return gate ? stepName || "Gate" : undefined;
	}
	const interpolated = interpolateTemplate(gate, args, outputs).trim();
	if (interpolated === "") {
		return undefined;
	}
	const interpolatedBool = parseBoolean(interpolated);
	if (interpolatedBool === false) {
		return undefined;
	}
	if (interpolatedBool === true) {
		return stepName || "Gate";
	}
	return interpolated;
}

/**
 * Strips surrounding single or double quotes from a string.
 */
export function unquote(text: string): string {
	return text.replace(/^(['"])(.*)\1$/, "$2");
}

function splitTopLevel(expr: string, op: "||" | "&&"): string[] {
	const parts: string[] = [];
	let start = 0;
	let quote: "'" | '"' | undefined;
	let inTemplate = false;

	for (let i = 0; i < expr.length; i++) {
		const ch = expr[i];
		if (quote) {
			if (ch === quote) {
				quote = undefined;
			}
			continue;
		}
		if (inTemplate) {
			if (ch === "}" && expr[i + 1] === "}") {
				inTemplate = false;
				i++;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (ch === "{" && expr[i + 1] === "{") {
			inTemplate = true;
			i++;
			continue;
		}
		if (ch === op[0] && expr[i + 1] === op[1]) {
			const segment = expr.slice(start, i).trim();
			if (segment.length === 0) {
				throw new Error(
					`Invalid step condition '${expr}': empty operand around '${op}'.`,
				);
			}
			parts.push(segment);
			i++;
			start = i + 1;
		}
	}

	const tail = expr.slice(start).trim();
	if (parts.length > 0 && tail.length === 0) {
		throw new Error(
			`Invalid step condition '${expr}': empty operand around '${op}'.`,
		);
	}
	parts.push(tail);
	return parts;
}

function evaluateSingleCondition(
	expr: string,
	args: Record<string, string>,
	outputs?: Record<string, string | readonly string[]>,
): boolean {
	const cmpMatch = expr.match(/^(.*?)\s*(==|!=)\s*(.*?)$/);
	if (cmpMatch) {
		const left = unquote(
			interpolateTemplate(cmpMatch[1].trim(), args, outputs).trim(),
		);
		const op = cmpMatch[2];
		const right = unquote(
			interpolateTemplate(cmpMatch[3].trim(), args, outputs).trim(),
		);
		return op === "==" ? left === right : left !== right;
	}

	if (expr.startsWith("!")) {
		const val = unquote(
			interpolateTemplate(expr.slice(1).trim(), args, outputs).trim(),
		);
		return parseBoolean(val) !== true;
	}

	const val = unquote(interpolateTemplate(expr, args, outputs).trim());
	return parseBoolean(val) === true;
}

/**
 * Purpose: Evaluates a step condition string against resolved arguments and outputs.
 * CONTRACT:
 * - Inputs: condition template string, resolved args dictionary, and optional outputs dictionary.
 * - Outputs: boolean indicating whether the step condition is satisfied.
 * - Supported patterns:
 *   - Compound expressions with `||` and `&&` (`&&` binds tighter than `||`; parentheses are not supported)
 *   - Equality / inequality comparison: `<left> == <right>` or `<left> != <right>`
 *   - Negated boolean: `!<expr>`
 *   - Direct boolean: `<expr>` (truthy strictly if "true")
 */
export function evaluateStepCondition(
	condition: string,
	args: Record<string, string>,
	outputs?: Record<string, string | readonly string[]>,
): boolean {
	const trimmed = condition.trim();
	if (trimmed.length === 0) return false;

	const orBranches = splitTopLevel(trimmed, "||");
	return orBranches.some((orBranch) =>
		splitTopLevel(orBranch, "&&").every((atom) =>
			evaluateSingleCondition(atom, args, outputs),
		),
	);
}

export interface StepPosition {
	/** 0-based position within the reachable step list. */
	readonly index: number;
	/** Total number of reachable steps. */
	readonly total: number;
}

/**
 * Purpose: Computes the ordered raw step indices reachable for the given resolved args.
 * Contract:
 * - Inputs: workflow document (steps) and resolved args.
 * - Outputs: ordered raw step indices. Steps whose `if:` or solo `gate:` depends on `{{outputs.*}}`
 *   are kept conservatively so displayed step totals never change mid-run. Print steps stay counted.
 */
export function reachableStepIndices(
	doc: Pick<WorkflowDocument, "steps">,
	args: Record<string, string>,
): readonly number[] {
	const indices: number[] = [];
	for (let i = 0; i < doc.steps.length; i++) {
		const step = doc.steps[i];
		if (
			step.if &&
			!OUTPUT_REF_PATTERN.test(step.if) &&
			!evaluateStepCondition(step.if, args)
		) {
			continue;
		}
		if (step.kind === "prompt" && step.isSoloGate) {
			const dependsOnOutput =
				typeof step.gate === "string" && OUTPUT_REF_PATTERN.test(step.gate);
			if (
				!dependsOnOutput &&
				resolveGate(step.gate, args, undefined, step.name) === undefined
			) {
				continue;
			}
		}
		indices.push(i);
	}
	return indices;
}

/**
 * Purpose: Maps a raw document step index to its 0-based position within `reachable`.
 * Contract: Returns undefined if `rawIndex` is not in `reachable`.
 */
export function stepDisplayPosition(
	rawIndex: number,
	reachable: readonly number[],
): StepPosition | undefined {
	const index = reachable.indexOf(rawIndex);
	if (index === -1) return undefined;
	return { index, total: reachable.length };
}

/**
 * Purpose: Returns the first reachable raw step index at or after `rawIndex`, or undefined if none remain.
 */
export function nextReachableStepIndex(
	rawIndex: number,
	reachable: readonly number[],
): number | undefined {
	return reachable.find((index) => index >= rawIndex);
}
