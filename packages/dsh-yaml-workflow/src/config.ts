/**
 * PURPOSE: Plugin configuration schema and startup validation for model shortcuts.
 * ALLOWED: Config schema definition, pure validation and normalization of configured values.
 * FORBIDDEN: No I/O, no runtime state, no side effects other than throwing on invalid config.
 */

import Schema from "@deepseek-ai/schemastery";
import {
	INHERIT_MODEL,
	parseSubagentShorthand,
	RUNNER_MODEL_TOKENS,
} from "./parser.ts";
import {
	type ModelShortcutMap,
	type ModelShortcutRoute,
	SUBAGENT_CAPABILITY_NAMES,
	type SubagentCapability,
} from "./types.ts";

export interface WorkflowConfig {
	readonly modelShortcuts: Readonly<Record<string, string>>;
	subagentWith: SubagentCapability[];
}

export const Config: Schema<WorkflowConfig> = Schema.object({
	modelShortcuts: Schema.dict(Schema.string())
		.default({})
		.description(
			"Short names for full subagent model routes '<llmProvider>/<model>[:thinking]', e.g. fast: deepseek/deepseek-chat.",
		),
	subagentWith: Schema.array(
		Schema.union(SUBAGENT_CAPABILITY_NAMES.map((name) => Schema.const(name))),
	)
		.default([])
		.description(
			"Capabilities subagents keep by default ('agents-md', 'skills'). Subagents start without both unless the step lists them in 'with'. Not applied to fork subagents.",
		),
});

const SHORTCUT_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * Purpose: Validates the configured model shortcuts and parses their routes.
 * CONTRACT:
 * - Inputs: Raw shortcut mapping from the plugin config.
 * - Outputs: Parsed model routes keyed by shortcut name.
 * - Throws: Error listing every invalid entry; the plugin must not apply then.
 */
export function parseModelShortcuts(
	raw: Readonly<Record<string, string>>,
): ModelShortcutMap {
	const errors: string[] = [];
	const routes: Record<string, ModelShortcutRoute> = Object.create(null);

	for (const [shortcutName, value] of Object.entries(raw)) {
		if (!SHORTCUT_NAME.test(shortcutName)) {
			errors.push(
				`modelShortcuts.${shortcutName}: shortcut names must match ${SHORTCUT_NAME.source}`,
			);
			continue;
		}
		if (
			shortcutName === INHERIT_MODEL ||
			RUNNER_MODEL_TOKENS.some((token) => shortcutName === token)
		) {
			errors.push(
				`modelShortcuts.${shortcutName}: '${shortcutName}' is reserved by the subagent shorthand`,
			);
			continue;
		}

		let parsed: ReturnType<typeof parseSubagentShorthand>;
		try {
			parsed = parseSubagentShorthand(value);
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			errors.push(`modelShortcuts.${shortcutName}: ${message}`);
			continue;
		}

		if (parsed.preset !== undefined) {
			errors.push(
				`modelShortcuts.${shortcutName}: shortcut values cannot set an agent preset; name one in the step's model shorthand ('@preset/<name>/<shortcut>')`,
			);
			continue;
		}
		if (parsed.model === INHERIT_MODEL) {
			errors.push(
				`modelShortcuts.${shortcutName}: '${INHERIT_MODEL}' is reserved for the parent route`,
			);
			continue;
		}
		if (parsed.llmProvider === undefined || parsed.model === undefined) {
			errors.push(
				`modelShortcuts.${shortcutName}: expected '<llmProvider>/<model>[:thinking]' (for example 'deepseek/deepseek-chat'), got '${value}'`,
			);
			continue;
		}

		routes[shortcutName] = {
			llmProvider: parsed.llmProvider,
			model: parsed.model,
			...(parsed.thinking !== undefined ? { thinking: parsed.thinking } : {}),
		};
	}

	if (errors.length > 0) {
		throw new Error(
			`Invalid config for dsh-workflow-runner:\n${errors.map((error) => `- ${error}`).join("\n")}`,
		);
	}

	return routes;
}
