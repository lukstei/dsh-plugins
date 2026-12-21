import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent, ModelSelection } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import type { SessionCreateValue } from "@deepseek-ai/dsh-api-session-controller";
import type {
	CommandId,
	CommandInvocation,
	CommandResult,
} from "@deepseek-ai/dsh-commands";
import type {} from "@deepseek-ai/dsh-host-webserver";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import type {} from "@deepseek-ai/dsh-session";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@deepseek-ai/dsh-session-projection";
import {
	type SessionLogSnapshot,
	SessionQueryError,
} from "@deepseek-ai/dsh-session-query";
import { truncateTitleUtf8 } from "@deepseek-ai/dsh-session-title";
import type {} from "@deepseek-ai/dsh-working-directory";
import type { Workspace } from "@deepseek-ai/dsh-workspace";
import Schema from "@deepseek-ai/schemastery";
import { scratchDirectory } from "@lukstei/dsh-scratch-dir";
import {
	carriedApprovalsArgs,
	TOOL_APPROVALS_RECORD,
} from "@lukstei/dsh-util/approvals";
import { commandRuns } from "@lukstei/dsh-util/folds";
import {
	GIT_REVIEW_RECORD,
	gitReviewArgs,
	gitReviewCommandId,
	gitReviewDoneText,
} from "@lukstei/dsh-util/hack/git-review-record";
import { appendPluginRecord } from "@lukstei/dsh-util/hack/plugin-record";
import { isRecord } from "@lukstei/dsh-util/json";
import { splitProviderModel } from "@lukstei/dsh-util/model-route";
import { buildHandoffArgs } from "@lukstei/dsh-util/sidecar/seed.ts";
import { SIDECAR_HANDOFF_COMMAND } from "@lukstei/dsh-util/sidecar/types.ts";
import { z } from "zod";
import {
	earlierHasWork,
	foldParent,
	gitReviewRuns,
	handoffInstruction,
	handoffSource,
	lastAssistantMessageText,
	NO_PARENT,
	type ParentState,
	type PreviousBrief,
	parentSessionId,
	parsePreviousBrief,
	renderCompactSession,
	renderHandoff,
	sessionGoal,
} from "./handoff.ts";
import { formatLaunchResult } from "./launch.ts";
import {
	CONFIG_GLOBAL,
	type LimitOverride,
	type LimitsConfig,
} from "./limits.ts";
import {
	PARENT_MESSAGE_COMMAND_ID,
	PARENT_MESSAGE_RECORD,
	parentMessageArgs,
} from "./parent-message.ts";

export const name = "session-handoff";
export const inject = [
	"commands",
	"sessionQuery",
	"workingDirectory",
	"sessionController",
	"sessionTitle",
	"workspaceRegistry",
	"llm",
	"sessionProjections",
];

const HANDOFF_FILE = "HANDOFF.md";
// edge case: numbering belongs to the session-controller's client face, whose
// `incrementedTitle` (DSH session-controller, `src/client/sessions/service.ts`)
// keeps the parentheses and the spacing it finds.
/** A title the fork numbering already applied, half-width, with its separator. */
const HALF_WIDTH_NUMBER = /^(.*?)( *)\((\d+)\)$/u;
/** The same in full-width parentheses, which stay full-width. */
const FULL_WIDTH_NUMBER = /^(.*?)( *)（(\d+)）$/u;

const tokens = (what: string) =>
	Schema.natural().description(`${what} (tokens).`);

const limitOverride: Schema<LimitOverride> = Schema.object({
	warmSoft: tokens("Warm cache: context size that shows the amber ring"),
	warmStrong: tokens("Warm cache: context size that shows the red ring"),
	coldSoft: tokens("Cold cache: context size that shows the amber ring"),
	coldStrong: tokens("Cold cache: context size that shows the red ring"),
	cacheTtlMs: Schema.natural().description(
		"Idle milliseconds after which the provider's prompt cache counts as cold.",
	),
});

