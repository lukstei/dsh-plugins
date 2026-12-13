/**
 * @dsh-hack H-B2-6-client-sessions
 * @kind private-surface
 * @env client
 * @layer core
 * @detect runtime-guard
 * @gap the shared Context merges the host session store into the client `sessions` service, so a client bundle can only name its own service by casting
 * @breaks if the client session service renames a member a plugin calls, or the merge stops mounting the client service
 * @removal-trigger upstream ships one Context type per environment, so a client `ctx.sessions` is typed as the client service
 *
 * Resolves the client session service from the merged `ctx.sessions`. It reads the
 * runtime object once and proves every member the caller names exists, so a private merge
 * that changes which service is mounted fails at plugin apply with the missing names
 * instead of a `TypeError` on first use. It deliberately does not call the service, retry,
 * or decide which members a plugin needs: that list is the call site's argument.
 */

/**
 * The `ctx.sessions` value as the client session service, after checking the members the
 * caller depends on.
 *
 * `@throws` when the merged context does not expose an object, or when one of `members`
 * is absent: either means the shared host/client merge no longer mounts the client
 * service. The message names every missing member.
 */
export function clientSessionService<T extends object>(
	merged: unknown,
	members: readonly (keyof T & string)[],
): T {
	if (typeof merged !== "object" || merged === null) {
		throw new Error(
			"client session service: ctx.sessions is not an object; the shared context no longer mounts the client service",
		);
	}
	const record = merged as Record<string, unknown>;
	const missing = members.filter((member) => record[member] === undefined);
	if (missing.length > 0) {
		throw new Error(
			`client session service: ctx.sessions lacks ${missing.join(", ")}; the merged context no longer carries the client service`,
		);
	}
	return merged as T;
}
