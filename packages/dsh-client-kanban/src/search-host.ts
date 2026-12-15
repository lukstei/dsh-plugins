/** Host-only Kanban Remote methods: scoped content search and status filling. */
import { setTimeout } from "node:timers/promises";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type {} from "@deepseek-ai/dsh-api-session-controller";
import {
	isAppendSurfaceEvent,
	type SessionEvent,
	type SessionId,
	type SessionSeq,
} from "@deepseek-ai/dsh-session";
import type { SessionPersistenceRevision } from "@deepseek-ai/dsh-session-persistence";
import type {} from "@deepseek-ai/dsh-session-projection-cache";
import type { SessionEventMetadataFilter } from "@deepseek-ai/dsh-session-query";
import { Session } from "@deepseek-ai/dsh-session-store";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import type { z } from "zod";
import { findPhrase } from "./phrase.ts";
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

// edge case: compacted messages are shadowed in model history but stay in the transcript
const SEARCH_SURFACE_FILTER = {
	kind: "surface",
	values: ["current", "shadowed"],
} as const;

// edge case: the largest page the search provider accepts by default
const CANDIDATE_PAGE = 100;
const EXCERPT_LEAD = 80;
const EXCERPT_LENGTH = 240;
const FILL_CONCURRENCY = 8;
const WRITE_POLL_MS = 10;
const WRITE_WAIT_ATTEMPTS = 100;

interface Message {
	readonly seq: SessionSeq;
	readonly type: "user/message" | "assistant/message";
	readonly time: number;
	readonly text: string;
}

const messageType = (role: KanbanSearchRole): Message["type"] =>
	`${role}/message`;

/** Event predicates that keep only the selected role's messages, or both roles. */
function searchEventFilters(
	role: KanbanSearchRole | undefined,
): readonly SessionEventMetadataFilter[] {
	return [
		{
			kind: "type",
			values:
				role === undefined
					? (["user/message", "assistant/message"] as const)
					: [messageType(role)],
		},
		SEARCH_SURFACE_FILTER,
	];
}

/** What the user typed or was told: injected context, tool calls and reasoning are left out. */
function conversationMessages(events: readonly SessionEvent[]): Message[] {
	return events.flatMap((event) => {
		if (!isAppendSurfaceEvent(event)) return [];
		if (event.type !== "user/message" && event.type !== "assistant/message")
			return [];
		if (event.type === "user/message" && event.data.source.kind !== "user")
			return [];
		const content =
			event.type === "user/message"
				? event.data.content
				: event.data.message.content;
		const text = content
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join("\n");
		return [{ seq: event.seq, type: event.type, time: event.time, text }];
	});
}

