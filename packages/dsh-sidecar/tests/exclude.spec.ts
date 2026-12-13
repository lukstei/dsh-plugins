import type {
	SidecarCard,
	SidecarState,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { describe, expect, it } from "vitest";
import {
	assertExcludeValid,
	type ExcludeConfig,
	isHistoryExcluded,
	isRouteExcluded,
	isSessionExcluded,
	isWorkspaceExcluded,
	sidecarView,
} from "../src/exclude.ts";

const NO_EXCLUDE: ExcludeConfig = { providers: [], models: [], workspaces: [] };

const card: SidecarCard = {
	timeline: [{ kind: "goal", turn: 3, text: "Ship it" }],
	language: null,
	problems: [],
	current: null,
	error: null,
	updatedAt: 1,
};

describe("routes", () => {
	it("excludes an excluded provider", () => {
		expect(
			isRouteExcluded(["acp-claude-acp/opus"], {
				...NO_EXCLUDE,
				providers: ["acp-claude-acp"],
			}),
		).toBe(true);
	});

	it("excludes an excluded provider/model route", () => {
		expect(isRouteExcluded(["p/m"], { ...NO_EXCLUDE, models: ["p/m"] })).toBe(
			true,
		);
		expect(
			isRouteExcluded(["p/m"], { ...NO_EXCLUDE, models: ["p/other"] }),
		).toBe(false);
	});

	it("stays excluded after the session moved to another route", () => {
		expect(
			isRouteExcluded(["p/excluded", "q/fine"], {
				...NO_EXCLUDE,
				models: ["p/excluded"],
			}),
		).toBe(true);
	});
});

describe("workspaces", () => {
	const exclude: ExcludeConfig = {
		...NO_EXCLUDE,
		workspaces: ["/a/b"],
	};

	it("matches the directory itself and its subfolders", () => {
		expect(isWorkspaceExcluded("/a/b", exclude)).toBe(true);
		expect(isWorkspaceExcluded("/a/b/c/d", exclude)).toBe(true);
	});

	it("does not match a sibling with the same prefix", () => {
		expect(isWorkspaceExcluded("/a/bc", exclude)).toBe(false);
		expect(isWorkspaceExcluded("/a/b-c/d", exclude)).toBe(false);
	});

	it("matches a configured path with a trailing slash", () => {
		const slashed = { ...NO_EXCLUDE, workspaces: ["/a/b/"] };
		expect(isWorkspaceExcluded("/a/b", slashed)).toBe(true);
		expect(isWorkspaceExcluded("/a/b/c", slashed)).toBe(true);
	});

	it("ignores a session without a directory", () => {
		expect(isWorkspaceExcluded(null, exclude)).toBe(false);
	});

	it("expands a leading tilde with the injected home", () => {
		const home = "/home/user";
		expect(
			isWorkspaceExcluded(home, { ...NO_EXCLUDE, workspaces: ["~"] }, home),
		).toBe(true);
		expect(
			isWorkspaceExcluded(
				"/home/user/dev/client-x/src",
				{
					...NO_EXCLUDE,
					workspaces: ["~/dev/client-x"],
				},
				home,
			),
		).toBe(true);
		expect(
			isWorkspaceExcluded(
				"/home/user/dev/other",
				{
					...NO_EXCLUDE,
					workspaces: ["~/dev/client-x"],
				},
				home,
			),
		).toBe(false);
	});
});

describe("session exclusion", () => {
	it("excludes on the header cwd", () => {
		expect(
			isSessionExcluded({ routes: [], cwd: "/a/b/c" }, "/elsewhere", {
				...NO_EXCLUDE,
				workspaces: ["/a/b"],
			}),
		).toBe(true);
	});

	it("excludes on the current cwd even when the header differs", () => {
		expect(
			isSessionExcluded({ routes: [], cwd: "/elsewhere" }, "/a/b", {
				...NO_EXCLUDE,
				workspaces: ["/a/b"],
			}),
		).toBe(true);
	});

	it("excludes on a sticky route", () => {
		expect(
			isSessionExcluded({ routes: ["p/x", "q/y"], cwd: null }, "/work", {
				...NO_EXCLUDE,
				models: ["p/x"],
			}),
		).toBe(true);
	});
});

describe("wire view", () => {
	it("keeps the latest admitted message available until the matching Request succeeds", () => {
		const state: SidecarState = {
			routes: ["p/m"],
			cwd: "/work",
			card: {
				...card,
				current: {
					turn: 4,
					instruction: { text: "Old request" },
					instructionRevision: 10,
					outcome: { text: "Current outcome" },
					outcomeRevision: 12,
					nextSteps: [
						{
							kind: "required",
							text: "Pick branch",
							quote: "Which branch should I use?",
						},
					],
				},
				failures: { turn: 4, revision: 12, instruction: "Failed" },
			},
			exchanges: [
				{
					turn: 4,
					revision: 12,
					user: ["Old message", "New\nrequirement"],
					agent: null,
				},
			],
			commits: [],
			handoff: false,
			pendingRequest: { turn: 4, revision: 12 },
		};
		const pending = sidecarView(state, NO_EXCLUDE);
		expect(pending).toMatchObject({
			awaitingRequest: true,
			current: {
				turn: 4,
				instruction: null,
				outcome: { text: "Current outcome" },
				nextSteps: [
					{
						kind: "required",
						text: "Pick branch",
						quote: "Which branch should I use?",
					},
				],
			},
			failures: { instruction: "Failed" },
		});
		expect(
			sidecarView(
				{
					...state,
					exchanges: [{ ...state.exchanges[0], agent: "Streaming" }],
				},
				NO_EXCLUDE,
			),
		).toBe(pending);

		const newer = {
			...state,
			exchanges: [{ turn: 4, revision: 13, user: ["Latest"], agent: null }],
		};
		const waiting = sidecarView(newer, NO_EXCLUDE);
		expect(waiting?.awaitingRequest).toBeUndefined();
		expect(waiting?.current?.instruction).toBeNull();
		expect(waiting?.current?.outcome).toBeNull();
		expect(waiting?.current?.nextSteps).toBeUndefined();
		expect(waiting?.failures).toBeUndefined();

		const summarized = {
			...state,
			card: {
				...card,
				current: {
					turn: 4,
					instructionRevision: 12,
					instruction: { text: "New summary" },
					outcome: null,
				},
			},
		};
		expect(sidecarView(summarized, NO_EXCLUDE)).toEqual({
			...summarized.card,
			commits: [],
			liveTurn: 4,
		});

		const noCard = { ...state, card: null };
		expect(sidecarView(noCard, NO_EXCLUDE, undefined, false)).toBeNull();
		expect(
			sidecarView({ ...noCard, sourceExcluded: true }, NO_EXCLUDE),
		).toBeNull();
		expect(
			sidecarView(
				{ ...noCard, currentCwd: "/other/project" },
				{ ...NO_EXCLUDE, workspaces: ["/other"] },
			),
		).toBeNull();
		expect(
			sidecarView(
				{ ...noCard, routes: ["excluded/old", "p/m"] },
				{ ...NO_EXCLUDE, providers: ["excluded"] },
			),
		).toBeNull();
	});

	it("keeps the working state while a finished turn's outcome is being written", () => {
		const written: SidecarCard = {
			...card,
			current: {
				turn: 4,
				instruction: { text: "Add the panel" },
				instructionRevision: 12,
				outcome: null,
			},
		};
		const landed: SidecarCard = {
			...written,
			current: {
				turn: 4,
				instruction: { text: "Add the panel" },
				instructionRevision: 12,
				outcome: { text: "Done" },
				outcomeRevision: 12,
			},
		};
		const state: SidecarState = {
			routes: ["p/m"],
			cwd: "/work",
			card: written,
			exchanges: [
				{ turn: 4, revision: 12, user: ["Add the panel"], agent: null },
			],
			commits: [],
			handoff: false,
			pendingOutcome: { turn: 4, revision: 12 },
		};

		const pending = sidecarView(state, NO_EXCLUDE);
		expect(pending?.awaitingOutcome).toBe(true);
		// The landed request stays; only the outcome of the same revision is still missing.
		expect(pending?.current).toEqual(written.current);
		expect(pending?.awaitingRequest).toBeUndefined();

		const done = sidecarView({ ...state, card: landed }, NO_EXCLUDE);
		expect(done?.awaitingOutcome).toBeUndefined();
		expect(done?.current?.outcome).toEqual({ text: "Done" });

		// A marker left by an older turn never marks the newest one.
		expect(
			sidecarView(
				{ ...state, pendingOutcome: { turn: 3, revision: 9 } },
				NO_EXCLUDE,
			)?.awaitingOutcome,
		).toBeUndefined();
	});

	it("composes the commits onto the card for ordinary sessions", () => {
		expect(
			sidecarView(
				{
					routes: ["p/m"],
					cwd: "/work",
					card,
					exchanges: [],
					commits: [],
					handoff: false,
				},
				NO_EXCLUDE,
			),
		).toEqual({ ...card, commits: [], liveTurn: null });
	});

	it("reuses the view while the card and commits are unchanged", () => {
		const state: SidecarState = {
			routes: ["p/m"],
			cwd: "/work",
			card,
			exchanges: [],
			commits: [],
			handoff: false,
		};
		const laterTurn: SidecarState = {
			...state,
			exchanges: [{ turn: 4, user: [], agent: "Streaming" }],
		};
		const view = sidecarView(state, NO_EXCLUDE);
		expect(view).toEqual({ ...card, commits: [], liveTurn: null });
		expect(sidecarView(laterTurn, NO_EXCLUDE)).toBe(view);
	});

	it("publishes the newest human turn as the live group", () => {
		const state: SidecarState = {
			routes: ["p/m"],
			cwd: "/work",
			card,
			exchanges: [],
			commits: [],
			handoff: false,
		};
		expect(sidecarView(state, NO_EXCLUDE)?.liveTurn).toBeNull();

		const asked = {
			...state,
			exchanges: [
				{ turn: 4, user: ["next"], agent: null },
				// A turn that started without a human message does not become the live group.
				{ turn: 5, user: [], agent: "Working" },
			],
		};
		expect(sidecarView(asked, NO_EXCLUDE)?.liveTurn).toBe(4);

		// No summarizer configured: the session still names its live group.
		expect(sidecarView(asked, NO_EXCLUDE, undefined, false)?.liveTurn).toBe(4);
	});

	it("carries the presented commits and republishes when one arrives", () => {
		const commit = {
			id: "r1",
			turn: 3,
			sha: "a".repeat(40),
			subject: "Ship it",
			scope: {
				kind: "commit" as const,
				repository: "/work",
				commit: {
					sha: "a".repeat(40),
					subject: "Ship it",
					author: "A",
					date: "2026-01-01",
				},
			},
		};
		const state: SidecarState = {
			routes: ["p/m"],
			cwd: "/work",
			card,
			exchanges: [],
			commits: [commit],
			handoff: false,
		};
		const view = sidecarView(state, NO_EXCLUDE);
		expect(view?.commits).toEqual([commit]);

		const next = {
			...state,
			commits: [
				commit,
				{ ...commit, id: "r2", sha: "b".repeat(40), subject: "Next" },
			],
		};
		expect(sidecarView(next, NO_EXCLUDE)).not.toBe(view);
		expect(sidecarView(next, NO_EXCLUDE)?.commits).toHaveLength(2);
	});

	it("returns an empty card that only carries a failure", () => {
		const failed: SidecarCard = {
			timeline: [],
			language: null,
			problems: [],
			current: null,
			error: "the model was unavailable",
			updatedAt: 90,
		};
		const state: SidecarState = {
			routes: [],
			cwd: null,
			card: failed,
			exchanges: [],
			commits: [],
			handoff: false,
		};

		expect(sidecarView(state, NO_EXCLUDE)).toEqual({
			...failed,
			commits: [],
			liveTurn: null,
		});
	});

	it("returns null for an excluded route", () => {
		expect(
			sidecarView(
				{
					routes: ["p/m"],
					cwd: "/work",
					card,
					exchanges: [],
					commits: [],
					handoff: false,
				},
				{ ...NO_EXCLUDE, providers: ["p"] },
			),
		).toBeNull();
	});

	it("returns null for an excluded header cwd", () => {
		expect(
			sidecarView(
				{
					routes: [],
					cwd: "/a/b",
					card,
					exchanges: [],
					commits: [],
					handoff: false,
				},
				{ ...NO_EXCLUDE, workspaces: ["/a/b"] },
			),
		).toBeNull();
	});

	it("ignores history-only state helpers consistently", () => {
		expect(
			isHistoryExcluded({ routes: ["p/m"], cwd: "/work" }, NO_EXCLUDE),
		).toBe(false);
	});
});

describe("assertExcludeValid", () => {
	it("accepts absolute and home-relative workspaces and provider/model routes", () => {
		expect(() =>
			assertExcludeValid(
				{
					providers: ["p"],
					models: ["p/m"],
					workspaces: ["/work/x", "~/dev/y"],
				},
				"/home/u",
			),
		).not.toThrow();
	});

	it("rejects a relative workspace, which would resolve against the host cwd", () => {
		expect(() =>
			assertExcludeValid(
				{ ...NO_EXCLUDE, workspaces: ["dev/client-x"] },
				"/home/u",
			),
		).toThrow('"dev/client-x"');
	});

	it("rejects a model without a provider and empty entries", () => {
		expect(() =>
			assertExcludeValid({ ...NO_EXCLUDE, models: ["flash"] }, "/home/u"),
		).toThrow('"flash"');
		expect(() =>
			assertExcludeValid({ ...NO_EXCLUDE, providers: [" "] }, "/home/u"),
		).toThrow("empty entry");
	});
});
