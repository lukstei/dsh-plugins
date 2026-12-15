/**
 * Purpose: Reveal one Sidecar entry's turn in the transcript on screen.
 * Contract:
 * - Inputs: the sessions service, an optional window opener, the shown session, and the entry's session and turn.
 * - Outputs: whether the turn was shown; a carried entry opens its source session in a window first.
 *   Also exports the on-screen conversation lookup the card's hover highlight shares.
 * - Throws / Errors: Never throws. `"not-found"` means the target is invalid or the turn is absent
 *   from the outline; any rejection from `retain`, `ready` or `loadThrough` (a deleted session
 *   included) is `"failed"` and is logged. A newer press makes an older jump `"superseded"`
 *   instead of scrolling.
 */
import type {
	ISessions,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import { type SessionId, SessionSeq } from "@deepseek-ai/dsh-session/types";
import {
	revealHiddenAncestors,
	scrollIntoTranscript,
} from "@lukstei/dsh-util/hack/chat-dom";
import { z } from "zod";

/** A row's beat while the transcript mounts or pages the turn in. */
const TICK_MS = 200;
const MAX_ATTEMPTS = 15;
/** The window's own opening load can refuse the jump's page; ask once more after it settled. */
const RELOAD_AT = 6;
/** Transient marker on the revealed row; the card's stylesheet draws it. */
const MARK = "data-sidecar-jump-target";
const MARK_MS = 1_400;

/** The `turnOutline` projection value; read as unknown and validated before use. */
const outlineSchema = z.array(
	z.object({ turn: z.number().int(), seq: z.number().int() }),
);

/** Members of `ISessions` the reveal calls; the client entry checks these at apply. */
export const SESSION_MEMBERS = ["retain", "refreshProjections"] as const;

export interface SidecarRevealDeps {
	readonly sessions: ISessions;
	/** Opens a session window; absent on the native panel, which has no subwindows. */
	readonly openForeign?: ((id: SessionId) => void) | undefined;
}

export interface SidecarRevealTarget {
	/** The entry's host session id, as the card persists it. */
	readonly session: string;
	readonly turn: number;
}

/** What a jump achieved, so the card can report a failure without guessing from a boolean. */
export type SidecarRevealOutcome =
	| "shown"
	| "not-found"
	| "failed"
	| "superseded";

/**
 * Newest jump wins: an older loop stops before it scrolls, so double presses cannot fight.
 * Module-level because opening a window unmounts the card that started the reveal.
 */
let generation = 0;
/** The row currently flashing, so a newer jump can take the marker over cleanly. */
let markedRow: HTMLElement | undefined;
let markTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Scroll the transcript to one entry's turn and flash it briefly.
 * @param deps - sessions service and the surface's window opener.
 * @param shown - the session the card is shown for.
 * @param target - the entry's session and turn.
 * @returns what the jump achieved.
 */
export async function revealTurn(
	deps: SidecarRevealDeps,
	shown: SessionId,
	target: SidecarRevealTarget,
): Promise<SidecarRevealOutcome> {
	if (!Number.isInteger(target.turn) || target.turn < 1) return "not-found";
	// Restore the brand at this boundary: the card persists a plain host id.
	const session = target.session as SessionId;
	if (session !== shown && deps.openForeign === undefined) return "not-found";
	const token = ++generation;
	if (session !== shown) {
		try {
			deps.openForeign?.(session);
		} catch {
			// edge case: a deleted or foreign session cannot be opened.
			return "not-found";
		}
	}
	let reference: SessionReference | undefined;
	try {
		reference = deps.sessions.retain(session, { source: "dsh-sidecar" });
		await reference.ready;
		const seq = await outlineSeq(
			reference,
			deps.sessions,
			session,
			target.turn,
		);
		if (seq === undefined) return "not-found";
		await reference.binding.session.loadThrough(seq);
		return await scrollToTurn(session, target.turn, seq, reference, token);
	} catch (error) {
		// edge case: the session can be deleted between the press and the open; anything
		// else is a real failure, so keep the cause instead of reporting "nothing to show".
		if (token !== generation) return "superseded";
		console.error("Sidecar could not show the turn", error);
		return "failed";
	} finally {
		reference?.release();
	}
}

/** The turn's `turn/start` seq from the host projection, refreshed once when absent. */
async function outlineSeq(
	reference: SessionReference,
	sessions: ISessions,
	session: SessionId,
	turn: number,
): Promise<SessionSeq | undefined> {
	const read = (): number | undefined => {
		const parsed = outlineSchema.safeParse(
			reference.binding.session.projections.faceOf("turnOutline").getSnapshot(),
		);
		if (!parsed.success) return undefined;
		return parsed.data.find((entry) => entry.turn === turn)?.seq;
	};
	const first = read();
	if (first !== undefined) return SessionSeq(first);
	await sessions.refreshProjections(session);
	const refreshed = read();
	return refreshed === undefined ? undefined : SessionSeq(refreshed);
}

/** Wait for the row, open what hides it, then center it once layout settled. */
async function scrollToTurn(
	session: SessionId,
	turn: number,
	seq: SessionSeq,
	reference: SessionReference,
	token: number,
): Promise<SidecarRevealOutcome> {
	for (let attempt = 0; attempt <= MAX_ATTEMPTS; attempt++) {
		if (token !== generation) return "superseded";
		const row = visibleTranscriptRow(session, turn);
		if (row !== null && revealHiddenAncestors(row)) {
			scrollIntoTranscript(row);
			await nextFrame();
			if (token !== generation) return "superseded";
			// edge case: paging and fold transitions move the viewport after the first scroll.
			scrollIntoTranscript(row);
			mark(row);
			return "shown";
		}
		if (attempt === RELOAD_AT) {
			await reference.binding.session.loadThrough(seq);
		}
		await sleep(TICK_MS);
	}
	return "not-found";
}

/**
 * The mounted copies of a session's transcript: this session's own conversations only,
 * because a tool panel (the board) can mount embedded transcripts of other sessions in the
 * same document.
 */
function conversationsOf(session: SessionId): readonly HTMLElement[] {
	if (typeof document === "undefined") return [];
	return [
		...document.querySelectorAll<HTMLElement>(
			`[data-conversation-content][data-conversation-session="${CSS.escape(session)}"]`,
		),
	];
}

/**
 * The copy of a session's transcript the reader sees.
 * @param session - the session whose transcript to find.
 * @returns the on-screen copy, else the first mounted one, else `null`.
 */
export function visibleConversation(session: SessionId): HTMLElement | null {
	const conversations = conversationsOf(session);
	return conversations.find(isOnScreen) ?? conversations[0] ?? null;
}

/**
 * The turn's user-input row in the copy of the session that is on screen. A session can be
 * mounted twice (the board previews the session whose card is open), and the first
 * match in document order is not necessarily the transcript the reader sees.
 */
function visibleTranscriptRow(
	session: SessionId,
	turn: number,
): HTMLElement | null {
	const candidates = conversationsOf(session).flatMap((conversation) => {
		const row = targetRowIn(conversation, turn);
		return row === null ? [] : [{ conversation, row }];
	});
	return (
		candidates.find(
			({ conversation, row }) => isOnScreen(conversation) || isOnScreen(row),
		)?.row ??
		candidates[0]?.row ??
		null
	);
}

/**
 * The turn's user input (`user`, then `steering`), falling back to any row of the
 * turn when no human input node is present (e.g. a trigger turn or bare markup).
 */
function targetRowIn(
	conversation: HTMLElement,
	turn: number,
): HTMLElement | null {
	const byTurn = `[data-chat-turn="${turn}"]`;
	return (
		conversation.querySelector<HTMLElement>(
			`${byTurn}[data-chat-flow-kind="user"]`,
		) ??
		conversation.querySelector<HTMLElement>(
			`${byTurn}[data-chat-flow-kind="steering"]`,
		) ??
		conversation.querySelector<HTMLElement>(byTurn)
	);
}

/** Whether the element has a laid-out box inside the viewport. */
function isOnScreen(element: HTMLElement): boolean {
	const box = element.getBoundingClientRect();
	return (
		box.width > 0 &&
		box.height > 0 &&
		box.top + box.height > 0 &&
		box.top < window.innerHeight
	);
}

/** Flash the row and clear the previous one at once. */
function mark(row: HTMLElement): void {
	if (markedRow !== undefined) markedRow.removeAttribute(MARK);
	if (markTimer !== undefined) clearTimeout(markTimer);
	markedRow = row;
	row.setAttribute(MARK, "");
	markTimer = setTimeout(() => {
		if (markedRow === row) {
			row.removeAttribute(MARK);
			markedRow = undefined;
		}
		markTimer = undefined;
	}, MARK_MS);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		if (typeof requestAnimationFrame === "function") {
			requestAnimationFrame(() => resolve());
			return;
		}
		setTimeout(resolve, 0);
	});
}
