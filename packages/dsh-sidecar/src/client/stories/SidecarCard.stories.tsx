/**
 * Purpose: One place to check the whole Sidecar card: every row kind, its icon, the order and the press behavior.
 * Contract:
 * - Inputs: a static card and stub actions; nothing reads a session.
 * - Outputs: the production `SidecarSection` inside the session tabs panel's row styles.
 * - Throws / Errors: component errors stay visible in Ladle.
 */

import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionStatus } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { SessionProjectionViewValues } from "@deepseek-ai/dsh-session-projection/types";
import type { Story } from "@ladle/react";
import { SessionActivityDot } from "@lukstei/dsh-util/client/SessionActivityDot.tsx";
import {
	type SessionActivityState,
	sessionAlertLabel,
	sessionLaneLabel,
} from "@lukstei/dsh-util/client/session-activity.ts";
import type { PresentedReviewScope } from "@lukstei/dsh-util/types";
import { type ReactNode, useState } from "react";
import {
	ROW_ICONS,
	SidecarSection,
	type SidecarSectionProps,
} from "../SidecarSection.tsx";

export default { title: "Sidecar card" };

type CardView = NonNullable<SessionProjectionViewValues["sidecar"]>;

const HOST = "session-story-host";

/** The shown session as the list publishes it; `overrides` replace single fields. */
function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id: HOST as SessionId,
		displayTitle: "Session",
		running: false,
		blank: false,
		updatedAt: Date.now() - 120_000,
		retainedBy: {},
		projectionValues: {
			kanban: { sessionId: HOST as SessionId, createdAt: 0, links: [] },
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

function scope(sha: string, subject: string): PresentedReviewScope {
	return {
		kind: "commit",
		repository: "/work/client-plugins",
		commit: { sha, subject, author: "Story Author", date: "2026-12-12" },
	};
}

const SHIP = scope("a".repeat(40), "Carry the review scope in commit rows");
const NOW = scope("b".repeat(40), "Move commits into the timeline");
const LIVE = scope("c".repeat(40), "Place a live-turn commit in the timeline");
const ago = (ms: number): number => Date.now() - ms;

/** Every row kind, with enough turns that "Show earlier" appears. */
function fullCard(overrides: Partial<CardView> = {}): CardView {
	const { liveTurn, ...rest } = overrides;
	const view: Omit<CardView, "liveTurn"> = {
		timeline: [
			{
				kind: "goal",
				turn: 1,
				text: "Improve session log cleanup",
				at: ago(2 * 86_400_000),
			},
			{
				kind: "ask",
				turn: 2,
				text: "Which ordering would you expect?",
				at: ago(86_400_000),
			},
			{
				kind: "ask",
				turn: 3,
				text: "How is cleanup triggered?",
				at: ago(8 * 3_600_000),
			},
			{
				kind: "ask",
				turn: 4,
				text: "Which rules should apply globally?",
				at: ago(3 * 3_600_000),
			},
			{
				kind: "ask",
				turn: 5,
				text: "Why was the commit check skipped?",
				at: ago(45 * 60_000),
			},
			{
				kind: "ask",
				turn: 6,
				text: "What should the overview show?",
				at: ago(20 * 60_000),
			},
			{
				kind: "ask",
				turn: 7,
				text: "Which icon represents a commit?",
				at: ago(10 * 60_000),
			},
			{
				kind: "goal",
				turn: 8,
				text: "Improve the Sidecar session overview",
				at: ago(5 * 60_000),
			},
		],
		language: "en",
		problems: [
			{
				id: "p-open",
				text: "Commit and resolved icons look alike",
				turn: 8,
				goalTurn: 8,
				at: ago(4 * 60_000),
			},
			{
				id: "p-open-old",
				text: "Cleanup translated a log entry",
				turn: 1,
				goalTurn: 1,
				at: ago(2 * 86_400_000),
			},
			{
				id: "p-done",
				text: "Padding above the request is too tight",
				turn: 3,
				goalTurn: 3,
				resolvedTurn: 7,
				at: ago(8 * 3_600_000),
			},
		],
		commits: [
			{
				id: "r1",
				turn: 7,
				sha: SHIP.kind === "commit" ? SHIP.commit.sha : "",
				subject: "Carry the review scope in commit rows",
				scope: SHIP,
				at: ago(15 * 60_000),
			},
			{
				id: "r2",
				turn: 8,
				sha: NOW.kind === "commit" ? NOW.commit.sha : "",
				subject: "Move commits into the timeline",
				scope: NOW,
				at: ago(2 * 60_000),
			},
			{
				id: "r3",
				turn: 9,
				sha: LIVE.kind === "commit" ? LIVE.commit.sha : "",
				subject: "Place a live-turn commit in the timeline",
				scope: LIVE,
				at: ago(10_000),
			},
		],
		current: {
			turn: 9,
			instruction: {
				text: "Commits go into the timeline, resolved problems fold under Show earlier, and a click opens the review.",
			},
			outcome: {
				text: "Reordered the card and swapped the commit and agent icons.",
			},
			nextSteps: [
				{
					kind: "required",
					text: "Pick the next-step quote limit",
					quote:
						"Each next-step quote is capped at 400 characters; the prompt asks for under 200.",
				},
				{
					kind: "optional",
					text: "Verify in Ladle stories",
					quote:
						"Run pnpm run ladle in packages/dsh-sidecar to inspect the icon legend.",
				},
			],
		},
		error: null,
		updatedAt: Date.now() - 120_000,
	};
	// The host publishes the session's newest human turn; these stories read it off the block.
	const current = rest.current === undefined ? view.current : rest.current;
	return { ...view, ...rest, liveTurn: liveTurn ?? current?.turn ?? null };
}

function Frame({ children, log }: { children: ReactNode; log: string }) {
	return (
		<div>
			{/* The slot wrapper the renderer emits; the panel hides itself without a filled item. */}
			<div
				className="dsh-tabs-panel"
				data-presentation="docked"
				style={{ width: 340 }}
			>
				<div data-slot="sessionTabs.panel.section">
					<div data-slot-item="">{children}</div>
				</div>
			</div>
			<p style={{ marginTop: 16, fontSize: 12 }}>Last press: {log}</p>
		</div>
	);
}

function Card({
	value,
	review,
	foreign = true,
	running = false,
	statuses = new Map<SessionId, SessionStatus>(),
}: {
	value: CardView;
	review: boolean;
	foreign?: boolean;
	running?: boolean;
	statuses?: ReadonlyMap<SessionId, SessionStatus>;
}) {
	const [log, setLog] = useState("none");
	const shownSession = session({ running });
	// type-safe: the slot renderer supplies the rest of the derived share in production.
	const props = {
		sessionId: HOST,
		canOpenForeign: foreign,
		useProjection: (key: string) => (key === "sidecar" ? value : undefined),
		useSessions: (select: (state: unknown) => unknown) =>
			select({
				ids: [shownSession.id],
				byId: { [shownSession.id]: shownSession },
			}),
		useSessionStatus: (select: (state: unknown) => unknown) => select(statuses),
		inputActions: {
			captureInsertion: () => ({ start: 0, end: 0 }),
			insertText: () => false,
			insertQuote: (text: string) => {
				setLog(`quote "${text}"`);
				return true;
			},
			persistDraft: () => {},
		},
		revealTurn: async (target: { session: string; turn: number }) => {
			setLog(`scroll to turn ${target.turn}`);
			return "shown" as const;
		},
		openReview: review
			? (opened: PresentedReviewScope) =>
					setLog(
						`open review ${opened.kind === "commit" ? opened.commit.sha.slice(0, 7) : ""}`,
					)
			: undefined,
	} as unknown as SidecarSectionProps;
	return (
		<Frame log={log}>
			<SidecarSection {...props} />
		</Frame>
	);
}

/** The states the activity dot paints, with the label the card gives each. */
const ACTIVITY_STATES: readonly SessionActivityState[] = [
	"todo",
	"active",
	"review",
	"done",
	"alert",
];

function activityLabel(state: SessionActivityState): string {
	return state === "alert"
		? `${sessionAlertLabel("permission")} (alert)`
		: sessionLaneLabel(state);
}

/** The icon of every row kind and the six activity states the card paints. */
export const Icons: Story = () => (
	<div style={{ display: "flex", gap: 48 }}>
		<table style={{ fontSize: 13 }}>
			<tbody>
				{Object.entries(ROW_ICONS).map(([kind, { Icon, label }]) => (
					<tr key={kind}>
						<td style={{ padding: "4px 12px" }}>
							<Icon size={14} />
						</td>
						<td style={{ padding: "4px 12px" }}>{label}</td>
						<td style={{ padding: "4px 12px", opacity: 0.6 }}>{kind}</td>
					</tr>
				))}
			</tbody>
		</table>
		<table style={{ fontSize: 13 }}>
			<tbody>
				{ACTIVITY_STATES.map((state) => (
					<tr key={state}>
						<td style={{ padding: "4px 12px" }}>
							<SessionActivityDot state={state} />
						</td>
						<td style={{ padding: "4px 12px" }}>{activityLabel(state)}</td>
						<td style={{ padding: "4px 12px", opacity: 0.6 }}>{state}</td>
					</tr>
				))}
			</tbody>
		</table>
	</div>
);

/** Everything at once: timeline on top, the current request and outcome at the bottom. */
export const Overview: Story = () => (
	<div style={{ display: "flex", gap: 48, alignItems: "flex-start" }}>
		<Icons />
		<Card value={fullCard()} review />
	</div>
);

/** The native panel has no review window: a commit row scrolls to its turn. */
export const NoReviewWindow: Story = () => (
	<Card value={fullCard()} review={false} foreign={false} />
);

/** A commit copied by a handoff: the row keeps the source session and turn. */
export const CarriedCommit: Story = () => (
	<Card
		review
		value={fullCard({
			timeline: [
				{
					kind: "goal",
					turn: 2,
					text: "Ship the previous session",
					session: "session-story-source",
				},
				{
					kind: "ask",
					turn: 2,
					text: "Which commit shipped it?",
					session: "session-story-source",
				},
			],
			problems: [],
			commits: [
				{
					id: "r3",
					turn: 2,
					session: "session-story-source",
					sha: SHIP.kind === "commit" ? SHIP.commit.sha : "",
					subject: "Ship it from the previous session",
					scope: SHIP,
				},
			],
			current: {
				turn: 4,
				instruction: { text: "Continue here." },
				outcome: null,
			},
		})}
	/>
);

/** A card whose update failed, with both scoped failure notices. */
export const FailureNotices: Story = () => (
	<Card
		review
		value={fullCard({
			error: "Model unavailable",
			failures: {
				turn: 9,
				revision: 1,
				instruction: "Request timed out",
				"turn-end": "Rate limited",
			},
		})}
	/>
);

/** A turn that just started: only the request, no outcome yet. */
export const RequestOnly: Story = () => (
	<Card
		review
		running
		value={fullCard({
			commits: [],
			current: {
				turn: 9,
				instruction: { text: "Commits go into the timeline." },
				outcome: null,
			},
		})}
	/>
);

/** A request the host admitted but has not summarized yet: the dots stand in for its text. */
export const AwaitingRequest: Story = () => (
	<Card
		review
		running
		value={fullCard({
			commits: [],
			current: { turn: 9, instruction: null, outcome: null },
			awaitingRequest: true,
		})}
	/>
);

/** The same turn while the session waits for a permission decision. */
export const NeedsPermission: Story = () => (
	<Card
		review
		running
		statuses={
			new Map([
				[
					HOST as SessionId,
					status({
						key: "approval:1",
						kind: "approval",
						sessionId: HOST,
					} as unknown as NonNullable<SessionStatus["pendingInteraction"]>),
				],
			])
		}
		value={fullCard({
			commits: [],
			current: { turn: 9, instruction: null, outcome: null },
			awaitingRequest: true,
		})}
	/>
);
