import type { ConversationNodeDefinition } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-session/types";
import { workspaceTitleOf } from "@deepseek-ai/dsh-util-workspace-path";
import {
	branchLabel,
	GIT_REVIEW_TOOL,
	presentedReviewScopeSchema,
	reviewCommit,
	shortSha,
} from "@lukstei/util-review-ui/review";
import type { PresentedReviewScope } from "@lukstei/util-review-ui/types";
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
 * Branch a presented review is anchored to.
 * @param scope - anchored or bare commit review.
 * @returns the branch label, or undefined for a commit with no branch anchor.
 */
export function scopeBranchName(
	scope: PresentedReviewScope,
): string | undefined {
	return scope.kind === "branch" ? branchLabel(scope.ref) : undefined;
}

/**
 * Card subtitle for a presented review: its short SHA and where it lives.
 * @param scope - anchored or bare commit review.
 * @returns the short SHA followed by the branch or repository name.
 */
export function scopeDescription(scope: PresentedReviewScope): string {
	const commit = reviewCommit(scope);
	const branch = scopeBranchName(scope);
	const where =
		branch === undefined ? workspaceTitleOf(scope.repository) : branch;
	return `${shortSha(commit.sha)} · ${where}`;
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
		if (event.type === "command/run" && event.data.name === "git-review") {
			try {
				const data = JSON.parse(event.data.args ?? "{}");
				return typeof data === "object" &&
					data !== null &&
					"turn" in data &&
					typeof data.turn === "number"
					? { id: String(data.turn), role: "update" }
					: null;
			} catch {
				return null;
			}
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
		if (event.type === "command/run" && event.data.name === "git-review") {
			try {
				const data = JSON.parse(event.data.args ?? "{}") as {
					callId?: string;
					scope?: unknown;
				};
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
			} catch (error) {
				if (!(error instanceof SyntaxError)) throw error;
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
