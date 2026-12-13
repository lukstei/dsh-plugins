/**
 * @dsh-hack H-B2-2-acp-permission-prefix
 * @kind private-surface
 * @env client
 * @layer acp-adapter
 * @detect runtime-guard
 * @gap the adapter publishes permission requests as `kind: "question"` with synthetic `acp-permission:` ids instead of a typed interaction
 * @breaks if the adapter drops the id prefix or publishes permission requests under another interaction kind
 * @removal-trigger upstream models an approval interaction distinctly from a question
 * @proposed a typed interaction union (`permission` vs `question`) on the session interaction models
 *
 * Recognizes the adapter's permission disguise on one pending interaction. It owns the
 * prefix and the two places it appears (the interaction key and the question ids) so the
 * two client surfaces cannot drift. It deliberately does not classify the interaction:
 * the resulting alert kind and its copy stay at the call site.
 */

const ACP_PERMISSION_PREFIX = "acp-permission:";

/** The pending-interaction fields that can carry the adapter's permission marker. */
export interface AcpPermissionMarker {
	/** The interaction key; the adapter prefixes it for permission requests. */
	readonly key?: string | undefined;
	/** The question list, when the interaction publishes one. */
	readonly questions?:
		| readonly { readonly id?: string | undefined }[]
		| undefined;
}

/**
 * Whether the interaction is an ACP permission request published under the question
 * kind: its key or one of its question ids starts with `acp-permission:`.
 */
export function isAcpPermissionInteraction(
	interaction: AcpPermissionMarker,
): boolean {
	if (
		interaction.key !== undefined &&
		interaction.key.startsWith(ACP_PERMISSION_PREFIX)
	) {
		return true;
	}
	const questions = interaction.questions;
	if (questions === undefined) return false;
	if (!Array.isArray(questions)) return false;
	return questions.some((question) => {
		// edge case: the pending-interaction payload is untrusted and can carry a non-object entry.
		if (typeof question !== "object" || question === null) return false;
		return (
			typeof question.id === "string" &&
			question.id.startsWith(ACP_PERMISSION_PREFIX)
		);
	});
}
