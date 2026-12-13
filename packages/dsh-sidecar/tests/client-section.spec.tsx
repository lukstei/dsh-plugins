// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	IconBranchOutlineRegular: () => <span data-icon="commit" />,
	IconCheckOutlineRegular: () => <span data-icon="check" />,
	IconChevronDownOutlineRegular: () => <span data-icon="chevron-down" />,
	IconChevronRightOutlineRegular: () => <span data-icon="chevron-right" />,
	IconGoalOutlineRegular: () => <span data-icon="goal" />,
	IconQueueOutlineRegular: () => <span data-icon="queue" />,
	IconSettingsOutlineRegular: () => <span data-icon="settings" />,
	IconUserOutlineRegular: () => <span data-icon="user" />,
	IconWarningTriangleOutlineRegular: () => <span data-icon="warning" />,
	Menu: ({
		open,
		anchor,
		items,
		onSelect,
	}: {
		open: boolean;
		anchor: ReactNode;
		items?: readonly { readonly id: string; readonly label: ReactNode }[];
		onSelect?: (id: string) => void;
	}) => (
		<>
			{anchor}
			{open
				? (items ?? []).map((item) => (
						<button
							key={item.id}
							type="button"
							role="menuitem"
							onClick={() => onSelect?.(item.id)}
						>
							{item.label}
						</button>
					))
				: null}
		</>
	),
}));

import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionStatus } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { SessionProjectionViewValues } from "@deepseek-ai/dsh-session-projection/types";
import type {} from "@lukstei/dsh-client-kanban/client-contract";
import type {} from "@lukstei/dsh-util/sidecar/types.ts";
import { setRowVisible } from "../src/client/row-visibility.ts";
import {
	SidecarSection,
	type SidecarSectionProps,
} from "../src/client/SidecarSection.tsx";

type CardView = NonNullable<SessionProjectionViewValues["sidecar"]>;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	localStorage.clear();
	setRowVisible("commits", true);
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

/** A complete card; `overrides` replace single fields. */
function card(overrides: Partial<CardView> = {}): CardView {
	const { liveTurn, ...rest } = overrides;
	const view: CardView = {
		timeline: [
			{ kind: "goal", turn: 1, text: "First goal" },
			{ kind: "ask", turn: 2, text: "Earlier question" },
			{ kind: "goal", turn: 3, text: "Build the sidecar plugin" },
			{ kind: "ask", turn: 4, text: "How will it show progress?" },
		],
		language: "en",
		problems: [
			{
				id: "problem-1",
				text: "Hidden row leaves a gap",
				turn: 3,
				goalTurn: 3,
			},
			{
				id: "problem-2",
				text: "Old problem",
				turn: 1,
				goalTurn: 1,
				resolvedTurn: 2,
			},
		],
		commits: [],
		current: {
			turn: 4,
			instruction: {
				text: "Render the card",
			},
			outcome: {
				text: "Rendered both panels",
			},
		},
		error: null,
		updatedAt: Date.now() - 120_000,
		liveTurn: 4,
		...rest,
	};
	// The host publishes the session's newest human turn; a card-less one keeps the block's.
	return { ...view, liveTurn: liveTurn ?? view.current?.turn ?? null };
}

/** The scope the review window opens for a commit row. */
const scopeOf = (sha: string, subject: string) =>
	({
		kind: "commit",
		repository: "/work",
		commit: { sha, subject, author: "A", date: "2026-01-01" },
	}) as const;

/** The shown session as the list publishes it; `overrides` replace single fields. */
function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id: "session-1" as SessionId,
		displayTitle: "Session",
		running: false,
		blank: false,
		updatedAt: 1000,
		retainedBy: {},
		projectionValues: {
			kanban: {
				sessionId: "session-1" as SessionId,
				createdAt: 1000,
				links: [],
			},
		},
		...overrides,
	};
}

/** The shown session's UI status; `pendingInteraction` is the only field activity reads. */
function status(
	pendingInteraction?: SessionStatus["pendingInteraction"],
): SessionStatus {
	return {
		running: false,
		pendingInteraction,
		completionUnread: false,
		completionFailed: false,
	};
}

function render(
	value: CardView | null,
	{
		revealTurn = async () => "shown",
		canOpenForeign = true,
		optionsInTitleRow = false,
		openReview,
		inputActions,
		presentation,
		dismissOverlay,
		shownSession = session(),
		statuses = new Map<SessionId, SessionStatus>(),
	}: {
		revealTurn?: SidecarSectionProps["revealTurn"];
		canOpenForeign?: boolean;
		optionsInTitleRow?: boolean;
		openReview?: SidecarSectionProps["openReview"];
		inputActions?: SidecarSectionProps["inputActions"];
		presentation?: SidecarSectionProps["presentation"];
		dismissOverlay?: SidecarSectionProps["dismissOverlay"];
		shownSession?: SessionSummary;
		statuses?: ReadonlyMap<SessionId, SessionStatus>;
	} = {},
): void {
	// type-safe: the slot renderer supplies the rest of the derived share in production.
	const props = {
		sessionId: "session-1",
		inputActions,
		presentation,
		dismissOverlay,
		revealTurn,
		canOpenForeign,
		optionsInTitleRow,
		openReview,
		useProjection: (key: string) => (key === "sidecar" ? value : undefined),
		useSessions: (
			select: (state: {
				ids: readonly SessionId[];
				byId: Record<SessionId, SessionSummary>;
			}) => unknown,
		) =>
			select({
				ids: [shownSession.id],
				byId: { [shownSession.id]: shownSession },
			}),
		useSessionStatus: (select: (state: typeof statuses) => unknown) =>
			select(statuses),
	} as unknown as SidecarSectionProps;
	act(() => {
		root.render(<SidecarSection {...props} />);
	});
}

