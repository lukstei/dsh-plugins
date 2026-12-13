/**
 * Purpose: Host entrypoint of the sidecar: the `sidecar` session projection and the runner that keeps its card current.
 * Contract: The runner only ever appends `command/run` + `command/done` records; the projection is the single source of the card.
 */
import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import type { CommandId } from "@deepseek-ai/dsh-commands";
import type {} from "@deepseek-ai/dsh-llm";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@deepseek-ai/dsh-session-projection";
import type { SessionTitleSnapshot } from "@deepseek-ai/dsh-session-title";
import type {} from "@deepseek-ai/dsh-working-directory";
import Schema from "@deepseek-ai/schemastery";
import { appendPluginRecord } from "@lukstei/dsh-util/hack/plugin-record";
import { splitProviderModel } from "@lukstei/dsh-util/model-route";
import {
	foldSidecarEvent,
	initialSidecarState,
} from "@lukstei/dsh-util/sidecar/state.ts";
import {
	type Exchange,
	SIDECAR_COMMAND,
	type SidecarPatch,
	type SidecarState,
	sidecarStateSchema,
} from "@lukstei/dsh-util/sidecar/types.ts";
import {
	assertExcludeValid,
	type ExcludeConfig,
	isSessionExcluded,
	sidecarView,
	sidecarViewSchema,
} from "./exclude.ts";
import {
	type ModelRoute,
	type RequestPatchInput,
	requestPatch,
	type UpdateMode,
} from "./update.ts";

export const name = "sidecar";
export const inject = [
	"llm",
	"sessionProjections",
	"sessionTitle",
	"workingDirectory",
] as const;

/** End-to-end budget of one update call. */
const RUN_TIMEOUT_MS = 30_000;

export interface Config {
	/** `"provider/model"` that receives session text. Unset: the plugin logs one warning and stays idle. */
	model?: string;
	/** Sessions that never send text to the model. */
	/** Set the session title from the first goal and updates when that goal is renamed. */
	sessionTitle: boolean;
	exclude: {
		providers: string[];
		models: string[];
		workspaces: string[];
	};
}

export const Config: Schema<Config> = Schema.object({
	model: Schema.string().description(
		'"provider/model" that receives session text. Unset: the plugin logs one warning and stays idle.',
	),
	sessionTitle: Schema.boolean()
		.default(true)
		.description("Set the session title from the first goal and its renames."),
	exclude: Schema.object({
		providers: Schema.array(Schema.string())
			.default([])
			.description("Provider ids whose sessions are never summarized."),
		models: Schema.array(Schema.string())
			.default([])
			.description('"provider/model" routes that are never summarized.'),
		workspaces: Schema.array(Schema.string())
			.default([])
			.description(
				"Directories whose sessions are never summarized; `~` expands to the home directory and subfolders count.",
			),
	}).description("Sessions that never send text to the model."),
});

/**
 * Register the projection and start the runner.
 * @param ctx - context with `llm`, `sessionProjections`, `sessionTitle`, and `workingDirectory`.
 * @param config - model route plus exclusions.
 * @throws when the configured model names an ACP provider or is malformed.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
	const log = ctx.logger("sidecar");
	const route = resolveModel(config.model);
	assertExcludeValid(config.exclude);

	const projection = await ctx.sessionProjections.register<
		"sidecar",
		SidecarState
	>({
		key: "sidecar",
		stateSchema: sidecarStateSchema,
		init: (header) => ({
			...initialSidecarState(header),
			...(header.origin === undefined ? {} : { sourceExcluded: true }),
		}),
		apply: (state, event) =>
			event.type === "workspace-root/change"
				? { ...state, currentCwd: event.data.cwd }
				: foldSidecarEvent(state, event),
		wire: {
			viewSchema: sidecarViewSchema,
			summary: false,
			view: (state) =>
				sidecarView(state, config.exclude, undefined, route !== undefined),
		},
		stateVersion: 6,
	});
	ctx.effect(() => () => {
		projection.dispose();
	});

	if (route === undefined) {
		log.warn("no model configured; the sidecar updater stays idle");
		return;
	}

	const runner = new SidecarRunner({
		route,
		exclude: config.exclude,
		stateOf: (session) => projection.stateOf(session),
		cwdOf: (session) => ctx.workingDirectory.get(session),
		update: (input) => requestPatch(ctx, input),
		write: appendPatch,
		warn: (message) => log.warn(message),
		...(config.sessionTitle ? { title: ctx.sessionTitle } : {}),
	});
	ctx.effect(() => () => runner.dispose());
	ctx.on("session/event", (session, event) => {
		if (shouldTrigger(session, event) === null) return;
		// The loop may append a changed request header in the same step after the human message.
		setImmediate(() => runner.trigger(session, event));
	});
}

/**
 * Parse the configured `"provider/model"`.
 * @param model - configured route, or undefined when none is set.
 * @returns the split route, or undefined when the plugin should stay idle.
 * @throws when the route is malformed or uses an ACP provider.
 */
