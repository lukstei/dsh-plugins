/** Domain contracts and type declarations for DSH Kanban. */
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { SessionLane } from "@lukstei/dsh-util/client/session-activity.ts";
import { sessionLinkId } from "@lukstei/dsh-util/session-link";
import { z } from "zod";

export const kanbanLinkSchema = z.object({
	label: z.string().trim().min(1),
	url: z.string().refine((value) => {
		const url = URL.parse(value);
		return (
			url !== null &&
			(url.protocol === "http:" ||
				url.protocol === "https:" ||
				sessionLinkId(value) !== undefined)
		);
	}, "Expected an absolute HTTP(S) URL or dsh://sessions/{id}"),
	priority: z.number().default(0),
});

/** A board lane; the shared session lane, named for this board. */
export type KanbanLane = SessionLane;

export interface KanbanRecord {
	sessionId: SessionId;
	createdAt: number;
	doneAt?: number;
	heldAt?: number;
	reviewAt?: number;
	prompt?: string;
	pinnedAt?: number;
	links: readonly z.infer<typeof kanbanLinkSchema>[];
	/** Start time of the newest turn; the Kanban list sorts by this so running sessions hold their row. */
	lastTurnStartedAt?: number;
	/** End time of the newest turn; bounds the recent-review app badge. */
	lastTurnEndedAt?: number;
}

export interface KanbanState {
	sessionId: SessionId;
	createdAt: number;
	doneAt?: number;
	heldAt?: number;
	reviewAt?: number;
	prompt?: string;
	pinnedAt?: number;
	links: KanbanRecord["links"];
	initialized: boolean;
	deleted: boolean;
	lastTurnStartedAt?: number;
	lastTurnEndedAt?: number;
}

export const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Handoff chains the Done lane mounts; the header still counts every Done session. */
export const DONE_LANE_VISIBLE_LIMIT = 30;

export const kanbanPayloadSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("init"),
		createdAt: z.number(),
		prompt: z.string().optional(),
	}),
	z.object({ action: z.literal("done"), doneAt: z.number() }),
	z.object({ action: z.literal("reopen"), reopenedAt: z.number() }),
	z.object({ action: z.literal("delete"), deletedAt: z.number() }),
	z.object({ action: z.literal("hold"), heldAt: z.number() }),
	z.object({ action: z.literal("unhold"), unheldAt: z.number() }),
	z.object({ action: z.literal("pin"), pinnedAt: z.number() }),
	z.object({ action: z.literal("unpin"), unpinnedAt: z.number() }),
	kanbanLinkSchema.extend({ action: z.literal("add-link") }),
]);

export type KanbanPayload = z.infer<typeof kanbanPayloadSchema>;

declare module "@deepseek-ai/dsh-session-projection/types" {
	interface SessionProjectionMap {
		kanban: KanbanRecord | null;
	}
	interface SessionProjectionStateMap {
		kanban: KanbanState;
	}
}

declare module "@deepseek-ai/dsh-session-projection" {
	interface SessionProjectionMap {
		kanban: KanbanRecord | null;
	}
	interface SessionProjectionStateMap {
		kanban: KanbanState;
	}
}
