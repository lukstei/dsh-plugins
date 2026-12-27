/**
 * Host implementation of `sessionRef.resolve`: searches conversational text in
 * the origin session and its handoff parent chain, filtered by session access.
 * Formatting the link and painting its match stay with the client plugin.
 */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import {
	isAppendSurfaceEvent,
	type SessionEvent,
	type SessionId,
	type SessionSeq,
} from "@deepseek-ai/dsh-session";
import { SessionQueryError } from "@deepseek-ai/dsh-session-query";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import { parentSessionId } from "@lukstei/dsh-util/parent-session";
import { findPhrase } from "@lukstei/dsh-util/phrase";
import {
	type ParsedResolveRequest,
	type ResolveHit,
	type ResolveRequest,
	type ResolveResult,
	type ResolveRole,
	resolveRequestSchema,
	sessionRefRemote,
} from "./remote.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		sessionRef: SessionRefService;
	}
}

const EXCERPT_LEAD = 80;
const EXCERPT_LENGTH = 240;
const SHORT_PREFIX_RE = /^(?:session-)?([0-9a-f]{8,})$/i;

const stripSessionPrefix = (id: string): string =>
	id.toLowerCase().replace(/^session-/, "");

interface Message {
	readonly seq: SessionSeq;
	readonly role: ResolveRole;
	readonly time: number;
	readonly text: string;
}

interface LogContent {
	readonly messages: readonly Message[];
	readonly parent: string | undefined;
}

const roleOf = (type: "user/message" | "assistant/message"): ResolveRole =>
	type === "user/message" ? "user" : "assistant";

const textOf = (
	blocks: readonly { readonly type: string; readonly text?: string }[],
): string =>
	blocks
		.flatMap((block) =>
			block.type === "text" && block.text !== undefined ? [block.text] : [],
		)
		.join("\n");

/** Human prompts and assistant replies in append order; replacement copies stay out. */
function conversationMessages(events: readonly SessionEvent[]): Message[] {
	return events.flatMap((event) => {
		if (!isAppendSurfaceEvent(event)) return [];
		if (event.type === "user/message") {
			if (event.data.source.kind !== "user") return [];
			return [
				{
					seq: event.seq,
					role: roleOf(event.type),
					time: event.time,
					text: textOf(event.data.content),
				},
			];
		}
		if (event.type === "assistant/message") {
			return [
				{
					seq: event.seq,
					role: roleOf(event.type),
					time: event.time,
					text: textOf(event.data.message.content),
				},
			];
		}
		return [];
	});
}

function snapMessage(
	messages: readonly Message[],
	targetSeq: number,
): Message | undefined {
	if (messages.length === 0) return undefined;
	let candidate = messages[0];
	for (const message of messages) {
		if (message.seq === targetSeq) return message;
		if (message.seq < targetSeq) {
			candidate = message;
			continue;
		}
		break;
	}
	return candidate;
}