const rows = (): readonly HTMLElement[] => [
	...container.querySelectorAll<HTMLElement>("[data-session-panel-row]"),
];

const jumpButtons = (): readonly HTMLButtonElement[] => [
	...container.querySelectorAll<HTMLButtonElement>(
		'button[data-row-part="body"][data-jump]',
	),
];

const disclosures = (): readonly HTMLButtonElement[] => [
	...container.querySelectorAll<HTMLButtonElement>(
		'button[data-row-part="body"][aria-expanded]',
	),
];

const rowOf = (text: string): HTMLElement => {
	// The tag pill is row text too, so match the content part, not the whole row.
	const found = rows().find(
		(row) =>
			(row.querySelector("[data-row-part='content']") ?? row).textContent ===
			text,
	);
	if (found === undefined) throw new Error(`missing the row "${text}"`);
	return found;
};

/** The clamp control beside a jumpable row's text. */
const expanderOf = (text: string): HTMLButtonElement => {
	const control = rowOf(text).querySelector<HTMLButtonElement>(
		"button.dsh-sidecar-expand",
	);
	if (control === null) throw new Error(`missing the expand control "${text}"`);
	return control;
};

const earlierToggle = (): HTMLButtonElement => {
	const button = disclosures().find((item) =>
		/^(Show|Hide) earlier/.test(item.textContent ?? ""),
	);
	if (button === undefined)
		throw new Error("missing the earlier-turns control");
	return button;
};

/** The card's one control, at the top of the card. */
const optionsButton = (): HTMLButtonElement => {
	const button = container.querySelector<HTMLButtonElement>(
		".dsh-sidecar-options-button",
	);
	if (button === null) throw new Error("missing the options button");
	return button;
};

/** One row of the options menu, by its visible text. */
const menuRow = (text: string): HTMLButtonElement => {
	const row = [
		...container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
	].find((item) => item.textContent === text);
	if (row === undefined) throw new Error(`missing the menu row "${text}"`);
	return row;
};

