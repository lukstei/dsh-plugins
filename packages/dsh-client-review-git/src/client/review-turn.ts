import type { ConversationNodeDefinition } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-session/types";
import { workspaceTitleOf } from "@deepseek-ai/dsh-util-workspace-path";
import { GIT_REVIEW_RECORD } from "@lukstei/dsh-util/hack/git-review-record";
import { isRecord, parseJson } from "@lukstei/dsh-util/json";
import {
	branchLabel,
	GIT_REVIEW_TOOL,
	presentedReviewScopeSchema,
	reviewCommit,
	shortSha,
} from "@lukstei/dsh-util/review";
import type {
	PresentedReviewScope,
	ReviewLocation,
} from "@lukstei/dsh-util/types";
import type {} from "../review-tool.ts";

/** One successfully presented commit review. */
export interface GitReviewEntry {
	readonly id: string;
	readonly scope: PresentedReviewScope;
}

/** Turn-scoped review cards published by the presentation tool. */
export interface GitReviewTurnData {
	readonly reviews: readonly GitReviewEntry[];
}

declare module "@deepseek-ai/dsh-client-ui-conversation/client" {
	interface ConversationTurnDataMap {
		/** Successful `git_review_present` calls of this Turn, in call order. */
		"git-review": GitReviewTurnData;
	}
}

interface State {
	readonly turn: number;
	readonly calls: ReadonlySet<string>;
	readonly reviews: readonly GitReviewEntry[];
}

function parseScope(value: unknown): PresentedReviewScope | null {
	const scope = presentedReviewScopeSchema.safeParse(value);
	return scope.success ? scope.data : null;
}

/**
 * Where a presented review lives: its branch label, or the repository name for a commit without a branch anchor.
 * @param scope - anchored or bare commit review.
 * @returns the location of the commit, marked as a branch or a repository.
 */
export function scopeLocation(scope: PresentedReviewScope): ReviewLocation {
	return scope.kind === "branch"
		? { kind: "branch", name: branchLabel(scope.ref) }
		: { kind: "repository", name: workspaceTitleOf(scope.repository) };
}

/**
 * Card subtitle for a presented review: its short SHA and where it lives.
 * @param scope - anchored or bare commit review.
 * @returns the short SHA followed by the branch or repository name.
 */
export function scopeDescription(scope: PresentedReviewScope): string {
	return `${shortSha(reviewCommit(scope).sha)} · ${scopeLocation(scope).name}`;
}

/**
 * Window title for a presented review: the repository, anchor branch, short SHA and subject.
 * @param scope - anchored or bare commit review.
 * @returns the one-line review header shown in the session window title bar.
 */
export function reviewWindowTitle(scope: PresentedReviewScope): string {
	const commit = reviewCommit(scope);
	const repository = workspaceTitleOf(scope.repository);
	const name = repository === "" ? scope.repository : repository;
	const location =
		scope.kind === "branch" ? `${name} / ${branchLabel(scope.ref)}` : name;
	return `${location} · ${shortSha(commit.sha)} · ${commit.subject}`;
}

/**
 * Turn-local accumulator for presentation calls; it publishes no view Node.
 * The tool persists the resolved scope on the successful `tool/result`, so a
 * resumed or replayed session rebuilds the same cards without host reads.
 */
export const gitReviewDefinition: ConversationNodeDefinition<State> = {
	kind: "git-review",
	match: (event) => {
		if (event.type === "turn/start")
			return { id: String(event.data.turn), role: "start" };
		if (event.type === "command/run" && event.data.name === GIT_REVIEW_RECORD) {
			const data = parseJson(event.data.args ?? "");
			return isRecord(data) && typeof data.turn === "number"
				? { id: String(data.turn), role: "update" }
				: null;
		}
		if (event.type === "tool/call")
			return event.data.name === GIT_REVIEW_TOOL
				? { id: String(event.data.turn), role: "update" }
				: null;
		if (event.type === "tool/result")
			return { id: String(event.data.turn), role: "update" };
		return null;
	},
	start: (_context, match) => {
		if (match.event.type !== "turn/start")
			throw new Error("git-review start requires turn/start");
		return { turn: match.event.data.turn, calls: new Set(), reviews: [] };
	},
	update: (context, match) => {
		const event = match.event;
		if (event.type === "command/run" && event.data.name === GIT_REVIEW_RECORD) {
			const data = parseJson(event.data.args ?? "");
			if (isRecord(data)) {
				const scope = parseScope(data.scope);
				if (scope !== null) {
					const id = data.callId ? String(data.callId) : `review-${event.seq}`;
					if (context.state.reviews.some((review) => review.id === id)) {
						return context.state;
					}
					return {
						...context.state,
						reviews: [...context.state.reviews, { id, scope }],
					};
				}
			}
			return context.state;
		}
		if (event.type === "tool/call") {
			const calls = new Set(context.state.calls);
			calls.add(String(event.data.callId));
			return { ...context.state, calls };
		}
		if (event.type !== "tool/result") return context.state;
		const callId = String(event.data.message.source.callId);
		if (!context.state.calls.has(callId)) return context.state;
		const calls = new Set(context.state.calls);
		calls.delete(callId);
		if (event.data.message.isError) return { ...context.state, calls };
		if (context.state.reviews.some((review) => review.id === callId)) {
			return { ...context.state, calls };
		}
		const scope = parseScope(event.data.meta);
		if (scope === null) return { ...context.state, calls };
		return {
			...context.state,
			calls,
			reviews: [...context.state.reviews, { id: callId, scope }],
		};
	},
	buildLocationData: (context, scope, previous) => {
		const state = context.state;
		if (scope !== "turn" || state === undefined) return null;
		if (
			previous?.kind === "turn" &&
			previous.turn === state.turn &&
			previous.key === "git-review" &&
			previous.value.reviews === state.reviews
		)
			return previous;
		return {
			kind: "turn",
			turn: state.turn,
			key: "git-review",
			value: { reviews: state.reviews },
		};
	},
};