function snippetFor(
	text: string,
	first: readonly [number, number] | undefined,
): string {
	const start = first === undefined ? 0 : first[0];
	const end = first === undefined ? 0 : first[1];
	const from = Math.max(0, start - EXCERPT_LEAD);
	// edge case: a phrase longer than the excerpt must stay whole, or it cannot be highlighted
	const to = Math.max(from + EXCERPT_LENGTH, end);
	return `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}

const emptyResult = (): ResolveResult => ({
	hits: [],
	hasMore: false,
	truncatedLineage: false,
});

export class SessionRefService extends TypertRemoteService {
	static inject = ["sessionQuery", "remoteAccess", "typert"] as const;

	constructor(ctx: Context) {
		super(ctx, "sessionRef", { namespace: "sessionRef" });
		ctx.effect(
			() =>
				ctx.typert.register({
					package: sessionRefRemote.package,
					face: "host",
					schemas: [],
					model: { services: [], events: [], objects: [] },
					invocations: sessionRefRemote.descriptors,
				}),
			"session-ref: remote",
		);
	}

	/**
	 * Resolve a phrase in the origin session and, in order, its handoff parents.
	 * @param request - validated query, optional role/beforeSeq filter and direct target hint.
	 * @param signal - cancellation for the lineage reads.
	 * @returns newest-first hits per session, then older parents by ascending depth.
	 */
	async resolve(
		request: ResolveRequest,
		signal: AbortSignal,
	): Promise<ResolveResult> {
		signal.throwIfAborted();
		// The Gateway parses before dispatch; direct callers get the same strict validation here.
		const parsed = resolveRequestSchema.parse(request);
		const origin = parsed.originSessionId;
		if (!this.allowed(origin)) return emptyResult();
		const query = parsed.query;
		if (
			parsed.targetSessionId !== undefined &&
			parsed.targetSeq !== undefined
		) {
			const prefixMatch = SHORT_PREFIX_RE.exec(parsed.targetSessionId);
			const targetSessionId =
				prefixMatch !== null
					? await this.resolveTargetPrefix(
							origin,
							prefixMatch[1].toLowerCase(),
							parsed.maxParents,
							signal,
						)
					: (parsed.targetSessionId as SessionId);
			const hit =
				targetSessionId === undefined
					? undefined
					: await this.targetHit(
							parsed,
							targetSessionId,
							parsed.targetSeq,
							signal,
						);
			if (hit !== undefined) {
				return { hits: [hit], hasMore: false, truncatedLineage: false };
			}
		}
		if (query === undefined) return emptyResult();
		return this.searchLineage(origin, query, parsed, signal);
	}

	private allowed(id: SessionId): boolean {
		return this.ctx.remoteAccess.allows({ kind: "session", id });
	}

	private async resolveTargetPrefix(
		origin: SessionId,
		prefix: string,
		maxParents: number,
		signal: AbortSignal,
	): Promise<SessionId | undefined> {
		const matches: SessionId[] = [];
		const visited = new Set<SessionId>([origin]);
		let currentId: SessionId | undefined = origin;
		let depth = 0;
		while (currentId !== undefined) {
			signal.throwIfAborted();
			if (depth > 0 && !this.allowed(currentId)) break;
			if (stripSessionPrefix(currentId).startsWith(prefix)) {
				matches.push(currentId);
				if (matches.length > 1) return undefined;
			}
			let content: LogContent;
			try {
				content = await this.contentOf(currentId, signal);
			} catch (error) {
				if (signal.aborted) throw error;
				if (depth === 0) throw error;
				break;
			}
			const rawParent = content.parent;
			if (rawParent === undefined) break;
			const parent = rawParent as SessionId;
			if (visited.has(parent) || depth >= maxParents || !this.allowed(parent)) {
				break;
			}
			visited.add(parent);
			currentId = parent;
			depth += 1;
		}
		return matches.length === 1 ? matches[0] : undefined;
	}

	private async targetHit(
		request: ParsedResolveRequest,
		targetSessionId: SessionId,
		targetSeq: number,
		signal: AbortSignal,
	): Promise<ResolveHit | undefined> {
		if (!this.allowed(targetSessionId)) return undefined;
		let content: LogContent;
		try {
			content = await this.contentOf(targetSessionId, signal);
		} catch (error) {
			if (signal.aborted) throw error;
			if (
				error instanceof SessionQueryError &&
				error.code === "SESSION_QUERY_SESSION_NOT_FOUND"
			) {
				return undefined;
			}
			throw error;
		}
		const message = snapMessage(content.messages, targetSeq);
		if (message === undefined) return undefined;
		if (request.role !== undefined && message.role !== request.role) {
			return undefined;
		}
		const first =
			request.query === undefined
				? undefined
				: findPhrase(message.text, request.query)[0];
		return {
			sessionId: targetSessionId,
			seq: message.seq,
			role: message.role,
			time: message.time,
			snippet: snippetFor(message.text, first),
		};
	}

	private async searchLineage(
		origin: SessionId,
		query: string,
		request: ParsedResolveRequest,
		signal: AbortSignal,
	): Promise<ResolveResult> {
		const hits: ResolveHit[] = [];
		let hasMore = false;
		let truncatedLineage = false;
		const visited = new Set<SessionId>([origin]);
		let currentId: SessionId | undefined = origin;
		let depth = 0;
		lineage: while (currentId !== undefined) {
			signal.throwIfAborted();
			if (depth > 0 && !this.allowed(currentId)) {
				truncatedLineage = true;
				break;
			}
			let content: LogContent;
			try {
				content = await this.contentOf(currentId, signal);
			} catch (error) {
				if (signal.aborted) throw error;
				if (depth === 0) throw error;
				truncatedLineage = true;
				break;
			}
			const sessionId = currentId;
			for (let index = content.messages.length - 1; index >= 0; index -= 1) {
				const message = content.messages[index];
				if (request.role !== undefined && message.role !== request.role) {
					continue;
				}
				if (
					depth === 0 &&
					request.beforeSeq !== undefined &&
					message.seq >= request.beforeSeq
				) {
					continue;
				}
				const [first] = findPhrase(message.text, query);
				if (first === undefined) continue;
				if (hits.length === request.limit) {
					hasMore = true;
					break lineage;
				}
				hits.push({
					sessionId,
					seq: message.seq,
					role: message.role,
					time: message.time,
					snippet: snippetFor(message.text, first),
				});
			}
			const rawParent = content.parent;
			if (rawParent === undefined) break;
			const parent = rawParent as SessionId;
			if (visited.has(parent)) {
				truncatedLineage = true;
				break;
			}
			if (depth >= request.maxParents) {
				truncatedLineage = true;
				break;
			}
			if (!this.allowed(parent)) {
				truncatedLineage = true;
				break;
			}
			visited.add(parent);
			currentId = parent;
			depth += 1;
		}
		return { hits, hasMore, truncatedLineage };
	}

	private async contentOf(
		id: SessionId,
		signal: AbortSignal,
	): Promise<LogContent> {
		// Caching is owned by sessionQuery.observeSession's bounded revision-keyed LRU.
		using observation = await this.ctx.sessionQuery.observeSession(id, {
			signal,
			projectionMode: "none",
		});
		const events = await observation.data.readEvents();
		return {
			messages: conversationMessages(events),
			parent: parentSessionId({ events }),
		};
	}
}