describe("SidecarSection", () => {
	it("renders nothing without a card", () => {
		render(null);
		expect(container.textContent).toBe("");
	});

	it("shows questions and directions as goal refinements with the queue icon", () => {
		const examples = [
			"Should resumed turns count?",
			"Count resumed turns when inputs change.",
		];
		render(
			card({
				timeline: [
					{ kind: "goal", turn: 1, text: "Define live turns" },
					...examples.map((text, index) => ({
						kind: "ask" as const,
						turn: index + 2,
						text,
					})),
				],
			}),
		);

		for (const text of examples) {
			const row = rowOf(text);
			expect(row.querySelector('[data-icon="queue"]')).not.toBeNull();
			expect(
				row.querySelector('[role="img"][aria-label="Goal refinement"]'),
			).not.toBeNull();
		}
	});

	it("keeps problems and questions at their source turns, followed by the current outcome", () => {
		render(card());

		expect(rows().map((row) => row.textContent)).toEqual([
			"Past goals (1)",
			"Build the sidecar plugin",
			"1 resolved problem",
			"Earlier question",
			"Hidden row leaves a gap",
			"How will it show progress?",
			"Render the card",
			"Rendered both panels",
		]);
		expect(container.querySelector('[data-icon="user"]')).not.toBeNull();
		const outcome = rowOf("Rendered both panels");
		expect(outcome.querySelector(".dsh-activity-dot")?.className).toBe(
			"dsh-activity-dot is-review",
		);
		expect(
			outcome.querySelector('[role="img"]')?.getAttribute("aria-label"),
		).toBe("Outcome, In Review");
		const issue = rowOf("Hidden row leaves a gap");
		expect(issue.querySelector('[data-icon="warning"]')).not.toBeNull();
		expect(
			issue.querySelector('[role="img"][aria-label="Open problem"]'),
		).not.toBeNull();
		act(() => rowOf("1 resolved problem").querySelector("button")?.click());
		expect(
			rowOf("Old problem").querySelector('[data-icon="check"]'),
		).not.toBeNull();
	});

	it("shows loading dots for a pending request and only the green dot while running", () => {
		render(
			card({
				current: { turn: 5, instruction: null, outcome: null },
				awaitingRequest: true,
				awaitingOutcome: true,
			}),
			{ shownSession: session({ running: true }) },
		);

		expect(
			container.querySelectorAll(".dsh-sidecar-loading-dots"),
		).toHaveLength(1);
		expect(container.textContent).toContain("Request, loading");
		expect(container.textContent).not.toContain("Working…");
		const outcome = rows().at(-1);
		expect(outcome?.textContent).toBe("");
		expect(outcome?.querySelector('[data-row-part="content"]')).toBeNull();
		expect(outcome?.querySelector(".dsh-activity-dot")?.className).toBe(
			"dsh-activity-dot is-active",
		);
		expect(
			outcome?.querySelector('[role="img"]')?.getAttribute("aria-label"),
		).toBe("Outcome, In Progress");
		expect(outcome?.querySelector('[role="img"]')?.getAttribute("title")).toBe(
			"Outcome, In Progress",
		);
	});

	it("leaves the Request row out once its summary failed, without the reason", () => {
		render(
			card({
				current: { turn: 5, instruction: null, outcome: null },
				awaitingRequest: true,
				failures: { turn: 5, revision: 1, instruction: "timed out" },
			}),
			{ shownSession: session({ running: true }) },
		);

		expect(container.querySelector(".dsh-sidecar-loading-dots")).toBeNull();
		expect(container.textContent).not.toContain("No request summary");
		expect(container.textContent).toContain("Request summary unavailable.");
		expect(container.textContent).not.toContain("timed out");
	});

	it("names the missing request and outcome in the card", () => {
		render(
			card({
				current: { turn: 5, instruction: null, outcome: null },
			}),
		);

		expect(container.querySelector(".dsh-sidecar-loading-dots")).toBeNull();
		expect(
			rowOf("No request summary").querySelector(".dsh-sidecar-system"),
		).not.toBeNull();
		expect(rowOf("No outcome")).not.toBeNull();
		expect(container.textContent).not.toContain("No outcome yet");
	});

	it("shows loading dots on the outcome row while a finished turn's summary is written", () => {
		const current = {
			turn: 4,
			instruction: { text: "Render the card" },
			instructionRevision: 1,
			outcome: null,
		};
		render(card({ current, awaitingOutcome: true }));

		expect(container.textContent).not.toContain("No outcome");
		expect(container.textContent).not.toContain("Working…");
		const outcome = rows().at(-1);
		expect(outcome?.querySelector(".dsh-sidecar-loading-dots")).not.toBeNull();
		expect(outcome?.textContent).toBe("Outcome, In Review, loading");
		expect(outcome?.querySelector(".dsh-activity-dot")?.className).toBe(
			"dsh-activity-dot is-review",
		);
		expect(
			outcome?.querySelector('[data-row-part="icon"]')?.getAttribute("title"),
		).toBe("Outcome, In Review");

		// The failure notice ends the wait; the row then names the missing summary.
		render(
			card({
				current,
				awaitingOutcome: true,
				failures: { turn: 4, revision: 1, "turn-end": "timed out" },
			}),
		);
		expect(container.querySelector(".dsh-sidecar-loading-dots")).toBeNull();
		expect(
			rowOf("No outcome").querySelector(".dsh-sidecar-system"),
		).not.toBeNull();
		expect(container.textContent).toContain("Outcome summary unavailable.");
	});

	it("shows the alert on the outcome row when the session needs the user", () => {
		const interaction = {
			key: "approval:1",
			kind: "approval",
			sessionId: "session-1",
		} as unknown as NonNullable<SessionStatus["pendingInteraction"]>;
		render(
			card({
				current: { turn: 5, instruction: null, outcome: null },
			}),
			{
				shownSession: session({ running: true }),
				statuses: new Map([["session-1" as SessionId, status(interaction)]]),
			},
		);

		expect(container.querySelector(".dsh-activity-dot")?.className).toBe(
			"dsh-activity-dot is-alert",
		);
		expect(rowOf("Permission")).not.toBeNull();
	});

	it("folds past goals above the active goal and preserves their source turns", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		render(
			card({
				timeline: [
					{ kind: "goal", turn: 4, text: "Earlier objective", session: "s0" },
					{ kind: "goal", turn: 4, text: "Current objective" },
				],
				problems: [],
			}),
			{ revealTurn },
		);

		const [pastGoals] = disclosures();
		expect(pastGoals.textContent).toBe("Past goals (1)");
		expect(pastGoals.getAttribute("aria-expanded")).toBe("false");
		expect(
			rows()
				.slice(0, 2)
				.map((row) => row.textContent),
		).toEqual(["Past goals (1)", "Current objective"]);
		expect(container.textContent).not.toContain("Earlier objective");
		await act(async () =>
			rowOf("Current objective").querySelector("button")?.click(),
		);
		expect(revealTurn).toHaveBeenLastCalledWith({
			session: "session-1",
			turn: 4,
		});

		act(() => pastGoals.click());
		expect(pastGoals.getAttribute("aria-expanded")).toBe("true");
		expect(rows()[1]?.textContent).toBe("Earlier objective");
		await act(async () =>
			rowOf("Earlier objective").querySelector("button")?.click(),
		);
		expect(revealTurn).toHaveBeenLastCalledWith({ session: "s0", turn: 4 });
		act(() => pastGoals.click());
		expect(container.textContent).not.toContain("Earlier objective");
	});

	it("keeps a single goal visible beyond the recent turn window", () => {
		render(
			card({
				timeline: [
					{ kind: "goal", turn: 1, text: "Session objective" },
					...Array.from({ length: 6 }, (_, index) => ({
						kind: "ask" as const,
						turn: index + 2,
						text: `Question at ${index + 2}`,
					})),
				],
				problems: [],
				current: null,
			}),
		);

		expect(rows()[0]?.textContent).toBe("Session objective");
		expect(disclosures().map((button) => button.textContent)).toEqual([
			"Show earlier",
		]);
		expect(container.textContent).not.toContain("Question at 2");
	});

	it("shows a presented commit at its turn, including the live turn's", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		const commits = [
			{
				id: "r1",
				turn: 3,
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
			{
				id: "r2",
				turn: 4,
				sha: "b".repeat(40),
				subject: "Follow-up",
				scope: scopeOf("b".repeat(40), "Follow-up"),
			},
		];
		render(card({ commits }), { revealTurn });

		expect(rows().map((row) => row.textContent)).toEqual([
			"Past goals (1)",
			"Build the sidecar plugin",
			"1 resolved problem",
			"Earlier question",
			"Hidden row leaves a gap",
			"Ship it",
			"How will it show progress?",
			"Follow-up",
			"Render the card",
			"Rendered both panels",
		]);
		expect(
			rowOf("Ship it").querySelector('[data-icon="commit"]'),
		).not.toBeNull();
		expect(
			rowOf("Ship it")
				.querySelector('[role="img"]')
				?.getAttribute("aria-label"),
		).toBe("Commit");

		// Without a review window a commit row scrolls to its turn.
		const button = jumpButtons().find(
			(candidate) => candidate.textContent === "Ship it",
		);
		expect(button?.getAttribute("title")).toBe("Go to turn 3");
		await act(async () => button?.click());
		expect(revealTurn).toHaveBeenCalledWith({ session: "session-1", turn: 3 });

		// Live-turn commits and refinements both jump to their turn.
		expect(
			jumpButtons()
				.find((candidate) => candidate.textContent === "Follow-up")
				?.getAttribute("title"),
		).toBe("Go to turn 4");
		const liveQuestion = jumpButtons().find(
			(candidate) => candidate.textContent === "How will it show progress?",
		);
		expect(liveQuestion?.getAttribute("title")).toBe("Go to turn 4");
		await act(async () => liveQuestion?.click());
		expect(revealTurn).toHaveBeenLastCalledWith({
			session: "session-1",
			turn: 4,
		});
	});

	it("makes a live-turn refinement and open problem clickable immediately while running", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		render(
			card({
				timeline: [
					{ kind: "goal", turn: 1, text: "Build the sidecar plugin" },
					{ kind: "ask", turn: 5, text: "Should it scroll to user input?" },
				],
				problems: [{ id: "p5", turn: 5, text: "Live open problem" }],
				current: {
					turn: 5,
					instruction: { text: "Fix timeline clicks" },
					outcome: null,
				},
				liveTurn: 5,
			}),
			{ revealTurn, shownSession: session({ running: true }) },
		);

		const questionButton = rowOf(
			"Should it scroll to user input?",
		).querySelector<HTMLButtonElement>("button[data-jump]");
		expect(questionButton).not.toBeNull();
		await act(async () => questionButton?.click());
		expect(revealTurn).toHaveBeenCalledWith({ session: "session-1", turn: 5 });

		const problemButton =
			rowOf("Live open problem").querySelector<HTMLButtonElement>(
				"button[data-jump]",
			);
		expect(problemButton).not.toBeNull();
		await act(async () => problemButton?.click());
		expect(revealTurn).toHaveBeenLastCalledWith({
			session: "session-1",
			turn: 5,
		});
	});

	it("keeps the live group on the session while the turn block lags", () => {
		render(
			card({
				timeline: Array.from({ length: 7 }, (_, index) => ({
					kind: "ask" as const,
					turn: index + 1,
					text: `Question at ${index + 1}`,
				})),
				problems: [],
				current: {
					turn: 6,
					instruction: { text: "Older request" },
					outcome: null,
				},
				liveTurn: 7,
			}),
		);

		// The block still describes turn 6, but turn 7 is the live group, so the five-turn
		// window starts one turn later and turn 7 sits above the Turn block.
		expect(earlierToggle().textContent).toBe("Show earlier");
		expect(container.textContent).not.toContain("Question at 1");
		expect(container.textContent).toContain("Question at 2");
		expect(
			rows()
				.slice(-3)
				.map((row) => row.textContent),
		).toEqual(["Question at 7", "Older request", "No outcome"]);
	});

	it("has no live group until the session has a human message", () => {
		render(
			card({
				commits: [
					{
						id: "r1",
						turn: 4,
						sha: "a".repeat(40),
						subject: "Ship it",
						scope: scopeOf("a".repeat(40), "Ship it"),
					},
				],
				current: null,
				liveTurn: null,
			}),
		);

		expect(rows().map((row) => row.textContent)).toEqual([
			"Past goals (1)",
			"Build the sidecar plugin",
			"1 resolved problem",
			"Earlier question",
			"Hidden row leaves a gap",
			"How will it show progress?",
			"Ship it",
		]);
	});

	it("shows a past turn's commit while the block is on a newer turn", () => {
		const commits = [
			{
				id: "r2",
				turn: 4,
				sha: "b".repeat(40),
				subject: "Follow-up",
				scope: scopeOf("b".repeat(40), "Follow-up"),
			},
		];
		render(
			card({
				commits,
				current: {
					turn: 5,
					instruction: { text: "Next request" },
					outcome: null,
				},
			}),
		);

		expect(rowOf("Follow-up").querySelector('[data-icon="commit"]')).not.toBe(
			null,
		);
		expect(rowOf("Follow-up").querySelector("[data-jump]")).not.toBeNull();
	});

	it("puts a copied commit in its source session's turn group", () => {
		const commits = [
			{
				id: "r1",
				turn: 3,
				session: "s0",
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
		];
		render(card({ commits }));

		// A copied row keeps its origin's turn and does not join this session's group.
		expect(rows().map((row) => row.textContent)).toEqual([
			"Past goals (1)",
			"Build the sidecar plugin",
			"1 resolved problem",
			"Ship it",
			"Earlier question",
			"Hidden row leaves a gap",
			"How will it show progress?",
			"Render the card",
			"Rendered both panels",
		]);
		expect(rowOf("Ship it").querySelector("[data-jump]")).not.toBeNull();
	});

	it("opens the review window for a commit row when one is available", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		const openReview = vi.fn();
		const commits = [
			{
				id: "r1",
				turn: 3,
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
		];
		render(card({ commits }), { revealTurn, openReview });

		const button = jumpButtons().find(
			(candidate) => candidate.textContent === "Ship it",
		);
		expect(button?.getAttribute("title")).toBe("Open review of aaaaaaa");
		await act(async () => button?.click());
		expect(openReview).toHaveBeenCalledWith(scopeOf("a".repeat(40), "Ship it"));
		expect(revealTurn).not.toHaveBeenCalled();
	});

	it("clamps a commit row to two lines with no expand control", () => {
		const commits = [
			{
				id: "r1",
				turn: 3,
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
		];
		render(card({ commits }));

		const content = rowOf("Ship it").querySelector("[data-row-part=content]");
		expect(content?.getAttribute("data-lines")).toBe("2");
		expect(rowOf("Ship it").querySelector(".dsh-sidecar-expand")).toBeNull();
	});

	it("hides commit rows when the reader turns commits off and brings them back", () => {
		const commits = [
			{
				id: "r1",
				turn: 3,
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
		];
		render(card({ commits }));
		expect(container.textContent).toContain("Ship it");

		act(() => optionsButton().click());
		act(() => menuRow("Commits, shown").click());

		expect(container.textContent).not.toContain("Ship it");
		expect(container.textContent).toContain("Build the sidecar plugin");
		expect(localStorage.getItem("dsh-sidecar:rows:v1")).toBe(
			JSON.stringify({ commits: false }),
		);
		// The menu stays open, so the reader switches the kind back without reopening it.
		act(() => menuRow("Commits, hidden").click());
		expect(container.textContent).toContain("Ship it");
	});

	it("keeps the options button when the hidden commits were the whole card", () => {
		const commits = [
			{
				id: "r1",
				turn: 3,
				sha: "a".repeat(40),
				subject: "Ship it",
				scope: scopeOf("a".repeat(40), "Ship it"),
			},
		];
		render(card({ timeline: [], problems: [], commits, current: null }));

		act(() => optionsButton().click());
		act(() => menuRow("Commits, shown").click());

		expect(container.textContent).not.toContain("Ship it");
		expect(container.querySelector("[data-sidecar-card] section")).toBeNull();
		expect(optionsButton()).not.toBeUndefined();
	});

	it("leaves the options button out when the panel draws it in the title row", () => {
		render(card(), { optionsInTitleRow: true });

		expect(container.querySelector(".dsh-sidecar-options-row")).toBeNull();
		expect(container.querySelector(".dsh-sidecar-options-button")).toBeNull();
		expect(container.textContent).toContain("Build the sidecar plugin");
	});

	it("shows the count of open problems in the collapsed older turns and expands them above recent turns", () => {
		render(
			card({
				timeline: Array.from({ length: 7 }, (_, index) => ({
					kind: "ask" as const,
					turn: index + 1,
					text: `Question at ${index + 1}`,
				})),
				problems: [
					{ id: "p1", text: "Open early", turn: 1 },
					{ id: "p2", text: "Done early", turn: 2, resolvedTurn: 3 },
					{ id: "p3", text: "Open late", turn: 4 },
				],
				current: {
					turn: 8,
					instruction: { text: "Current request" },
					outcome: null,
				},
			}),
		);

		expect(earlierToggle().textContent).toBe("Show earlier (1 open problem)");
		expect(container.textContent).not.toContain("Open early");
		expect(container.textContent).toContain("Open late");
		act(() => earlierToggle().click());
		expect(earlierToggle().getAttribute("aria-expanded")).toBe("true");
		expect(
			rows()
				.slice(1, 6)
				.map((row) => row.textContent),
		).toEqual([
			"Question at 1",
			"Open early",
			"Question at 2",
			"1 resolved problem",
			"Question at 3",
		]);
		// The Turn block keeps the request row, then the outcome row its turn owns.
		expect(
			rows()
				.slice(-2)
				.map((row) => row.textContent),
		).toEqual(["Current request", "No outcome"]);
		act(() => earlierToggle().click());
		expect(container.textContent).not.toContain("Open early");
	});

	it("never shows a needs-you list, a next list or a dismiss control", () => {
		render(card());
		expect(container.textContent).not.toContain("Needs you");
		expect(container.textContent).not.toContain("Next");
		expect(container.querySelector('button[aria-label^="Dismiss"]')).toBeNull();
		expect(container.querySelector('[data-icon="dismiss"]')).toBeNull();
	});

	it("counts the age of a failed update while nothing else changes", () => {
		vi.useFakeTimers();
		render(card({ error: "the model was unavailable" }));
		expect(container.textContent).toContain("Last successful update 2m ago");

		act(() => {
			vi.advanceTimersByTime(3 * 60_000);
		});

		expect(container.textContent).toContain("Last successful update 5m ago");
		vi.useRealTimers();
	});

	it("shows the failure notice without its reason", () => {
		render(card({ error: "the model returned no usable update" }));
		const notice = container.querySelector('[role="status"]');
		expect(notice?.textContent).toContain("Couldn’t update this card");
		expect(notice?.textContent).not.toContain("the model returned");
	});

	it("renders a card that only has a failure notice", () => {
		render(
			card({
				timeline: [],
				problems: [],
				current: null,
				error: "the model was unavailable",
			}),
		);
		expect(container.textContent).toContain("Couldn’t update this card");
	});

	it("folds resolved problems into one expandable line and reopens them in place", () => {
		const initial = card();
		const [problem, ...rest] = initial.problems;
		render(initial);
		expect(container.textContent).not.toContain("Old problem");
		expect(container.textContent).toContain("1 resolved problem");

		render(card({ problems: [{ ...problem, resolvedTurn: 4 }, ...rest] }));
		expect(container.textContent).not.toContain("Hidden row leaves a gap");
		const toggle = disclosures().find((button) =>
			button.textContent?.includes("2 resolved problems"),
		);
		expect(toggle?.getAttribute("aria-expanded")).toBe("false");
		act(() => toggle?.click());
		expect(rowOf("Hidden row leaves a gap").hasAttribute("data-done")).toBe(
			true,
		);
		expect(rowOf("Old problem").hasAttribute("data-done")).toBe(true);

		render(initial);
		expect(rowOf("Hidden row leaves a gap").hasAttribute("data-done")).toBe(
			false,
		);
	});

	it("keeps inherited session order even when source turns overlap and a session has only a problem", () => {
		render(
			card({
				sessionOrder: ["old", "middle", "new"],
				timeline: [
					{ kind: "ask", turn: 9, text: "Older question", session: "old" },
					{ kind: "ask", turn: 1, text: "Newer question", session: "new" },
					{ kind: "ask", turn: 1, text: "Local question" },
				],
				problems: [
					{ id: "p1", turn: 4, session: "middle", text: "Inherited issue" },
				],
				current: null,
			}),
		);
		expect(rows().map((row) => row.textContent)).toEqual([
			"Older question",
			"Inherited issue",
			"Newer question",
			"Local question",
		]);
	});

	it("leaves unlocated history plain and keeps it available in the earlier-turn disclosure", () => {
		render(
			card({
				timeline: [],
				problems: [
					{ id: "p1", text: "Unknown source", turn: 4, unlocated: true },
				],
				current: null,
			}),
		);
		act(() => earlierToggle().click());
		expect(rowOf("Unknown source").querySelector("[data-jump]")).toBeNull();
	});

	it("replaces both blocks with the next instruction", () => {
		render(card());
		expect(container.textContent).toContain("Rendered both panels");

		render(
			card({
				current: {
					turn: 5,
					instruction: { text: "Next request" },
					outcome: null,
				},
			}),
		);

		expect(container.textContent).toContain("Next request");
		expect(container.textContent).not.toContain("Render the card");
		expect(container.textContent).not.toContain("Rendered both panels");
		expect(container.textContent).not.toContain("Outcome");
	});

	it("keeps the outcome and the scoped failure without a Request row", () => {
		render(
			card({
				failures: { turn: 4, revision: 12, instruction: "Model unavailable." },
				updatedAt: 0,
				current: {
					turn: 4,
					instruction: null,
					outcome: { text: "Agent finished" },
				},
			}),
		);
		expect(container.textContent).toContain("Agent finished");
		expect(container.textContent).toContain("Request summary unavailable.");
		expect(container.textContent).not.toContain("Model unavailable.");
		expect(container.textContent).not.toContain("No request summary");
		expect(container.textContent).toContain("No successful update yet");
		expect(container.textContent).not.toContain("Go to turn");
	});

	it("jumps to the row's turn without expanding it", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		render(card(), { revealTurn });
		const button = jumpButtons().find(
			(candidate) => candidate.textContent === "Build the sidecar plugin",
		);
		expect(button?.getAttribute("title")).toBe("Go to turn 3");

		await act(async () => button?.click());

		expect(revealTurn).toHaveBeenCalledWith({ session: "session-1", turn: 3 });
		expect(button?.getAttribute("aria-busy")).toBeNull();
	});

	it("ignores a press that ends a selection inside the row", () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		vi.spyOn(document, "getSelection").mockReturnValue({
			isCollapsed: false,
			containsNode: () => true,
		} as unknown as Selection);
		render(card(), { revealTurn });

		act(() => jumpButtons()[0]?.click());

		expect(revealTurn).not.toHaveBeenCalled();
	});

	it("still jumps when the selection is outside the pressed row", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		vi.spyOn(document, "getSelection").mockReturnValue({
			isCollapsed: false,
			containsNode: () => false,
		} as unknown as Selection);
		render(card(), { revealTurn });

		await act(async () => jumpButtons()[0]?.click());

		expect(revealTurn).toHaveBeenCalledOnce();
	});

	it("reports a jump that could not show its turn", async () => {
		const revealTurn = vi.fn(async () => "not-found" as const);
		render(card(), { revealTurn });

		await act(async () => jumpButtons()[0]?.click());

		expect(container.querySelector('[role="status"]')?.textContent).toContain(
			"Couldn’t show that turn",
		);
	});

	it("stays quiet when a newer jump replaced this one", async () => {
		const revealTurn = vi.fn(async () => "superseded" as const);
		render(card(), { revealTurn });

		await act(async () => jumpButtons()[0]?.click());

		expect(container.querySelector('[role="status"]')).toBeNull();
	});

	it("expands a clamped row from its own control and collapses it again", () => {
		// happy-dom has no layout: report every content span as taller than its
		// three-line box, which is what the clamp measurement reads.
		vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
			function (this: Element) {
				return this.getAttribute("data-row-part") === "content" ? 60 : 0;
			},
		);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(20);
		render(card());

		const body = rowOf("Build the sidecar plugin");
		const control = expanderOf("Build the sidecar plugin");
		expect(control.getAttribute("aria-expanded")).toBe("false");
		expect(control.getAttribute("aria-label")).toBe("Show full text");
		expect(
			body
				?.querySelector("[data-row-part='content']")
				?.hasAttribute("data-expanded"),
		).toBe(false);

		act(() => control.click());
		expect(control.getAttribute("aria-expanded")).toBe("true");
		expect(control.getAttribute("aria-label")).toBe("Show less");
		expect(
			body
				?.querySelector("[data-row-part='content']")
				?.hasAttribute("data-expanded"),
		).toBe(true);

		act(() => control.click());
		expect(control.getAttribute("aria-expanded")).toBe("false");
		expect(
			body
				?.querySelector("[data-row-part='content']")
				?.hasAttribute("data-expanded"),
		).toBe(false);
	});

	it("opens a carried row only on a surface with windows", async () => {
		const revealTurn = vi.fn(async () => "shown" as const);
		const carried = card({
			timeline: [
				{ kind: "goal", turn: 3, text: "Carried goal", session: "s0" },
			],
			problems: [],
			current: null,
		});

		render(carried, { revealTurn, canOpenForeign: true });
		const button = jumpButtons()[0];
		expect(button?.getAttribute("title")).toBe(
			"Go to turn 3 in the session it came from",
		);
		await act(async () => button?.click());
		expect(revealTurn).toHaveBeenCalledWith({ session: "s0", turn: 3 });

		render(carried, { revealTurn, canOpenForeign: false });
		expect(jumpButtons()).toHaveLength(0);
		expect(container.textContent).toContain("Carried goal");
	});

	it("leaves a carried turn a seed recorded before sessions cannot jump", () => {
		render(
			card({
				timeline: [{ kind: "goal", turn: -2, text: "Legacy carried" }],
				problems: [],
				current: null,
			}),
		);
		expect(disclosures()).toHaveLength(0);
		expect(jumpButtons()).toHaveLength(0);
		expect(container.textContent).toContain("Legacy carried");
	});

	it("re-measures a question that a later patch lengthened", () => {
		// happy-dom has no layout: a content span is "clipped" once its text is long,
		// which is the case the three-line clamp keeps at a constant height.
		vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
			function (this: Element) {
				const clipped =
					this.getAttribute("data-row-part") === "content" &&
					(this.textContent ?? "").length > 20;
				return clipped ? 60 : 0;
			},
		);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(20);

		render(
			card({
				timeline: [{ kind: "ask", turn: 4, text: "Short ask" }],
				problems: [],
				current: null,
			}),
		);
		expect(container.querySelector("button.dsh-sidecar-expand")).toBeNull();

		render(
			card({
				timeline: [
					{
						kind: "ask",
						turn: 4,
						text: "A revised question that needs more than three lines",
					},
				],
				problems: [],
				current: null,
			}),
		);
		expect(
			container
				.querySelector("button.dsh-sidecar-expand")
				?.getAttribute("aria-expanded"),
		).toBe("false");
	});

	it("renders every card string as plain text", () => {
		render(
			card({
				timeline: [{ kind: "goal", turn: 1, text: "<b>not markup</b>" }],
				problems: [],
				current: {
					turn: 1,
					instruction: {
						text: "<i>plain</i>",
					},
					outcome: null,
				},
			}),
		);
		expect(container.querySelector("b")).toBeNull();
		expect(container.querySelector("i")).toBeNull();
		expect(container.textContent).toContain("<b>not markup</b>");
		expect(container.textContent).toContain("<i>plain</i>");
	});

	it("renders next steps under Turn and inserts the answer quote into the composer on click", () => {
		const insertText = vi.fn(() => true);
		const insertQuote = vi.fn(() => true);
		const persistDraft = vi.fn();
		const dismissOverlay = vi.fn();
		render(
			card({
				current: {
					turn: 4,
					instruction: { text: "Render the card" },
					outcome: { text: "Rendered both panels" },
					nextSteps: [
						{
							kind: "required",
							text: "Pick target branch",
							quote: "Which branch should I merge this into?",
						},
						{
							kind: "optional",
							text: "Run visual review",
							quote: "You can also open Ladle to inspect the layout.",
						},
					],
				},
			}),
			{
				presentation: "overlay",
				dismissOverlay,
				inputActions: {
					captureInsertion: () => ({ start: 0, end: 0 }),
					insertText,
					insertQuote,
					persistDraft,
				} as unknown as SidecarSectionProps["inputActions"],
			},
		);

		const turnSection = container.querySelector(".dsh-sidecar-live");
		const turnRows = [
			...(turnSection?.querySelectorAll<HTMLElement>(
				"[data-session-panel-row]",
			) ?? []),
		];
		expect(turnRows.map((entry) => entry.textContent)).toEqual([
			"Render the card",
			"Rendered both panels",
			"Pick target branchRequired",
			"Run visual review",
		]);
		expect(turnRows[2]?.getAttribute("data-next-step")).toBe("required");
		expect(turnRows[3]?.getAttribute("data-next-step")).toBe("optional");
		expect(
			[...(turnSection?.querySelectorAll(".dsh-sidecar-heading") ?? [])].at(-1)
				?.textContent,
		).toBe("Next steps");

		const buttons = [
			...(turnSection?.querySelectorAll<HTMLButtonElement>(
				'button[data-row-part="body"]',
			) ?? []),
		];
		expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
			"Required next step Pick target branch. Quote in reply box",
			"Optional next step Run visual review. Quote in reply box",
		]);

		act(() => buttons[0]?.click());
		expect(insertQuote).toHaveBeenCalledWith(
			"Which branch should I merge this into?",
		);
		expect(persistDraft).toHaveBeenCalledTimes(1);
		expect(dismissOverlay).toHaveBeenCalledTimes(1);
	});

	it("suppresses quote insertion when ending a text selection inside a next step", () => {
		const insertQuote = vi.fn(() => true);
		render(
			card({
				current: {
					turn: 4,
					instruction: { text: "Render the card" },
					outcome: { text: "Rendered both panels" },
					nextSteps: [
						{
							kind: "required",
							text: "Pick target branch",
							quote: "Which branch should I merge this into?",
						},
					],
				},
			}),
			{
				inputActions: {
					captureInsertion: () => ({ start: 0, end: 0 }),
					insertText: vi.fn(() => true),
					insertQuote,
					persistDraft: vi.fn(),
				} as unknown as SidecarSectionProps["inputActions"],
			},
		);

		const content = rowOf("Pick target branch").querySelector(
			"[data-row-part='content']",
		);
		vi.spyOn(document, "getSelection").mockReturnValue({
			isCollapsed: false,
			containsNode: (node: Node) => node === content,
		} as unknown as Selection);

		const button = rowOf("Pick target branch").querySelector<HTMLButtonElement>(
			'button[data-row-part="body"]',
		);
		act(() => button?.click());
		expect(insertQuote).not.toHaveBeenCalled();
	});
});
