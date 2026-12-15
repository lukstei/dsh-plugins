/**
 * PURPOSE: Reads run outputs for templating and declares which names are lists.
 * ALLOWED: parser helpers, document types.
 * FORBIDDEN: I/O; imports from legacy runner/effects/fold files.
 */

import { parseListOutput } from "../parser.ts";
import type { WorkflowDocument } from "../types.ts";

export type TemplateOutputs = Record<string, string | readonly string[]>;

/** Names declared with `type: list` anywhere in the document. */
function listOutputNames(doc: WorkflowDocument): ReadonlySet<string> {
	const names = new Set<string>();
	for (const step of doc.steps) {
		if (step.kind === "print") continue;
		// A `foreach` step collects what each item produced into a list under every output name.
		if (step.kind === "subagent" && step.foreach !== undefined) {
			if (step.output) names.add(step.output);
			for (const name of Object.keys(step.outputs ?? {})) names.add(name);
		}
		for (const [name, def] of Object.entries(step.outputs ?? {})) {
			if (def.type === "list") names.add(name);
		}
	}
	return names;
}

/**
 * Purpose: Turn the raw string outputs of a run state into the values templates interpolate.
 * Contract:
 * - Inputs: the document and the state's raw outputs (lists are JSON array strings).
 * - Outputs: lists parsed into arrays; a list whose value no longer parses stays a string.
 * - Throws: None.
 */
export function templateOutputs(
	doc: WorkflowDocument,
	raw: Readonly<Record<string, string>>,
): TemplateOutputs {
	const lists = listOutputNames(doc);
	const result: TemplateOutputs = {};
	for (const [name, value] of Object.entries(raw)) {
		if (!lists.has(name)) {
			result[name] = value;
			continue;
		}
		const parsed = parseListOutput(name, value, { type: "list" });
		result[name] = parsed.kind === "success" ? parsed.value : value;
	}
	return result;
}
