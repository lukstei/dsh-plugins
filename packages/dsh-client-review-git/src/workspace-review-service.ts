/**
 * PURPOSE: Host Remote surface of a presented review: the diff of one presented
 * commit and the two sides of one of its files. It reads no session state; the
 * session id in the wire signature exists only to route the access-control
 * resource.
 */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-session";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import {
	presentedReviewScopeSchema,
	reviewCommit,
} from "@lukstei/dsh-util/review";
import type {
	GitFileContents,
	GitSnapshot,
	PresentedReviewScope,
	ReviewView,
} from "@lukstei/dsh-util/types";
import { compare, readFileContents } from "./git-service.ts";

export class WorkspaceReviewService extends TypertRemoteService {
	constructor(ctx: Context) {
		super(ctx, "workspaceReview");
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async view(
		_sessionId: string,
		scope: PresentedReviewScope,
		signal: AbortSignal,
	): Promise<ReviewView> {
		// trust boundary: the wire type is erased, so parse what the client sent before reading Git.
		const presented = presentedReviewScopeSchema.parse(scope);
		return {
			kind: "diff",
			view: await compare(
				presented.repository,
				reviewCommit(presented).sha,
				signal,
			),
		};
	}

	@Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })
	async file(
		_sessionId: string,
		snapshot: GitSnapshot,
		path: string,
		signal: AbortSignal,
	): Promise<GitFileContents> {
		return readFileContents(snapshot, path, signal);
	}
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		workspaceReview: WorkspaceReviewService;
	}
}
