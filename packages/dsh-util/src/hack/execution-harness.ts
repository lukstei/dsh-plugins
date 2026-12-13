/**
 * @dsh-hack H-B2-13-execution-harness
 * @kind capability-gap
 * @env shared
 * @layer acp-adapter
 * @detect runtime-guard
 * @gap a profile or provider carries no structured execution-harness identity, so "is this an ACP agent, and which one?" is read from the `acp-` route prefix and hardcoded `agy` / `antigravity` / `codex` / `claude` spellings
 * @breaks if the adapter renames its route prefix or a harness spelling, or a new harness appears: callers silently fall back to the DSH harness
 * @removal-trigger upstream exposes a structured execution harness on the profile or provider (e.g. `ctx.agents.executionHarness`)
 *
 * Pure string parse of a profile, provider or route into an execution harness. It decides
 * only the identity; per-harness policy stays with the caller.
 */

/** Provider route prefix the ACP adapter registers for each profile. */
export const ACP_ROUTE_PREFIX = "acp-";

/** Harness name of an ACP agent: a known spelling or the raw route suffix. */
export type AcpHarness = "codex" | "agy" | (string & {});

/** Who executes tool calls: the DSH runtime itself or an ACP agent. */
export type ExecutionHarness =
	| { readonly type: "dsh" }
	| { readonly type: "acp"; readonly harness: AcpHarness };

/**
 * Resolves the execution harness from an optional profile, provider, or route string.
 *
 * Rules:
 * - `undefined`, `null`, `""`, or `"dsh"` -> `{ type: "dsh" }`
 * - `"antigravity"`, `"agy"`, `"acp-antigravity"`, `"acp-agy"` -> `{ type: "acp", harness: "agy" }`
 * - `"codex"`, `"acp-codex"` -> `{ type: "acp", harness: "codex" }`
 * - `"claude"`, `"acp-claude"`, `"acp-claude-acp"` -> `{ type: "acp", harness: "claude" }`
 * - `"acp-<name>"` -> `{ type: "acp", harness: "<name>" }`
 * - Any other string -> `{ type: "dsh" }`
 */
export function resolveExecutionHarness(
	input?: string | null,
): ExecutionHarness {
	if (input === undefined || input === null) {
		return { type: "dsh" };
	}
	const trimmed = input.trim().toLowerCase();
	if (trimmed === "" || trimmed === "dsh") {
		return { type: "dsh" };
	}

	if (trimmed.startsWith(ACP_ROUTE_PREFIX)) {
		const route = trimmed.slice(ACP_ROUTE_PREFIX.length);
		if (
			route === "antigravity" ||
			route === "agy" ||
			route.startsWith("antigravity")
		) {
			return { type: "acp", harness: "agy" };
		}
		if (route === "codex" || route.startsWith("codex")) {
			return { type: "acp", harness: "codex" };
		}
		if (route === "claude" || route.startsWith("claude")) {
			return { type: "acp", harness: "claude" };
		}
		return { type: "acp", harness: route };
	}

	if (
		trimmed === "antigravity" ||
		trimmed === "agy" ||
		trimmed.startsWith("antigravity")
	) {
		return { type: "acp", harness: "agy" };
	}
	if (trimmed === "codex" || trimmed.startsWith("codex")) {
		return { type: "acp", harness: "codex" };
	}

	// edge case: bare `claude` only, since `claude-*` is also a model id on non-ACP providers
	if (trimmed === "claude") {
		return { type: "acp", harness: "claude" };
	}

	return { type: "dsh" };
}
