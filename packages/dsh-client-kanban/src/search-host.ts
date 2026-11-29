/** Host-only scoped content search and its Remote registration. */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type {} from "@deepseek-ai/dsh-api-session-controller";
import type { SessionSearchCursor } from "@deepseek-ai/dsh-session-query";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import type { z } from "zod";
import {
	PER_SESSION_EVENT_LIMIT,
	SEARCH_RESULT_LIMIT,
	type searchEventsRequestSchema,
	type searchEventsResultSchema,
	searchRemote,
	type searchRequestSchema,
	type searchResultSchema,
} from "./search.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		kanbanSearch: KanbanSearch;
	}
}

const SEARCH_EVENT_FILTERS = [
	{ kind: "type", values: ["user/message", "assistant/message"] },
	{ kind: "surface", values: ["current"] },
] as const;

export class KanbanSearch extends TypertRemoteService {
	static inject = ["sessionQuery", "remoteAccess", "typert"];

	constructor(ctx: Context) {
		super(ctx, "kanbanSearch", { namespace: "kanban" });
		ctx.typert.register({
			package: searchRemote.package,
			face: "host",
			schemas: [],
			model: { services: [], events: [], objects: [] },
			invocations: searchRemote.descriptors,
		});
	}

	/**
	 * Purpose: Search only authorized sessions from the selected Kanban board.
	 * Contract:
	 * - Inputs: Strict Remote request containing query and board session IDs, and cancellation signal.
	 * - Outputs: At most 50 message-content hits, with a scoped continuation indicator.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async search(
		request: z.output<typeof searchRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchResultSchema>> {
		signal.throwIfAborted();
		const sessionIds = request.sessionIds.filter((id) =>
			this.ctx.remoteAccess.allows({ kind: "session", id }),
		);
		if (sessionIds.length === 0) return { items: [], hasMore: false };
		const page = await this.ctx.sessionQuery.searchSessions(
			{
				query: request.query,
				sessionFilters: [{ kind: "id", values: sessionIds }],
				eventFilters: [...SEARCH_EVENT_FILTERS],
				limit: SEARCH_RESULT_LIMIT,
			},
			{ signal },
		);
		signal.throwIfAborted();
		return {
			items: page.items
				.filter((hit) =>
					this.ctx.remoteAccess.allows({ kind: "session", id: hit.header.id }),
				)
				.map((hit) => ({
					sessionId: hit.header.id,
					snippet: hit.bestMatch.snippet,
				})),
			hasMore: page.nextCursor !== undefined,
		};
	}

	/**
	 * Purpose: Search matching message events within a single authorized Kanban session.
	 * Contract:
	 * - Inputs: Strict Remote request containing query, session ID, optional cursor, and cancellation signal.
	 * - Outputs: Up to 5 matching user/assistant message hits for the session and an optional continuation cursor.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async searchEvents(
		request: z.output<typeof searchEventsRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchEventsResultSchema>> {
		signal.throwIfAborted();
		if (
			!this.ctx.remoteAccess.allows({ kind: "session", id: request.sessionId })
		) {
			return { items: [] };
		}
		const page = await this.ctx.sessionQuery.searchEvents(
			{
				sessionId: request.sessionId,
				query: request.query,
				filters: [...SEARCH_EVENT_FILTERS],
				limit: PER_SESSION_EVENT_LIMIT,
				// edge case: SessionSearchCursor is a branded string without a separate runtime representation
				...(request.cursor === undefined
					? {}
					: { cursor: request.cursor as SessionSearchCursor }),
			},
			{ signal },
		);
		signal.throwIfAborted();
		if (
			!this.ctx.remoteAccess.allows({ kind: "session", id: request.sessionId })
		) {
			return { items: [] };
		}
		return {
			items: page.items.flatMap((hit) =>
				hit.type === "user/message" || hit.type === "assistant/message"
					? [
							{
								seq: hit.seq,
								type: hit.type,
								time: hit.time,
								snippet: hit.snippet,
							},
						]
					: [],
			),
			...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
		};
	}
}