/** Validated composition config: ring limits plus the byte cap of the title service. */
interface HandoffConfig extends LimitsConfig {
	/** Largest title the session-title service accepts; its own `maxTitleBytes`. */
	readonly titleMaxBytes: number;
}

export const Config: Schema<HandoffConfig> = Schema.object({
	defaults: limitOverride.description("Applies to every model."),
	providers: Schema.dict(limitOverride).description(
		"Per provider id; overrides `defaults`.",
	),
	models: Schema.dict(limitOverride).description(
		'Per "provider/model"; overrides `providers`.',
	),
	titleMaxBytes: Schema.natural()
		.min(8)
		.default(80)
		.description(
			"UTF-8 bytes the session-title service accepts; keep it equal to that service's `maxTitleBytes`. The cap must still hold the number marker.",
		),
});

export async function apply(
	ctx: Context,
	config: HandoffConfig,
): Promise<void> {
	const parentHandle = await ctx.sessionProjections.register<
		"handoffParent",
		ParentState
	>({
		key: "handoffParent",
		stateSchema: z.object({
			settled: z.boolean(),
			parent: z.string().nullable(),
		}),
		init: () => NO_PARENT,
		apply: foldParent,
		wire: {
			viewSchema: z.custom<SessionId | null>(
				(value) => value === null || typeof value === "string",
			),
			// type-safe: the id was written from a host session id
			view: (state) => state.parent as SessionId | null,
		},
		stateVersion: 1,
	});
	ctx.effect(() => () => parentHandle.dispose());
	ctx.on("webserver/index-inject", (table) => {
		table.push({ kind: "global", name: CONFIG_GLOBAL, value: config });
	});
	ctx.commands.register({
		name: "handoff",
		description:
			"Hand this session off to a new one (bare: pick the model from a list)",
		// edge case: without a declared input the client sends the raw line to the
		// model as a prompt and this handler never runs.
		input: { hint: "[provider/model]" },
		handler: (invocation: CommandInvocation): Promise<CommandResult> =>
			handoff(ctx, invocation, config),
	});
}

/**
 * Split `provider/model` at the first slash: provider ids have none, model ids may.
 * @internal exported for the unit test only.
 */
export function parseModelArg(raw: string): ModelSelection | undefined {
	return splitProviderModel(raw.trim());
}

/**
 * Check the route against the registered providers and the provider's own model
 * resolution, the same check subagent routes get, so a typo fails here and not
 * on the new session's first turn.
 * @returns an error text, or `undefined` when the route resolves.
 */
async function modelError(
	ctx: Context,
	model: ModelSelection,
	signal: AbortSignal,
): Promise<string | undefined> {
	try {
		const providers = ctx.llm.listProviders();
		if (!providers.some((provider) => provider.id === model.provider)) {
			const available = providers.map((provider) => provider.id).join(", ");
			return `LLM provider '${model.provider}' is not registered; available providers: ${available || "(none)"}`;
		}
		await ctx.llm.resolveCallConfig(
			{ provider: model.provider, model: model.model },
			signal,
		);
		return undefined;
	} catch (error: unknown) {
		return error instanceof Error ? error.message : String(error);
	}
}

