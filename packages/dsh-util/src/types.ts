/**
 * PURPOSE: Shared data contracts for host Git reads and sidebar rendering.
 */

/**
 * A line range a reviewer annotated. The direction of the drag is preserved:
 * `start`/`side` are where the selection began, and the range may cross the
 * before/after divider, so `endSide` can differ from `side`.
 */
export interface SelectedLineRange {
	start: number;
	end: number;
	side: "deletions" | "additions";
	endSide: "deletions" | "additions";
}

/** One commit as the log and the review tool present it. */
export type GitCommit = {
	sha: string;
	subject: string;
	author: string;
	date: string;
};

/** A single commit that has no admissible branch anchor to review it in. */
export type CommitReviewScope = {
	kind: "commit";
	repository: string;
	commit: GitCommit;
};

/** A review anchored to a branch range; the persisted schema still accepts both base arms. */
export type BranchReviewScope = {
	kind: "branch";
	repository: string;
	ref: string;
	base: { kind: "automatic" } | { kind: "manual"; ref: string };
	revision: { kind: "all-commits" } | { kind: "commit"; commit: GitCommit };
};

/** What the presentation tool publishes: one commit, branch-anchored when a branch qualifies. */
export type PresentedReviewScope =
	| (Omit<BranchReviewScope, "base" | "revision"> & {
			base: { kind: "manual"; ref: string };
			revision: { kind: "commit"; commit: GitCommit };
	  })
	| CommitReviewScope;

/** Where a review card shows its commit: a branch label, or a repository name without a branch anchor. */
export type ReviewLocation =
	| { kind: "branch"; name: string }
	| { kind: "repository"; name: string };

/** One commit in one repository, as requested through the presentation tool. */
export interface ReviewTarget {
	repository: string;
	commit: string;
}

/** The diff the review pane is currently showing. */
export type ReviewView = { kind: "diff"; view: GitDiffView };

/** One file in a diff, with its status and line counts. */
export interface GitFileDiff {
	path: string;
	status: "added" | "deleted" | "modified";
	addedLines: number;
	deletedLines: number;
}

/** Aggregate line counts of a diff. */
export interface GitDiffSummary {
	files: number;
	added: number;
	deleted: number;
}

/** One repository the review pane can review, with its baselines and reviewable branches. */
export interface GitRepository {
	cwd: string;
	target: string | null;
	baselines: { ref: string; label: string }[];
	gitbutlerError: string | null;
	branches: {
		ref: string;
		label: string;
		/** Branch tip committer time, in milliseconds since the Unix epoch. */
		modifiedAt: number;
		base: string | null;
		kind: "git" | "gitbutler";
	}[];
}

/** A diff snapshot plus the files and summary read from it. */
export interface GitDiffView {
	target: string;
	snapshot: GitSnapshot;
	diffs: GitFileDiff[];
	summary: GitDiffSummary;
}

/** The two revisions a file diff is read between; a null `before` means the file is new. */
export interface GitSnapshot {
	kind: "revision";
	repository: string;
	before: string | null;
	after: string;
}

/** Both sides of a file's text, or why they could not be read. */
export type GitFileContents =
	| { kind: "text"; before: string | null; after: string | null }
	| { kind: "unavailable"; message: string };

/** One review comment anchored to a line range in a snapshot. */
export interface GitReviewComment {
	id: string;
	snapshot: GitSnapshot;
	path: string;
	side: "before" | "after";
	line: number;
	// edge case: annotation placement differs from the direction-preserving selected range.
	range: Required<SelectedLineRange>;
	text: string;
}
