/**
 * Purpose: Assemble Sidecar timeline rows into natural session order.
 * Contract:
 * - Inputs: persisted timeline entries, problems, visible commits, and session handoff order.
 * - Outputs: every row with a stable key, oldest first, including the current goal in place.
 * - Errors: none; the function is pure and leaves legacy unlocated rows ahead of located ones.
 */
import type {
	SidecarCard,
	SidecarCommit,
} from "@lukstei/dsh-util/sidecar/types.ts";

export type TimelineEntry = SidecarCard["timeline"][number];
export type ProblemRow = SidecarCard["problems"][number] & {
	readonly kind: "problem";
};
export type CommitRow = SidecarCommit & { readonly kind: "commit" };
export type TimelineRow = TimelineEntry | ProblemRow | CommitRow;

export interface OrderedRow {
	/** Stable across collapse and expansion, independent of display position. */
	readonly key: string;
	readonly entry: TimelineRow;
}

export interface OrderedTimeline {
	/** Every row in natural order, including the current goal at its source position. */
	readonly rows: readonly OrderedRow[];
	readonly currentGoal: OrderedRow | undefined;
}

interface PositionedRow {
	readonly key: string;
	readonly entry: TimelineRow;
	readonly phase: number;
	readonly sequence: number;
}

interface LocatedRow extends PositionedRow {
	readonly session: string | undefined;
	readonly turn: number;
}

/**
 * Order rows by source session, then turn, then call phase: the instruction's
 * goal and refinement, presented commits, and finally the outcome's problem.
 * Unlocated legacy rows sort first and keep their recorded order within a phase.
 * @param card - the saved card whose timeline and problems supply rows.
 * @param commits - the visible presented commits.
 * @returns the full flow and the newest saved goal's row, when one exists.
 */
export function orderTimeline(
	card: SidecarCard,
	commits: readonly SidecarCommit[],
): OrderedTimeline {
	const currentGoalIndex = card.timeline.findLastIndex(
		({ kind }) => kind === "goal",
	);
	let currentGoalKey: string | undefined;
	const occurrences = new Map<string, number>();
	const rows: PositionedRow[] = [
		...card.timeline.map((entry, index) => {
			const base = `timeline:${entry.session ?? ""}:${entry.turn}:${entry.kind}`;
			const occurrence = occurrences.get(base) ?? 0;
			occurrences.set(base, occurrence + 1);
			const key = `${base}:${occurrence}`;
			if (index === currentGoalIndex) currentGoalKey = key;
			return { key, entry, phase: 0 };
		}),
		...commits.map((commit) => ({
			key: `commit:${commit.session ?? ""}:${commit.id}`,
			entry: { ...commit, kind: "commit" as const },
			phase: 1,
		})),
		...card.problems.map((problem) => ({
			key: `problem:${problem.id}`,
			entry: { ...problem, kind: "problem" as const },
			phase: 2,
		})),
	].map((row, sequence) => ({ ...row, sequence }));

	const unlocated: PositionedRow[] = [];
	const located: LocatedRow[] = [];
	for (const row of rows) {
		const { entry } = row;
		const { turn } = entry;
		if (
			turn === undefined ||
			turn < 1 ||
			(entry.kind === "problem" && entry.unlocated === true)
		) {
			unlocated.push(row);
			continue;
		}
		located.push({ ...row, session: entry.session, turn });
	}
	const byPhaseAndOrder = (a: PositionedRow, b: PositionedRow): number =>
		a.phase - b.phase || a.sequence - b.sequence;
	unlocated.sort(byPhaseAndOrder);

	const sessions = new Map<string | undefined, LocatedRow[]>();
	for (const row of located) {
		const sessionRows = sessions.get(row.session);
		if (sessionRows === undefined) sessions.set(row.session, [row]);
		else sessionRows.push(row);
	}
	// edge case: a session absent from handoff order (older cards) follows the listed ones.
	const orderedSessions = new Set<string | undefined>([
		...(card.sessionOrder ?? []),
		...sessions.keys(),
	]);
	orderedSessions.delete(undefined);
	const ordered = [...orderedSessions, undefined].flatMap((session) =>
		(sessions.get(session) ?? []).sort(
			(a, b) => a.turn - b.turn || a.phase - b.phase || a.sequence - b.sequence,
		),
	);

	const all = [...unlocated, ...ordered];
	const currentGoal = all.find(({ key }) => key === currentGoalKey);
	return {
		rows: all.map(({ key, entry }) => ({ key, entry })),
		currentGoal:
			currentGoal === undefined
				? undefined
				: { key: currentGoal.key, entry: currentGoal.entry },
	};
}
