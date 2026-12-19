/**
 * @dsh-hack H-B3-7-session-title-record
 * @kind capability-gap
 * @env host
 * @layer core
 * @detect integration-test
 * @gap no public API appends a provider-sourced `session/title` outside a registered title provider: `rename` records a `user`-pinned title and `refresh` always appends even when unchanged
 * @breaks if the `session/title` event shape or its acceptance validation changes, the append throws and no title is written
 * @removal-trigger upstream exposes a no-change/decline provider result or a public API that accepts a provider-sourced title without appending when unchanged
 *
 * The one writer for a provider-sourced session title outside the title service. It owns
 * validation, normalization, the byte cap and the event shape; when to write, the provider
 * id, the model identity and the message set stay call-site decisions. Host-only: no
 * client bundle imports it.
 */
import { type Session, SessionSeq } from "@deepseek-ai/dsh-session";
import {
	normalizeSessionTitle,
	type SessionTitleModelIdentity,
	SessionTitleProviderId,
} from "@deepseek-ai/dsh-session-title";

/** One provider-sourced title to append to a session log. */
export interface ProviderSessionTitleWrite {
	/** Raw title text; normalized and capped before it is appended. */
	readonly title: string;
	/** Exact human `user/message` seqs the title derives from, strictly increasing. */
	readonly messageSeqs: readonly number[];
	/** Non-empty title-provider id recorded on the title event. */
	readonly provider: string;
	/** Auxiliary model that produced the title, when one was used. */
	readonly model?: SessionTitleModelIdentity;
	/** Positive UTF-8 byte cap; keep equal to the title service's `maxTitleBytes`. */
	readonly maxTitleBytes: number;
}

function admittedSeqs(seqs: readonly number[]): SessionSeq[] {
	if (seqs.length === 0) {
		throw new Error(
			"session-title-record: at least one message seq is required",
		);
	}
	const admitted: SessionSeq[] = [];
	let previous = -1;
	for (const seq of seqs) {
		if (!Number.isSafeInteger(seq) || seq < 0 || seq <= previous) {
			throw new Error(
				"session-title-record: message seqs must be unique, ordered non-negative integers",
			);
		}
		admitted.push(SessionSeq(seq));
		previous = seq;
	}
	return admitted;
}

function admittedModel(
	model: SessionTitleModelIdentity,
): SessionTitleModelIdentity {
	if (model.provider.length === 0 || model.model.length === 0) {
		throw new Error(
			"session-title-record: model provider and model must be non-empty strings",
		);
	}
	return { provider: model.provider, model: model.model };
}

/**
 * Appends one provider-sourced `session/title` event, normalizing and capping the
 * title with the title service's own rules and rejecting malformed input.
 *
 * Degradation path: when the private event shape stops validating, `append` throws
 * and no title is written; the caller's current title stays in place.
 */
export function appendProviderSessionTitle(
	session: Session,
	write: ProviderSessionTitleWrite,
): void {
	if (write.provider.length === 0) {
		throw new Error(
			"session-title-record: provider must be a non-empty string",
		);
	}
	const title = normalizeSessionTitle(write.title, write.maxTitleBytes);
	if (title.length === 0) {
		throw new Error(
			"session-title-record: title must contain visible characters",
		);
	}
	const messageSeqs = admittedSeqs(write.messageSeqs);
	session.append("session/title", {
		title,
		messageSeqs,
		source: {
			kind: "provider",
			provider: SessionTitleProviderId(write.provider),
			...(write.model === undefined
				? {}
				: { model: admittedModel(write.model) }),
		},
	});
}