/** Messages of the selected role containing the query, newest first, each with an excerpt around its first occurrence. */
function* matching(
	messages: readonly Message[],
	query: string,
	role: KanbanSearchRole | undefined,
) {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const { seq, type, time, text } = messages[index];
		if (role !== undefined && type !== messageType(role)) continue;
		const [first] = findPhrase(text, query);
		if (first === undefined) continue;
		const from = Math.max(0, first[0] - EXCERPT_LEAD);
		// edge case: a phrase longer than the excerpt must stay whole, or it cannot be highlighted
		const to = Math.max(from + EXCERPT_LENGTH, first[1]);
		const snippet = `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
		yield { seq, type, time, snippet };
	}
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const abort = () => reject(signal.reason);
		if (signal.aborted) abort();
		else signal.addEventListener("abort", abort, { once: true });
		promise
			.then(resolve, reject)
			.finally(() => signal.removeEventListener("abort", abort));
	});
}

export class KanbanSearch extends TypertRemoteService {
	static inject = [
		"sessionQuery",
		"sessionPersistence",
		"sessionProjectionCache",
		"sessionProjections",
		"sessionData",
		"sessions",
		"remoteAccess",
		"typert",
	];

	private index: Promise<unknown> | undefined;
	// smell: keeps the text of every searched session in memory; evict if the corpus outgrows it
	private readonly cache = new Map<
		SessionId,
		{
			readonly revision: SessionPersistenceRevision;
			readonly messages: readonly Message[];
		}
	>();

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
	 * - Inputs: Strict Remote request containing query, board session IDs, an optional message role, and cancellation signal.
	 * - Outputs: At most 50 sessions whose typed prompts or reply text of that role contain the query, and whether more exist.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async search(
		request: z.output<typeof searchRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchResultSchema>> {
		signal.throwIfAborted();
		let remaining = request.sessionIds.filter((id) =>
			this.ctx.remoteAccess.allows({ kind: "session", id }),
		);
		if (remaining.length === 0) return { items: [], hasMore: false };
		await this.buildIndex(request.query, signal);
		const revisions = new Map(
			(await this.ctx.sessionPersistence.list({ signal })).map((stored) => [
				stored.header.id,
				stored.revision,
			]),
		);
		const items: { sessionId: SessionId; snippet: string }[] = [];
		while (items.length <= SEARCH_RESULT_LIMIT && remaining.length > 0) {
			const page = await this.ctx.sessionQuery.searchSessions(
				{
					query: request.query,
					sessionFilters: [{ kind: "id", values: remaining }],
					eventFilters: [...searchEventFilters(request.role)],
					limit: CANDIDATE_PAGE,
				},
				{ signal },
			);
			for (const { header } of page.items) {
				signal.throwIfAborted();
				const messages = await this.messages(
					header.id,
					revisions.get(header.id),
					signal,
				);
				const [match] = matching(messages, request.query, request.role);
				if (match !== undefined)
					items.push({ sessionId: header.id, snippet: match.snippet });
				if (items.length > SEARCH_RESULT_LIMIT) break;
			}
			if (page.nextCursor === undefined) break;
			// edge case: a running session moves the index on and invalidates cursors, so drop the seen IDs instead
			const seen = new Set(page.items.map((hit) => hit.header.id));
			remaining = remaining.filter((id) => !seen.has(id));
		}
		signal.throwIfAborted();
		const allowed = items.filter((item) =>
			this.ctx.remoteAccess.allows({ kind: "session", id: item.sessionId }),
		);
		return {
			items: allowed.slice(0, SEARCH_RESULT_LIMIT),
			hasMore: allowed.length > SEARCH_RESULT_LIMIT,
		};
	}

	/**
	 * Purpose: Search matching messages within a single authorized Kanban session.
	 * Contract:
	 * - Inputs: Strict Remote request containing query, session ID, optional role, optional cursor, and cancellation signal.
	 * - Outputs: Up to 5 matching typed prompts or replies of that role, newest first, and a cursor when older ones exist.
	 * - Throws / Errors: Propagates cancellation and provider errors to the Gateway.
	 */
	async searchEvents(
		request: z.output<typeof searchEventsRequestSchema>,
		signal: AbortSignal,
	): Promise<z.output<typeof searchEventsResultSchema>> {
		signal.throwIfAborted();
		const resource = { kind: "session", id: request.sessionId } as const;
		if (!this.ctx.remoteAccess.allows(resource)) return { items: [] };
		const stored = await this.ctx.sessionPersistence.stat(request.sessionId, {
			signal,
		});
		const messages = await this.messages(
			request.sessionId,
			stored?.revision,
			signal,
		);
		signal.throwIfAborted();
		if (!this.ctx.remoteAccess.allows(resource)) return { items: [] };
		const found = [];
		for (const match of matching(messages, request.query, request.role)) {
			if (request.cursor !== undefined && match.seq >= request.cursor) continue;
			found.push(match);
			if (found.length > PER_SESSION_EVENT_LIMIT) break;
		}
		const items = found.slice(0, PER_SESSION_EVENT_LIMIT);
		return {
			items,
			...(found.length > items.length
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

	// edge case: cancelling a search discards the provider's unfinished index, so the first build gets no signal
	private async buildIndex(query: string, signal: AbortSignal): Promise<void> {
		this.index ??= this.ctx.sessionQuery
			.searchSessions({ query, limit: 1 })
			.catch((error: unknown) => {
				this.index = undefined;
				throw error;
			});
		await abortable(this.index, signal);
	}

	private async messages(
		id: SessionId,
		revision: SessionPersistenceRevision | undefined,
		signal: AbortSignal,
	): Promise<readonly Message[]> {
		const cached = this.cache.get(id);
		// edge case: a live session can be ahead of its stored revision
		if (
			cached !== undefined &&
			cached.revision === revision &&
			this.ctx.sessions.get(id) === undefined
		)
			return cached.messages;
		using observation = await this.ctx.sessionQuery.observeSession(id, {
			signal,
			projectionMode: "none",
		});
		const messages = conversationMessages(observation.events);
		if (observation.revision !== undefined)
			this.cache.set(id, { revision: observation.revision, messages });
		return messages;
	}
}
