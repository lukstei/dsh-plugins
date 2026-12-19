/**
 * @dsh-hack H-B2-12-tool-argument-slots
 * @kind capability-gap
 * @env shared
 * @layer acp-adapter
 * @detect runtime-guard
 * @gap tool calls reach approval and sandbox code with different argument keys for the same fact (`CommandLine` / `command` / `cmd`, `TargetFile` / `path` / AGY `Path`) and no normalization
 * @breaks if a native tool or an ACP agent adds or renames an alias key, so a slot resolves to "none" and a command or path goes unchecked
 * @removal-trigger upstream normalizes tool parameters on `ToolExecution` before forwarding to approval handlers
 *
 * Resolves one semantic slot (command line, cwd, target path) across the known alias keys
 * and reports agreement, absence or conflict. Pure; the policy that acts on a conflict
 * stays with the caller.
 */

/** Outcome of resolving one semantic slot across its alias keys. */
export type SlotResolution =
	| { readonly kind: "none" }
	| {
			readonly kind: "resolved";
			readonly value: string;
			readonly presentKeys: readonly string[];
	  }
	| {
			readonly kind: "conflict";
			readonly keys: readonly string[];
			readonly reason: string;
	  };

/**
 * Resolves a semantic slot from an argument map across a set of known alias keys.
 *
 * Rules:
 * - If no known keys are present: returns `{ kind: "none" }`.
 * - If one key is present with a non-blank string: returns `{ kind: "resolved", value, presentKeys }`.
 * - If multiple keys are present:
 *   - If all present values are non-blank strings and equal:
 *     returns `{ kind: "resolved", value, presentKeys }` (safe agreement).
 *   - Otherwise: returns `{ kind: "conflict", keys, reason: "..." }`.
 * - If any present key has a non-string or blank string value: returns `{ kind: "conflict", keys, reason: "..." }`.
 */
export function resolveSemanticSlot(
	args: Readonly<Record<string, unknown>>,
	keys: readonly string[],
	slotName: string,
): SlotResolution {
	const presentKeys = keys.filter((k) => Object.hasOwn(args, k));
	if (presentKeys.length === 0) return { kind: "none" };

	const entries = presentKeys.map((k) => ({ key: k, value: args[k] }));
	const allValidStrings = entries.every(
		(e) => typeof e.value === "string" && e.value.trim() !== "",
	);
	if (!allValidStrings) {
		return {
			kind: "conflict",
			keys: presentKeys,
			reason: `Invalid or non-string value provided for ${slotName} keys (${presentKeys.join(", ")})`,
		};
	}

	const firstValue = entries[0].value as string;
	const allEqual = entries.every((e) => e.value === firstValue);
	if (!allEqual) {
		return {
			kind: "conflict",
			keys: presentKeys,
			reason: `Conflicting values provided for ${slotName} keys (${presentKeys.join(", ")})`,
		};
	}

	return {
		kind: "resolved",
		value: firstValue,
		presentKeys,
	};
}

/** Alias keys that carry a command line. */
export const COMMAND_LINE_KEYS = ["CommandLine", "command", "cmd"] as const;
/** Alias keys that carry a working directory. */
export const CWD_KEYS = ["Cwd", "cwd", "workdir"] as const;
/** Alias keys that carry a target file path; Antigravity native file tools use `Path`. */
export const FILE_PATH_KEYS = [
	"TargetFile",
	"target_file",
	"filePath",
	"file_path",
	"path",
	"file",
	"Path",
] as const;

/** Resolves the command-line slot of a tool argument map. */
export function resolveCommandLineSlot(
	args: Readonly<Record<string, unknown>>,
): SlotResolution {
	return resolveSemanticSlot(args, COMMAND_LINE_KEYS, "command");
}

/** Resolves the working-directory slot of a tool argument map. */
export function resolveCwdSlot(
	args: Readonly<Record<string, unknown>>,
): SlotResolution {
	return resolveSemanticSlot(args, CWD_KEYS, "working directory");
}

/** Resolves the target-file slot of a tool argument map. */
export function resolveFilePathSlot(
	args: Readonly<Record<string, unknown>>,
): SlotResolution {
	return resolveSemanticSlot(args, FILE_PATH_KEYS, "file path");
}

/**
 * If the slot is resolved and was supplied via 2+ alias keys, collapses them into `targetKey`.
 * Returns the transformed record, or the original record if no collapsing was needed.
 */
export function collapseSlot(
	args: Readonly<Record<string, unknown>>,
	slot: SlotResolution,
	targetKey: string,
): Readonly<Record<string, unknown>> {
	if (slot.kind !== "resolved" || slot.presentKeys.length < 2) {
		return args;
	}
	const result: Record<string, unknown> = { ...args };
	for (const key of slot.presentKeys) {
		delete result[key];
	}
	result[targetKey] = slot.value;
	return result;
}
