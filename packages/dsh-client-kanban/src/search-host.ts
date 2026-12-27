/** Host-only Kanban Remote methods: scoped content search and status filling. */
import { setTimeout } from "node:timers/promises";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type {} from "@deepseek-ai/dsh-api-session-controller";
import { type SessionId, SessionSeq } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-projection-cache";
import type {} from "@deepseek-ai/dsh-session-query";
import {
	SessionSearchError,
	type SessionSearchField,
} from "@deepseek-ai/dsh-session-search";
import { Session } from "@deepseek-ai/dsh-session-store";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import type { z } from "zod";
import {
	type fillStatusRequestSchema,
	type fillStatusResultSchema,
	type KanbanSearchRole,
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

const FILL_CONCURRENCY = 8;
const WRITE_POLL_MS = 10;
const WRITE_WAIT_ATTEMPTS = 100;

/** Semantic fields that keep only the selected role's messages, or both roles. */
function searchFields(
	role: KanbanSearchRole | undefined,
): readonly SessionSearchField[] {
	if (role === "user") return ["prompt"];
	if (role === "assistant") return ["response"];
	return ["prompt", "response"];
}

export class KanbanSearch extends TypertRemoteService {
	static inject = [
		"sessionSearch",
		"sessionQuery",
		"sessionPersistence",
		"sessionProjectionCache",
		"sessionProjections",
		"sessionData",
		"sessions",
		"remoteAccess",
		"typert",
	];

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
	 * - Inputs: Strict Remote request containing query, board session IDs, optional message role and continuation flag, plus a cancellation signal.
	 * - Outputs: Up to 50 authorized sessions with highlighted excerpts from a complete index, or the provider's progress state while coverage is incomplete.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async search(
		request: z.output<typeof searchRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchResultSchema>> {
		signal.throwIfAborted();
		const allowedIds = request.sessionIds.filter((id) =>
			this.ctx.remoteAccess.allows({ kind: "session", id }),
		);
		if (allowedIds.length === 0) {
			return { items: [], hasMore: false, complete: true };
		}
		const hits = new Map<
			SessionId,
			{
				sessionId: SessionId;
				snippet: string;
				highlights: { start: number; end: number }[];
			}
		>();
		for await (const frame of this.ctx.sessionSearch.stream(
			{
				query: request.query,
				includeSessionIds: allowedIds,
				fields: searchFields(request.role),
				limit: Math.min(
					SEARCH_RESULT_LIMIT,
					this.ctx.sessionSearch.capabilities().maxLimit,
				),
			},
			{ signal, ...(request.continuation ? { continuation: true } : {}) },
		)) {
			if (frame.type === "matches") {
				for (const hit of frame.items) {
					hits.set(hit.sessionId, {
						sessionId: hit.sessionId,
						snippet: hit.match.snippet,
						highlights: [...hit.match.highlights],
					});
				}
				continue;
			}
			signal.throwIfAborted();
			if (!frame.complete) {
				return {
					items: [],
					hasMore: false,
					complete: false,
					...(frame.progress === undefined
						? {}
						: { progress: { state: frame.progress.state } }),
				};
			}
			return {
				items: [...hits.values()].filter((hit) =>
					this.ctx.remoteAccess.allows({ kind: "session", id: hit.sessionId }),
				),
				hasMore: frame.hasMore,
				complete: true,
			};
		}
		signal.throwIfAborted();
		throw new SessionSearchError(
			"session search stream ended without a terminal done frame",
			"SESSION_SEARCH_INDEX_FAILED",
		);
	}

	/**
	 * Purpose: Search matching messages within a single authorized Kanban session.
	 * Contract:
	 * - Inputs: Strict Remote request containing query, session ID, optional role, optional cursor, and cancellation signal.
	 * - Outputs: Up to 5 matching typed prompts or replies from a fully indexed session, newest first, and a cursor when older ones exist.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async searchEvents(
		request: z.output<typeof searchEventsRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchEventsResultSchema>> {
		signal.throwIfAborted();
		const resource = { kind: "session", id: request.sessionId } as const;
		if (!this.ctx.remoteAccess.allows(resource))
			return { items: [], complete: true };
		// edge case: no event sequence is below 0
		if (request.cursor === 0) return { items: [], complete: true };
		const result = await this.ctx.sessionSearch.searchSession(
			{
				sessionId: request.sessionId,
				query: request.query,
				fields: searchFields(request.role),
				...(request.cursor !== undefined
					? { seq: { to: SessionSeq(request.cursor - 1) } }
					: {}),
				limit: this.ctx.sessionSearch.capabilities().maxLimit,
			},
			{ signal },
		);
		signal.throwIfAborted();
		if (!this.ctx.remoteAccess.allows(resource))
			return { items: [], complete: true };
		if (!result.complete) return { items: [], complete: false };
		// R1a: provider ranks by relevance score; sort newest-first to preserve cursor pagination
		const sorted = result.items
			.flatMap((match) => {
				if (
					match.seq === null ||
					(match.field !== "prompt" && match.field !== "response")
				) {
					return [];
				}
				return [
					{
						seq: match.seq,
						type:
							match.field === "prompt"
								? ("user/message" as const)
								: ("assistant/message" as const),
						time: match.time,
						snippet: match.snippet,
						highlights: [...match.highlights],
					},
				];
			})
			.sort((left, right) => right.seq - left.seq);
		const items = sorted.slice(0, PER_SESSION_EVENT_LIMIT);
		const hasMore = sorted.length > items.length || result.hasMore;
		return {
			items,
			complete: true,
			...(hasMore && items.length > 0
				? { nextCursor: items[items.length - 1].seq }
				: {}),
		};
	}

	/**
	 * Purpose: Persist the Kanban status of closed sessions that have no current saved one.
	 * Contract:
	 * - Inputs: Strict Remote request containing session IDs, and cancellation signal.
	 * - Outputs: The IDs whose status could not be saved; every other readable one is in the session list on return.
	 * - Throws / Errors: Propagates cancellation; a failure for one session is logged and does not stop the rest.
	 */
	async fillStatus(
		request: z.output<typeof fillStatusRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof fillStatusResultSchema>> {
		signal.throwIfAborted();
		const allowed = request.sessionIds.filter((id) =>
			this.ctx.remoteAccess.allows({ kind: "session", id }),
		);
		const failedFlags = new Array<boolean>(allowed.length).fill(false);
		let nextIndex = 0;
		await Promise.all(
			Array.from(
				{ length: Math.min(FILL_CONCURRENCY, allowed.length) },
				async () => {
					while (nextIndex < allowed.length) {
						signal.throwIfAborted();
						const index = nextIndex;
						nextIndex += 1;
						const id = allowed[index];
						try {
							await this.saveStatus(id, signal);
						} catch (error) {
							signal.throwIfAborted();
							this.ctx.logger.warn(
								`kanban: status of "${id}" was not saved: ${String(error)}`,
							);
							failedFlags[index] = true;
						}
					}
				},
			),
		);
		return { failed: allowed.filter((_, index) => failedFlags[index]) };
	}

	private async saveStatus(id: SessionId, signal: AbortSignal): Promise<void> {
		// edge case: a live session is listed from memory
		if (this.ctx.sessions.get(id) !== undefined) return;
		const stored = await this.ctx.sessionPersistence.stat(id, { signal });
		// edge case: reading an old format must not start its migration
		if (stored === undefined || stored.formatStatus === "migration-required")
			return;
		const isSaved = (header: typeof stored.header) =>
			this.ctx.sessionProjections.getProjectionsFromCache(header, ["kanban"])
				?.values.kanban !== undefined;
		if (isSaved(stored.header)) return;
		let header: typeof stored.header;
		{
			using observation = await this.ctx.sessionQuery.observeSession(id, {
				signal,
				projectionMode: "none",
			});
			// edge case: the session resumed during the read, so its own checkpoints are newer
			if (this.ctx.sessions.get(id) !== undefined) return;
			header = observation.header;
			const data = await this.ctx.sessionData.open(id, {
				mode: "write",
				signal,
			});
			const session = Session.fromData(data, { mode: "restore" });
			data.flush();
			await this.ctx.sessionProjectionCache.write(session);
			data.close();
		}
		// edge case: coldSnapshot does not await its write, and the caller reloads the list right after
		for (let attempt = 0; !isSaved(header); attempt += 1) {
			if (attempt === WRITE_WAIT_ATTEMPTS)
				throw new Error("checkpoint write did not land");
			await setTimeout(WRITE_POLL_MS, undefined, { signal });
		}
	}
}
