/**
 * The two log shapes every plugin folds: one `command/run` record per user command
 * and one `skill` tool call per loaded skill.
 */
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import { isRecord, parseJson } from "./json.ts";

/** One persisted `command/run` whose args parsed, in log order. */
export interface CommandRun {
	readonly seq: number;
	/** The raw persisted args string, for a caller that copies it into a new record. */
	readonly args: string;
	/** The parsed args; whatever JSON the command recorded, never `undefined`. */
	readonly payload: unknown;
}

/**
 * Every `command/run` of `name` in `events`, oldest first.
 *
 * Skips another name, missing args, and args that do not parse: an unreadable
 * record carries no facts, and every caller ignores it the same way.
 */
export function* commandRuns(
	events: readonly SessionEvent[],
	name: string,
): Generator<CommandRun> {
	for (const event of events) {
		if (event.type !== "command/run" || event.data.name !== name) continue;
		const args = event.data.args;
		if (typeof args !== "string") continue;
		const payload = parseJson(args);
		if (payload === undefined) continue;
		yield { seq: event.seq, args, payload };
	}
}

/**
 * Whether one `skill` tool call loaded `skillName`. `rawArgs` is the call's argument
 * JSON, still a string or already parsed; malformed arguments name no skill.
 */
export function skillInvoked(rawArgs: unknown, skillName: string): boolean {
	const payload = typeof rawArgs === "string" ? parseJson(rawArgs) : rawArgs;
	return isRecord(payload) && payload.name === skillName;
}
