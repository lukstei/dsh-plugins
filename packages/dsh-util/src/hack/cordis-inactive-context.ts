/**
 * @dsh-hack H-B3-5-cordis-inactive-context
 * @kind capability-gap
 * @env host
 * @layer core
 * @detect runtime-guard
 * @gap Cordis throws a generic `Error` containing "inactive context" when a fiber or session unloads mid-turn, with no structured error class
 * @breaks if Cordis rewords the message and drops the `INACTIVE_EFFECT` code, an unload is reported as a real failure
 * @removal-trigger Cordis exposes a structured inactive-context error class
 * @proposed a structured `InactiveContextError` class
 */

/** Whether `err` signals Cordis context inactivation during fiber unload. */
export function isInactiveContextError(err: unknown): boolean {
	if (
		typeof err === "object" &&
		err !== null &&
		(err as { readonly code?: unknown }).code === "INACTIVE_EFFECT"
	) {
		return true;
	}
	const message = err instanceof Error ? err.message : String(err);
	return message.includes("inactive context");
}
