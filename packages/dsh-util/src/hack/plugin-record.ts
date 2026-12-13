/**
 * @dsh-hack H-B1-10-plugin-record
 * @kind capability-gap
 * @env host
 * @layer core
 * @detect integration-test
 * @gap plugin records cannot be registered by installed packages: `appendPluginRecord` is restricted to `packages/experimental/*`
 * @breaks if `command/run` validation tightens or the session record shape changes
 * @removal-trigger upstream exposes plugin-record registration to installed packages
 *
 * The one writer for a session record disguised as a `command/run` + `command/done`
 * pair. This module owns the pair shape, the `source: { kind: "user" }` slot, the id
 * convention and the run-before-done ordering. It deliberately does not own the record
 * name, the payload schema, the done kind or text, or when the record is written: those
 * stay call-site decisions, so one primitive can serve records with different lifecycles.
 * Imported by host code only; no client bundle imports it, which is why it may use
 * `node:crypto`.
 */
import { randomUUID } from "node:crypto";
import { CommandId } from "@deepseek-ai/dsh-commands";
import type { Session } from "@deepseek-ai/dsh-session";

/** One plugin record as the caller describes it; the primitive supplies the disguise. */
export interface PluginRecordWrite {
	/** Record name; the reader folds on it, so the writer must not invent one. */
	readonly name: string;
	/** The payload as the command channel carries it: JSON text, or "" for a marker record. */
	readonly args: string;
	/** Stable id when the caller derives one from meaning; otherwise `${name}-<uuid>`. */
	readonly commandId?: CommandId;
	/** The outcome to settle immediately after the run; omit for a run-only record. */
	readonly done?: {
		readonly kind: "success" | "error";
		readonly text?: string;
	};
}

/**
 * Appends the disguised `command/run` and, when given, its `command/done`.
 *
 * The run always comes first and a done follows it immediately with the same id; the
 * returned id is the one written, so a caller can pair further records. Two calls
 * without a `commandId` get different ids.
 */
export function appendPluginRecord(
	session: Session,
	write: PluginRecordWrite,
): CommandId {
	const commandId =
		write.commandId ?? CommandId(`${write.name}-${randomUUID()}`);
	session.append("command/run", {
		commandId,
		name: write.name,
		args: write.args,
		source: { kind: "user" },
	});
	if (write.done !== undefined) {
		const { kind, text } = write.done;
		session.append(
			"command/done",
			text === undefined ? { commandId, kind } : { commandId, kind, text },
		);
	}
	return commandId;
}
