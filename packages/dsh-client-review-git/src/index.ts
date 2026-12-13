import type { Context } from "@deepseek-ai/cordis";
import type { Session } from "@deepseek-ai/dsh-session";
import type { ToolExecution } from "@deepseek-ai/dsh-tools";
import type {} from "@deepseek-ai/dsh-working-directory";
import {
	GIT_REVIEW_RECORD,
	gitReviewArgs,
	gitReviewCommandId,
	gitReviewDoneText,
} from "@lukstei/dsh-util/hack/git-review-record";
import { appendPluginRecord } from "@lukstei/dsh-util/hack/plugin-record";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { repositoryFor, resolveCommitReview } from "./git-service.ts";
import { createGitReviewTool } from "./review-tool.ts";
import { WorkspaceReviewService } from "./workspace-review-service.ts";

export type { GitReviewToolOptions } from "./review-tool.ts";
export { createGitReviewTool } from "./review-tool.ts";
export { WorkspaceReviewService } from "./workspace-review-service.ts";

export const name = "dsh-client-git-diff";

export function apply(ctx: Context): void {
	ctx.plugin(WorkspaceReviewService);
	ctx.plugin({
		inject: ["tools", "agents", "workingDirectory"],
		apply: (toolCtx) => {
			const pending = new WeakMap<
				ToolExecution,
				{ session: Session; turn: number; scope: PresentedReviewScope }
			>();
			toolCtx.tools.register(
				createGitReviewTool({
					resolveTarget: async (agent, target, signal) => {
						const cwd = await toolCtx.workingDirectory.ensure(agent, signal);
						return resolveCommitReview(
							await repositoryFor(cwd, target.repository, signal),
							target,
							signal,
						);
					},
					onPresented: (exec, scope) => {
						if (exec.agent === undefined) return;
						const boundary = toolCtx.agents.turnBoundaryOf(exec.agent.session);
						const turn = boundary.lastTurn || 1;
						pending.set(exec, {
							session: exec.agent.session,
							turn,
							scope,
						});
					},
				}),
			);
			toolCtx.on("tools/result", (exec, result) => {
				const delivery = pending.get(exec);
				pending.delete(exec);
				if (delivery === undefined || result.isError) return;
				const { session, turn, scope } = delivery;
				appendPluginRecord(session, {
					name: GIT_REVIEW_RECORD,
					args: gitReviewArgs(turn, exec.callId, scope),
					commandId: gitReviewCommandId(exec.callId),
					done: {
						kind: "success",
						text: gitReviewDoneText(scope),
					},
				});
			});
		},
	});
}