export function resolveModel(
	model: string | undefined,
): ModelRoute | undefined {
	if (model === undefined || model === "") return undefined;
	const route = splitProviderModel(model);
	if (route === undefined) {
		throw new Error(`sidecar: model "${model}" must be "<provider>/<model>"`);
	}
	if (route.provider.startsWith("acp-")) {
		throw new Error(
			`sidecar: model "${model}" uses ACP provider "${route.provider}", which would start an agent process per update; configure a plain LLM model`,
		);
	}
	return route;
}

/**
 * Which update one committed event starts, if any.
 * @param session - session that owns the event.
 * @param event - committed event.
 * @returns the trigger for a human message or a completed turn end, null for everything else,
 * including a turn that stopped, was blocked or failed and so has no delivery to summarize.
 */
export function shouldTrigger(
	session: Session,
	event: SessionEvent,
): UpdateMode | null {
	if (session.header.origin !== undefined) return null;
	if (event.type === "turn/end")
		return event.data.reason.kind === "completed" ? "turn-end" : null;
	return event.type === "user/message" && event.data.source.kind === "user"
		? "instruction"
		: null;
}

/**
 * Persist one card patch as the sidecar command pair.
 * @param session - session whose card changed.
 * @param patch - changed fields.
 */
export function appendPatch(session: Session, patch: SidecarPatch): void {
	appendPluginRecord(session, {
		name: SIDECAR_COMMAND,
		args: JSON.stringify(patch),
		commandId: `sidecar-${randomUUID()}` as CommandId,
		done: { kind: "success", text: "Sidecar card updated" },
	});
}

/** What the runner reads from the plugin around the model call. */
export interface SessionTitleApi {
	readonly get: (session: Session) => SessionTitleSnapshot | undefined;
	readonly rename: (session: Session, title: string) => SessionTitleSnapshot;
}

export interface SidecarRunnerDeps {
	readonly route: ModelRoute;
	readonly exclude: ExcludeConfig;
	readonly stateOf: (session: Session) => SidecarState;
	readonly cwdOf: (session: Session) => string;
	readonly update: (input: RequestPatchInput) => Promise<SidecarPatch>;
	readonly write: (session: Session, patch: SidecarPatch) => void;
	readonly warn: (message: string) => void;
	readonly title?: SessionTitleApi;
}

interface UpdateTarget {
	readonly mode: UpdateMode;
	readonly exchange: RequestPatchInput["target"];
	readonly revision: number;
}

interface SessionRun {
	readonly pending: UpdateTarget[];
}

/**
 * One update call in flight per session; triggers during a call coalesce into one re-run.
 */
export class SidecarRunner {
	private readonly runs = new Map<SessionId, SessionRun>();
	private readonly disposal = new AbortController();

	constructor(private readonly deps: SidecarRunnerDeps) {}

	/** Queue the exchange the event belongs to after checking exclusions against the committed session. */
	trigger(session: Session, event: SessionEvent): void {
		const mode = shouldTrigger(session, event);
		if (mode === null || this.disposal.signal.aborted) return;
		try {
			const state = this.deps.stateOf(session);
			if (isSessionExcluded(state, this.deps.cwdOf(session), this.deps.exclude))
				return;
			const exchange = this.boundExchange(state, event);
			if (exchange?.revision === undefined) return;
			const { turn, revision } = exchange;
			const target: UpdateTarget = {
				mode,
				exchange,
				revision,
			};
			const live = state.exchanges.findLast(({ user }) => user.length > 0);
			const marked = live?.turn === turn && live.revision === revision;
			// The marker names the turn whose request is being written. A late outcome for a
			// finished turn must not clear the loading state of the turn that replaced it.
			if (marked && state.pendingRequest?.revision !== revision) {
				this.deps.write(session, { turn, revision, requestStarted: true });
			}
			// The outcome marker names the turn that ended while it is still the newest human
			// turn, so a turn that is already superseded never marks the new turn's outcome.
			if (
				mode === "turn-end" &&
				marked &&
				state.pendingOutcome?.revision !== revision
			) {
				this.deps.write(session, { turn, revision, outcomeStarted: true });
			}
			const run = this.runs.get(session.id);
			if (run === undefined) {
				const next = { pending: [] };
				this.runs.set(session.id, next);
				void this.drain(session, next, target);
			} else if (mode === "instruction") {
				run.pending.splice(0, run.pending.length, target);
			} else if (
				!run.pending.some(
					(job) => job.mode === mode && job.revision === revision,
				)
			) {
				run.pending.push(target);
			}
		} catch (error: unknown) {
			this.warn(error);
		}
	}

	/** Abort in-flight calls and ignore later triggers. */
	dispose(): void {
		this.disposal.abort();
	}

