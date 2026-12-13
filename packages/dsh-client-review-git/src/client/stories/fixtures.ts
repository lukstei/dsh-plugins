import type { TypertRemoteNamespace } from "@deepseek-ai/dsh-typert-protocol";
import type {
	GitDiffView,
	GitReviewComment,
	PresentedReviewScope,
} from "@lukstei/dsh-util/types";

export const presentScope: PresentedReviewScope = {
	kind: "branch",
	repository: "/repo/project-alpha",
	ref: "refs/heads/feature/oauth",
	base: { kind: "manual", ref: "refs/remotes/origin/main" },
	revision: {
		kind: "commit",
		commit: {
			sha: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
			subject: "feat: Implement PKCE code challenge verification",
			author: "Jane Doe",
			date: "2026-11-03T10:00:00Z",
		},
	},
};

export function createMockComment(
	id: string,
	text: string,
	path = "src/auth.ts",
	start = 10,
	end = 12,
): GitReviewComment {
	return {
		id,
		path,
		text,
		side: "after",
		line: start,
		snapshot: {
			kind: "revision",
			repository: "/repo/project-alpha",
			before: "1111111111111111111111111111111111111111",
			after: "2222222222222222222222222222222222222222",
		},
		range: {
			start,
			end,
			side: "additions",
			endSide: "additions",
		},
	};
}

export function createMockDiffView(path = "src/auth.ts"): GitDiffView {
	return {
		target: "refs/remotes/origin/main",
		snapshot: {
			kind: "revision",
			repository: "/repo/project-alpha",
			before: "1111111111111111111111111111111111111111",
			after: "2222222222222222222222222222222222222222",
		},
		summary: { files: 2, added: 24, deleted: 6 },
		diffs: [
			{
				path,
				status: "modified",
				addedLines: 18,
				deletedLines: 6,
			},
			{
				path: "src/auth.spec.ts",
				status: "added",
				addedLines: 6,
				deletedLines: 0,
			},
		],
	};
}

export function createMockApi(): TypertRemoteNamespace<"workspaceReview"> {
	const diffView = createMockDiffView();

	return {
		view: async () => ({
			ok: true,
			value: { kind: "diff", view: diffView },
		}),
		file: async () => ({
			ok: true,
			value: {
				kind: "text",
				before: "export function auth() {\n  return false;\n}\n",
				after:
					"export function auth(pkce?: string) {\n  if (!pkce) throw new Error('PKCE required');\n  return true;\n}\n",
			},
		}),
	};
}
