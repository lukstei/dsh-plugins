/** Shared strict Remote contract for scoped Kanban content search and status filling. */
import {
	createTypertRemoteInfo,
	type RemoteResult,
} from "@deepseek-ai/dsh-typert-protocol";
import { sessionIdSchema } from "@lukstei/dsh-util/hack/session-id-schema";
import { z } from "zod";

export const SEARCH_RESULT_LIMIT = 50;
export const PER_SESSION_EVENT_LIMIT = 5;

const searchRoleSchema = z.enum(["user", "assistant"]);

export type KanbanSearchRole = z.infer<typeof searchRoleSchema>;

export const highlightSpanSchema = z.strictObject({
	start: z.number().int().nonnegative(),
	end: z.number().int().nonnegative(),
});

export type KanbanHighlightSpan = z.infer<typeof highlightSpanSchema>;

export const searchRequestSchema = z.strictObject({
	query: z.string().trim().min(1),
	sessionIds: z.array(sessionIdSchema),
	role: searchRoleSchema.optional(),
	continuation: z.literal(true).optional(),
});

const searchProgressSchema = z.strictObject({
	state: z.enum(["indexing", "settled", "failed"]),
});

export const searchResultSchema = z.discriminatedUnion("complete", [
	z.strictObject({
		complete: z.literal(true),
		items: z.array(
			z.strictObject({
				sessionId: sessionIdSchema,
				snippet: z.string(),
				highlights: z.array(highlightSpanSchema),
			}),
		),
		hasMore: z.boolean(),
	}),
	z.strictObject({
		complete: z.literal(false),
		items: z.tuple([]),
		hasMore: z.literal(false),
		progress: searchProgressSchema.optional(),
	}),
]);

export const searchEventsRequestSchema = z.strictObject({
	query: z.string().trim().min(1),
	sessionId: sessionIdSchema,
	role: searchRoleSchema.optional(),
	// edge case: matches are listed newest first, so the cursor is the last sequence already returned
	cursor: z.number().int().nonnegative().optional(),
});

export const searchEventsResultSchema = z.discriminatedUnion("complete", [
	z.strictObject({
		complete: z.literal(true),
		items: z.array(
			z.strictObject({
				seq: z.number().int().nonnegative(),
				type: z.enum(["user/message", "assistant/message"]),
				time: z.number(),
				snippet: z.string(),
				highlights: z.array(highlightSpanSchema),
			}),
		),
		nextCursor: z.number().int().nonnegative().optional(),
	}),
	z.strictObject({
		complete: z.literal(false),
		items: z.tuple([]),
	}),
]);

export const fillStatusRequestSchema = z.strictObject({
	sessionIds: z.array(sessionIdSchema),
});

export const fillStatusResultSchema = z.strictObject({
	failed: z.array(sessionIdSchema),
});

const fillStatusRequestCodec = {
	mode: "strict",
	typeSymbol: "dsh-client-kanban#fillStatusRequest",
	create: () => fillStatusRequestSchema,
} as const;

const requestCodec = {
	mode: "strict",
	typeSymbol: "dsh-client-kanban#searchRequest",
	create: () => searchRequestSchema,
} as const;

const eventsRequestCodec = {
	mode: "strict",
	typeSymbol: "dsh-client-kanban#searchEventsRequest",
	create: () => searchEventsRequestSchema,
} as const;

// smell: monorepo-only generator; generate this contract when standalone generation is supported
export const searchRemote = createTypertRemoteInfo(
	{
		package: "dsh-client-kanban",
		methods: {
			"kanban/search": {
				service: "kanbanSearch",
				invocation: { kind: "direct" },
				parameters: [
					{
						name: "request",
						source: "json",
						codec: requestCodec,
						strictCodec: requestCodec,
					},
				],
				cancellation: { parameter: "signal" },
				result: {
					mode: "strict",
					typeSymbol: "dsh-client-kanban#searchResult",
					create: () => searchResultSchema,
				},
			},
			"kanban/fillStatus": {
				service: "kanbanSearch",
				invocation: { kind: "direct" },
				parameters: [
					{
						name: "request",
						source: "json",
						codec: fillStatusRequestCodec,
						strictCodec: fillStatusRequestCodec,
					},
				],
				cancellation: { parameter: "signal" },
				result: {
					mode: "strict",
					typeSymbol: "dsh-client-kanban#fillStatusResult",
					create: () => fillStatusResultSchema,
				},
			},
			"kanban/searchEvents": {
				service: "kanbanSearch",
				invocation: { kind: "direct" },
				parameters: [
					{
						name: "request",
						source: "json",
						codec: eventsRequestCodec,
						strictCodec: eventsRequestCodec,
					},
				],
				cancellation: { parameter: "signal" },
				result: {
					mode: "strict",
					typeSymbol: "dsh-client-kanban#searchEventsResult",
					create: () => searchEventsResultSchema,
				},
			},
		},
	},
	z,
);

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteNamespaceMap {
		kanban: {
			search(
				request: z.input<typeof searchRequestSchema>,
				signal: AbortSignal,
			): Promise<RemoteResult<z.output<typeof searchResultSchema>>>;
			fillStatus(
				request: z.input<typeof fillStatusRequestSchema>,
				signal: AbortSignal,
			): Promise<RemoteResult<z.output<typeof fillStatusResultSchema>>>;
			searchEvents(
				request: z.input<typeof searchEventsRequestSchema>,
				signal: AbortSignal,
			): Promise<RemoteResult<z.output<typeof searchEventsResultSchema>>>;
		};
	}
}