	private async drain(
		session: Session,
		run: SessionRun,
		first: UpdateTarget,
	): Promise<void> {
		let target: UpdateTarget | undefined = first;
		try {
			while (target !== undefined && !this.disposal.signal.aborted) {
				await this.runOnce(session, target);
				target = run.pending.shift();
			}
		} finally {
			this.runs.delete(session.id);
		}
	}

	/**
	 * The exchange one committed event admits an update for.
	 * @param state - committed state covering the event.
	 * @param event - committed event that passed {@link shouldTrigger}.
	 * @returns the exchange, or undefined when the event binds to no exchange.
	 */
	private boundExchange(
		state: SidecarState,
		event: SessionEvent,
	): Exchange | undefined {
		if (event.type === "turn/end") {
			// edge case: the trigger is deferred, so the next turn can already be open here.
			// The outcome still belongs to the turn that ended, never to its successor.
			return state.exchanges.findLast(
				({ turn, user }) => turn === event.data.turn && user.length > 0,
			);
		}
		const latest = state.exchanges.findLast(({ user }) => user.length > 0);
		return latest?.revision === event.seq ? latest : undefined;
	}

	private currentState(
		session: Session,
		target: UpdateTarget,
	): SidecarState | undefined {
		const state = this.deps.stateOf(session);
		// A newer turn may already be live. The target turn still decides by its own
		// revision, so a steer cannot be swallowed and a later turn cannot be overwritten:
		// the single in-flight call per session keeps the writes in turn order.
		const exchange = state.exchanges.findLast(
			({ turn }) => turn === target.exchange.turn,
		);
		if (exchange?.revision !== target.revision) return;
		if (isSessionExcluded(state, this.deps.cwdOf(session), this.deps.exclude))
			return;
		return state;
	}

	private async runOnce(session: Session, target: UpdateTarget): Promise<void> {
		const { exchange, mode, revision } = target;
		const identity = { turn: exchange.turn, mode, revision };
		const signal = AbortSignal.any([
			this.disposal.signal,
			AbortSignal.timeout(RUN_TIMEOUT_MS),
		]);
		try {
			const state = this.currentState(session, target);
			if (state === undefined) return;
			const patch = await this.deps.update({
				route: this.deps.route,
				mode,
				card: state.card,
				exchanges: [
					...state.exchanges.filter(({ turn }) => turn < exchange.turn),
					exchange,
				],
				target: exchange,
				sessionId: session.id,
				signal,
			});
			signal.throwIfAborted();
			const stateAfter = this.currentState(session, target);
			if (stateAfter === undefined) return;
			const sessionTitle = this.syncTitle(session, stateAfter, patch);
			this.deps.write(session, {
				...patch,
				...(sessionTitle === undefined ? {} : { sessionTitle }),
				...identity,
			});
		} catch (error: unknown) {
			if (this.disposal.signal.aborted) return;
			const message = this.warn(error);
			try {
				if (this.currentState(session, target) !== undefined) {
					this.deps.write(session, { ...identity, updateError: message });
				}
			} catch {
				// A removed session can no longer receive a notice.
			}
		}
	}

	/**
	 * Sync the DSH session title for the first goal and its renames while
	 * respecting manual/handoff/fork titles and ignoring goal switches.
	 */
	private syncTitle(
		session: Session,
		state: SidecarState,
		patch: SidecarPatch,
	): SidecarPatch["sessionTitle"] {
		const titleApi = this.deps.title;
		const goal = patch.goalChange;
		if (titleApi === undefined || goal === undefined) return undefined;
		const current = titleApi.get(session);
		if (goal.action === "set") {
			if (current !== undefined && current.source.kind === "user")
				return undefined;
			return this.renameSession(titleApi, session, goal.text);
		}
		if (goal.action === "rename") {
			const goals =
				state.card === null
					? []
					: state.card.timeline.filter(({ kind }) => kind === "goal");
			if (goals.length !== 1) return undefined;
			const owned = state.sessionTitle;
			if (
				owned === undefined ||
				current === undefined ||
				current.source.kind !== "user" ||
				current.eventSeq !== owned.eventSeq ||
				current.title !== owned.title
			) {
				return undefined;
			}
			return this.renameSession(titleApi, session, goal.text);
		}
		return undefined;
	}

	private renameSession(
		titleApi: SessionTitleApi,
		session: Session,
		text: string,
	): SidecarPatch["sessionTitle"] {
		try {
			const snapshot = titleApi.rename(session, text);
			return { title: snapshot.title, eventSeq: snapshot.eventSeq };
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			this.deps.warn(`session title update failed: ${message}`);
			return undefined;
		}
	}

	private warn(error: unknown): string {
		const message = error instanceof Error ? error.message : String(error);
		this.deps.warn(`update failed: ${message}`);
		return message;
	}
}
