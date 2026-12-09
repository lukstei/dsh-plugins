import type {} from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-session/types";
import { defineTool, type ToolExecution } from "@deepseek-ai/dsh-tools";
import { workspaceTitleOf } from "@deepseek-ai/dsh-util-workspace-path";
import {
	GIT_REVIEW_TOOL,
	reviewCommit,
	reviewTargetSchema,
	shortSha,
} from "@lukstei/util-review-ui/review";
import type {
	PresentedReviewScope,
	ReviewTarget,
} from "@lukstei/util-review-ui/types";

/** Callback options for presentation tool lifecycle. */
export interface GitReviewToolOptions {
	/**
	 * Resolve the target before it becomes a card; an unresolvable one fails the call
	 * instead of leaving a card whose Review button can only fail.
	 */
	resolveTarget: (
		sessionId: string,
		target: ReviewTarget,
		signal: AbortSignal,
	) => Promise<PresentedReviewScope>;
	onPresented?: (exec: ToolExecution, scope: PresentedReviewScope) => void;
}

/** Commit record as the model-facing output schema declares it; both scope arms carry one. */
const commitValueSchema = {
	type: "object",
	required: true,
	properties: {
		sha: { type: "string", required: true },
		subject: { type: "string", required: true },
		author: { type: "string", required: true },
		date: { type: "string", required: true },
	},
	additionalProperties: false,
} as const;

/**
 * Build the presentation tool for Git reviews.
 * @param options - target resolution and presentation lifecycle callbacks.
 * @returns the registered tool definition.
 */
export function createGitReviewTool(options: GitReviewToolOptions) {
	return defineTool({
		name: GIT_REVIEW_TOOL,
		description:
			"Present one commit's review card in the transcript. Call it once for every commit you created, with that commit and its repository; never present a branch. Use it instead of writing the commit SHA and message in the reply when the user should inspect them.",
		parameters: {
			repository: {
				type: "string",
				required: true,
				description:
					"Absolute path, or a path relative to the session working directory, of a file or directory inside the repository. Use `.` for the session's own repository.",
			},
			commit: {
				type: "string",
				required: true,
				description:
					"Commit SHA or a ref that resolves to one, e.g. `abc1234` or `HEAD~1`.",
			},
		},
		output: {
			schema: {
				oneOf: [
					{
						type: "object",
						properties: {
							kind: { type: "string", const: "branch", required: true },
							repository: { type: "string", required: true },
							ref: { type: "string", required: true },
							base: {
								type: "object",
								required: true,
								properties: {
									kind: { type: "string", const: "manual", required: true },
									ref: { type: "string", required: true },
								},
								additionalProperties: false,
							},
							revision: {
								type: "object",
								required: true,
								properties: {
									kind: { type: "string", const: "commit", required: true },
									commit: commitValueSchema,
								},
								additionalProperties: false,
							},
						},
						additionalProperties: false,
					},
					{
						type: "object",
						properties: {
							kind: { type: "string", const: "commit", required: true },
							repository: { type: "string", required: true },
							commit: commitValueSchema,
						},
						additionalProperties: false,
					},
				],
			},
			render: (_args, value) => {
				const repo = ` (${workspaceTitleOf(value.repository)})`;
				const commit = reviewCommit(value);
				return [
					{
						type: "text",
						text: `Git review ready: ${shortSha(commit.sha)} — ${commit.subject}${repo}`,
					},
				];
			},
			presentationMeta: (_args, value) => value,
		},
		async execute(args, exec) {
			if (exec.agent === undefined)
				throw new Error("git_review_present requires an agent Session");
			exec.signal.throwIfAborted();
			const target = reviewTargetSchema.parse(args);
			let scope: PresentedReviewScope;
			try {
				scope = await options.resolveTarget(
					exec.agent.session.id,
					target,
					exec.signal,
				);
			} catch (error) {
				// edge case: a cancelled resolve is a cancellation, not a review failure
				exec.signal.throwIfAborted();
				throw new Error(
					`git_review_present: cannot review ${target.commit} in ${target.repository}: ${error instanceof Error ? error.message : String(error)}`,
					{ cause: error },
				);
			}
			options.onPresented?.(exec, scope);
			return scope;
		},
	});
}