async function handoff(
	ctx: Context,
	invocation: CommandInvocation,
	config: HandoffConfig,
): Promise<CommandResult> {
	const raw = invocation.rawInput.trim();
	// edge case: no argument keeps the source's own model, the ring's path.
	let model: ModelSelection | undefined;
	if (raw !== "") {
		model = parseModelArg(raw);
		if (model === undefined) {
			return {
				kind: "error",
				text: `Expected "<provider>/<model>", got "${raw}"; run bare /handoff to pick one.`,
			};
		}
		const invalid = await modelError(ctx, model, invocation.signal);
		if (invalid !== undefined) return { kind: "error", text: invalid };
	}
	const agent = invocation.agent;
	const targetId = agent.session.id;

	try {
		const snapshot = await ctx.sessionQuery.readSession(targetId);
		const currentCwd = ctx.workingDirectory.get(agent.session);
		const history = await readChain(
			ctx,
			snapshot,
			currentCwd,
			invocation.signal,
		);
		const rendered = renderHandoff({
			current: snapshot,
			currentCwd,
			earlier: history.earlier,
			goal: history.goal,
			sessionCount: history.sessionCount,
		});
		if (rendered.turns === 0 && !earlierHasWork(history.earlier)) {
			return {
				kind: "error",
				text: "This session has no turns to hand off.",
			};
		}
		const created = await createBeside(
			ctx,
			agent,
			targetId,
			rendered.markdown,
			snapshot,
			invocation.signal,
			model,
			config.titleMaxBytes,
		);
		return {
			kind: "success",
			text: formatLaunchResult(created.sessionId),
		};
	} catch (error: unknown) {
		return {
			kind: "error",
			text: `Handoff failed: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
}

interface EarlierHistory {
	/** Rendered compact blocks for every ancestor, oldest first; empty when none. */
	readonly earlier: string;
	readonly goal: string;
	readonly sessionCount: number;
}

function isSessionNotFound(error: unknown): boolean {
	return (
		error instanceof SessionQueryError &&
		error.code === "SESSION_QUERY_SESSION_NOT_FOUND"
	);
}

async function readPresentSession(
	ctx: Context,
	id: SessionId,
): Promise<SessionLogSnapshot | undefined> {
	try {
		return await ctx.sessionQuery.readSession(id);
	} catch (error: unknown) {
		if (isSessionNotFound(error)) return undefined;
		throw error;
	}
}

/** Fallback: walk every parent by log read, oldest ancestor first. */
async function readAncestors(
	ctx: Context,
	snapshot: SessionLogSnapshot,
	parent: string,
	signal: AbortSignal,
): Promise<SessionLogSnapshot[]> {
	const ancestors: SessionLogSnapshot[] = [];
	const seen = new Set([String(snapshot.session.id)]);
	let next: string | undefined = parent;
	while (next !== undefined && !seen.has(next)) {
		signal.throwIfAborted();
		seen.add(next);
		// type-safe: the parent id comes from the session's typed handoff source
		const id = next as SessionId;
		const ancestor = await readPresentSession(ctx, id);
		if (ancestor === undefined) break;
		ancestors.unshift(ancestor);
		next = parentSessionId(ancestor);
	}
	return ancestors;
}

function countSessionBlocks(earlier: string): number {
	return earlier.match(/^### Session `/gm)?.length ?? 0;
}

async function readPreviousBrief(file: string): Promise<string | undefined> {
	try {
		return await readFile(file, "utf8");
	} catch {
		// edge case: the cached brief is optional; any read failure falls back to the ancestor walk
		return undefined;
	}
}

/**
 * The earlier sessions of the brief: copied from the handed-off session's own
 * previous brief when usable (only the parent is read), otherwise rebuilt by
 * reading the ancestors.
 */
async function readChain(
	ctx: Context,
	snapshot: SessionLogSnapshot,
	currentCwd: string,
	signal: AbortSignal,
): Promise<EarlierHistory> {
	const parent = parentSessionId(snapshot);
	if (parent === undefined) {
		return {
			earlier: "",
			goal: sessionGoal(snapshot),
			sessionCount: 1,
		};
	}
	const sessionId = String(snapshot.session.id);
	const briefCwds = [snapshot.session.cwd, currentCwd].filter(
		(cwd): cwd is string => cwd !== undefined,
	);
	const briefDirs = [...new Set(briefCwds)]
		.map((cwd) => scratchDirectory(cwd, sessionId))
		.filter((dir): dir is string => dir !== undefined);
	let parsed: PreviousBrief | undefined;
	for (const dir of briefDirs) {
		const previous = await readPreviousBrief(path.join(dir, HANDOFF_FILE));
		parsed = previous === undefined ? undefined : parsePreviousBrief(previous);
		if (parsed !== undefined) break;
	}
	if (parsed !== undefined) {
		signal.throwIfAborted();
		// type-safe: the parent id comes from the session's typed handoff source
		const parentSnapshot = await readPresentSession(ctx, parent as SessionId);
		const earlierParts = [parsed.earlier];
		if (parentSnapshot !== undefined) {
			earlierParts.push(renderCompactSession(parentSnapshot, currentCwd));
		}
		const earlier = earlierParts.filter((part) => part !== "").join("\n\n");
		return {
			earlier,
			goal: parsed.goal,
			sessionCount: countSessionBlocks(earlier) + 1,
		};
	}
	const ancestors = await readAncestors(ctx, snapshot, parent, signal);
	const earlier = ancestors
		.map((ancestor) => renderCompactSession(ancestor, currentCwd))
		.join("\n\n");
	return {
		earlier,
		goal:
			ancestors.length === 0
				? sessionGoal(snapshot)
				: sessionGoal(ancestors[0]),
		sessionCount: ancestors.length + 1,
	};
}

/**
 * Write the brief into the agent's own scratch directory and queue the follow-up
 * turn that tells it to read that file.
 * @param ctx - Host context.
 * @param agent - Agent that receives the brief and the follow-up.
 * @param parentId - Durable id of the source session this handoff came from.
 * @param markdown - Rendered brief.
 * @returns absolute path of the written brief.
 */
async function deliver(
	ctx: Context,
	agent: Agent,
	parentId: string,
	markdown: string,
): Promise<string> {
	const dir = scratchDirectory(
		ctx.workingDirectory.get(agent.session),
		String(agent.session.id),
	);
	if (dir === undefined) {
		throw new Error(
			`Unsafe session id "${String(agent.session.id)}"; no handoff written.`,
		);
	}
	await mkdir(dir, { recursive: true });
	const file = path.join(dir, HANDOFF_FILE);
	await writeFile(file, markdown, "utf8");
	agent.followup(
		createUserMessage({
			content: [
				{
					type: "text",
					text: handoffInstruction(file),
				},
			],
			source: handoffSource(parentId),
		}),
	);
	return file;
}

function workspaceOf(
	ctx: Context,
	sessionId: SessionId,
): Workspace | undefined {
	for (const workspace of ctx.workspaceRegistry.list()) {
		if (workspace.sessionIds.includes(sessionId)) return workspace;
	}
	return undefined;
}

function kanbanLinkArgs(snapshot: SessionLogSnapshot): string[] {
	const all: string[] = [];
	for (const run of commandRuns(snapshot.events, "kanban")) {
		if (!isRecord(run.payload) || run.payload.action !== "add-link") continue;
		// edge case: older logs hold parent links, which the Parent button replaced
		if (
			typeof run.payload.label === "string" &&
			run.payload.label.startsWith("Resumed from session ")
		)
			continue;
		all.push(run.args);
	}
	return all;
}

/**
 * Number the handed-off session the way a fork numbers its child: a title
 * without a trailing number becomes `<title> (1)`, a numbered one gets the next
 * number, and full-width parentheses stay full-width.
 * @param title - Source session's title.
 * @param maxBytes - Largest title the session-title service accepts.
 * @returns the numbered title within `maxBytes`.
 * @internal exported for the unit test only.
 */
export function numberedTitle(title: string, maxBytes: number): string {
	const halfWidth = HALF_WIDTH_NUMBER.exec(title);
	const fullWidth = halfWidth === null ? FULL_WIDTH_NUMBER.exec(title) : null;
	const match = halfWidth === null ? fullWidth : halfWidth;
	const separator = match === null ? " " : match[2];
	const next = match === null ? 1n : BigInt(match[3]) + 1n;
	const marker =
		fullWidth === null ? `${separator}(${next})` : `${separator}（${next}）`;
	const base = match === null ? title : match[1];
	// edge case: the service cuts titles from the end, so the base gives up the
	// marker's bytes instead of the marker itself disappearing.
	const room = maxBytes - Buffer.byteLength(marker);
	// edge case: a cap too small for the marker leaves the title unnumbered rather
	// than throwing after the new session already exists.
	if (room < 1) return truncateTitleUtf8(title, maxBytes);
	return `${truncateTitleUtf8(base, room).trimEnd()}${marker}`;
}

/**
 * Create the resumed session beside this one: same workspace, same preset, the
 * source's model or the given one, the brief in its own scratch directory, and one follow-up turn that
 * tells it to read that brief.
 * @param ctx - Host context.
 * @param source - Session the command runs in.
 * @param targetId - Durable id of the handed-off session.
 * @param markdown - Rendered brief.
 * @param snapshot - Source session log, the origin of the kanban links to copy.
 * @param signal - Cancellation signal of the invoking command.
 * @param model - Model the new session starts on; the source's own when absent.
 * @param titleMaxBytes - Largest title the session-title service accepts.
 * @returns the created session identity.
 */
async function createBeside(
	ctx: Context,
	source: Agent,
	targetId: string,
	markdown: string,
	snapshot: SessionLogSnapshot,
	signal: AbortSignal,
	model: ModelSelection | undefined,
	titleMaxBytes: number,
): Promise<SessionCreateValue> {
	const selection = model === undefined ? source.model.current() : model;
	const agentPreset =
		ctx.sessionProjections.getProjections(source.session, ["agentPreset"])
			.values.agentPreset ?? source.session.header.agentPreset;
	// edge case: a session created by cwd alone is attached to no workspace, so it
	// would stay out of the sidebar tree until the next Host start.
	const workspace = workspaceOf(ctx, source.session.id);
	signal.throwIfAborted();
	const created = await ctx.sessionController.create(
		workspace === undefined
			? { cwd: ctx.workingDirectory.get(source.session), agentPreset }
			: { workspaceId: workspace.id, agentPreset },
	);
	try {
		await prepare(
			ctx,
			source,
			created.sessionId,
			targetId,
			markdown,
			snapshot,
			signal,
			selection,
			titleMaxBytes,
		);
	} catch (error: unknown) {
		// edge case: the host's New Session reuses blank sessions, so a half set up
		// one would come back with this handoff's title and links; archived blanks
		// are not reused.
		try {
			await ctx.workspaceRegistry.archiveSession(created.sessionId);
		} catch (cleanupError: unknown) {
			ctx
				.logger("session-handoff")
				.warn(
					`could not archive the unfinished session ${created.sessionId}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
				);
		}
		throw error;
	}
	return created;
}

/** Title, board marker, links, brief and first turn of the freshly created session. */
async function prepare(
	ctx: Context,
	source: Agent,
	sessionId: SessionId,
	targetId: string,
	markdown: string,
	snapshot: SessionLogSnapshot,
	signal: AbortSignal,
	selection: ModelSelection | undefined,
	titleMaxBytes: number,
): Promise<void> {
	const resolved = await ctx.sessionController.resolveAgent(sessionId);
	if ("error" in resolved) throw new Error(resolved.error.message);

	const agent = resolved.agent;
	// edge case: the fresh agent would otherwise start on the deployment default,
	// so the caller's selection is recorded before its first turn.
	if (selection !== undefined) agent.model.select(selection);

	// edge case: left to itself the session is titled from the first message it
	// receives, which is the handoff instruction, so every handoff reads "Handoff
	// brief"; a user title pins the derived one against automatic generation. The
	// number keeps the old and the new session apart, the way a fork numbers its
	// child, and the source keeps its own title.
	const sourceTitle = ctx.sessionTitle.get(source.session);
	ctx.sessionTitle.rename(
		agent.session,
		sourceTitle === undefined
			? `Handoff ${targetId}`
			: numberedTitle(sourceTitle.title, titleMaxBytes),
	);

	// edge case: a session the controller creates carries no kanban marker, so the
	// board would never list it; this is the init kanban's own client sends.
	await ctx.commands.execute(
		agent,
		`/kanban ${JSON.stringify({ action: "init", createdAt: Date.now() })}`,
		[],
		signal,
	);

	// Replaying the source's add-link commands in order reproduces its link set,
	// since the kanban fold dedupes by url.
	for (const args of kanbanLinkArgs(snapshot)) {
		await ctx.commands.execute(agent, `/kanban ${args}`, [], signal);
	}

	// The review plugin renders a card from the `git-review` command run alone, so
	// copying the runs reproduces the source's cards; without that plugin they are inert.
	// edge case: the client's conversation node rejects a card whose turn has not
	// started, so the runs are appended at the first pre-step, after `turn/start`.
	const reviews = gitReviewRuns(snapshot);
	const sourceId = String(snapshot.session.id);
	let stopReplay: (() => Promise<void>) | undefined;
	try {
		if (reviews.length > 0) {
			// The listener belongs to the plugin fiber, so an abandoned handoff that never
			// reaches a step releases it on unload instead of retaining the agent and snapshot.
			stopReplay = ctx.effect(() =>
				ctx.on("agent/pre-step", async (input, next) => {
					if (input.agent !== agent) return next();
					if (stopReplay !== undefined) await stopReplay();
					for (const { callId, scope, turn, origin } of reviews) {
						appendPluginRecord(agent.session, {
							name: GIT_REVIEW_RECORD,
							// The card belongs to the new session's turn, so it draws where the
							// transcript starts; its source stays as metadata for the Sidecar,
							// which places its row at the turn the commit was presented on.
							args: gitReviewArgs(
								input.turn,
								callId,
								scope,
								origin ?? { session: sourceId, turn },
							),
							commandId: gitReviewCommandId(callId),
							done: {
								kind: "success",
								text: gitReviewDoneText(scope),
							},
						});
					}
					return next();
				}),
			);
		}

		const carriedApprovals = carriedApprovalsArgs(
			snapshot.events,
			snapshot.inheritedEventCount,
			sourceId,
		);
		if (carriedApprovals !== undefined) {
			appendPluginRecord(agent.session, {
				name: TOOL_APPROVALS_RECORD,
				args: carriedApprovals,
				done: { kind: "success", text: "Tool approvals carried over" },
			});
		}

		// The sidecar card follows the session; the seed also marks this first turn as the brief
		// turn, which the sidecar never summarizes. Without the sidecar plugin the record is inert.
		appendPluginRecord(agent.session, {
			name: SIDECAR_HANDOFF_COMMAND,
			// edge case: the builder always yields JSON text; the fallback keeps the
			// empty-card seed an explicit "null" instead of an omitted `args`.
			args: buildHandoffArgs(snapshot) ?? "null",
			commandId: `sidecar-handoff-${randomUUID()}` as CommandId,
			done: { kind: "success", text: "Sidecar card carried over" },
		});

		// The parent's last reply stays display-only metadata: the client renders it as a
		// card, while the model sees none of it beyond what the brief already quotes.
		const parentMessage = lastAssistantMessageText(snapshot);
		if (parentMessage !== undefined) {
			appendPluginRecord(agent.session, {
				name: PARENT_MESSAGE_RECORD,
				args: parentMessageArgs(parentMessage),
				commandId: PARENT_MESSAGE_COMMAND_ID,
				done: { kind: "success", text: "Parent message carried over" },
			});
		}

		await deliver(ctx, agent, targetId, markdown);
	} catch (error) {
		if (stopReplay !== undefined) await stopReplay();
		throw error;
	}
}
