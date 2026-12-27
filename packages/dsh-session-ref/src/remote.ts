/** Shared strict Remote contract for resolving a `dsh://ref` reference across session and handoff parents. */
import {
	createTypertRemoteInfo,
	type RemoteResult,
} from "@deepseek-ai/dsh-typert-protocol";
import { sessionIdSchema } from "@lukstei/dsh-util/hack/session-id-schema";
import { z } from "zod";

export const DEFAULT_RESOLVE_LIMIT = 50;
export const MAX_RESOLVE_LIMIT = 100;
export const DEFAULT_MAX_PARENTS = 10;
export const MAX_MAX_PARENTS = 20;

const seqSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const nonNegativeIntSchema = z.number().int().min(0);
const roleSchema = z.enum(["user", "assistant"]);
const sessionPrefixSchema = z
	.string()
	.trim()
	.regex(/^(?:session-)?[0-9a-f]{8,}$/i);
const targetSessionRefSchema = z.union([sessionIdSchema, sessionPrefixSchema]);

/** Roles whose messages a reference link can match. */
export type ResolveRole = z.infer<typeof roleSchema>;

export const resolveRequestSchema = z
	.strictObject({
		originSessionId: sessionIdSchema,
		beforeSeq: seqSchema.optional(),
		query: z.string().trim().min(1).optional(),
		role: roleSchema.optional(),
		targetSessionId: targetSessionRefSchema.optional(),
		targetSeq: seqSchema.optional(),
		limit: z
			.number()
			.int()
			.min(1)
			.max(MAX_RESOLVE_LIMIT)
			.default(DEFAULT_RESOLVE_LIMIT),
		maxParents: nonNegativeIntSchema
			.max(MAX_MAX_PARENTS)
			.default(DEFAULT_MAX_PARENTS),
	})
	.superRefine((request, context) => {
		const hasTargetSession = request.targetSessionId !== undefined;
		const hasTargetSeq = request.targetSeq !== undefined;
		if (hasTargetSession !== hasTargetSeq) {
			context.addIssue({
				code: "custom",
				message: "targetSessionId and targetSeq must be provided together",
				path: ["targetSessionId"],
			});
		}
		if (request.query === undefined && !(hasTargetSession && hasTargetSeq)) {
			context.addIssue({
				code: "custom",
				message: "query or a direct target is required",
				path: ["query"],
			});
		}
	});

export const resolveHitSchema = z.strictObject({
	sessionId: sessionIdSchema,
	seq: seqSchema,
	role: roleSchema,
	time: z.number(),
	snippet: z.string(),
});

export const resolveResultSchema = z.strictObject({
	hits: z.array(resolveHitSchema),
	hasMore: z.boolean(),
	truncatedLineage: z.boolean(),
});

/** Validated wire input of `sessionRef.resolve`. */
export type ResolveRequest = z.input<typeof resolveRequestSchema>;
/** Parsed input of `sessionRef.resolve`, with defaults applied. */
export type ParsedResolveRequest = z.output<typeof resolveRequestSchema>;
/** One resolved reference hit. */
export type ResolveHit = z.output<typeof resolveHitSchema>;
/** Result of `sessionRef.resolve`. */
export type ResolveResult = z.output<typeof resolveResultSchema>;

const requestCodec = {
	mode: "strict",
	typeSymbol: "dsh-session-ref#resolveRequest",
	create: () => resolveRequestSchema,
} as const;

export const sessionRefRemote = createTypertRemoteInfo(
	{
		package: "dsh-session-ref",
		methods: {
			"sessionRef/resolve": {
				service: "sessionRef",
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
					typeSymbol: "dsh-session-ref#resolveResult",
					create: () => resolveResultSchema,
				},
			},
		},
	},
	z,
);

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteNamespaceMap {
		sessionRef: {
			resolve(
				request: ResolveRequest,
				signal: AbortSignal,
			): Promise<RemoteResult<ResolveResult>>;
		};
	}
}
