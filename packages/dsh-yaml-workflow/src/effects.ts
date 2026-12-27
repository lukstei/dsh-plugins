/**
 * PURPOSE: Execution effect boundary and Cordis/DSH runtime implementation.
 * ALLOWED: Async execution, agent followups, subagent activation, event appending.
 * FORBIDDEN: Direct workflow parsing or state transitions (delegate to pure core).
 */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Context, Logger } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import type { CommandId } from "@deepseek-ai/dsh-commands";
import { createUserMessage, ReasoningEffortId } from "@deepseek-ai/dsh-llm";
import type { SessionEventMap } from "@deepseek-ai/dsh-session";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@deepseek-ai/dsh-session-title";
import type { SubagentErrorCode } from "@deepseek-ai/dsh-subagent";
import type {} from "@deepseek-ai/dsh-working-directory";
import { appendPluginRecord } from "@lukstei/dsh-util/hack/plugin-record";
import { readSessionLog } from "@lukstei/dsh-util/hack/session-log-refold";
import { isPathWithin } from "@lukstei/dsh-util/paths";
import { SCRATCH_ROOT, scratchDirectory } from "@lukstei/dsh-util/scratch";
import { DerivedPresets, type PresetResolution } from "./derive-preset.ts";
import {
	declaredStringOutputNames,
	readSubagentOutputs,
	writeSubagentOutputRecord,
} from "./subagent-output.ts";
import {
	type FileOutputBase,
	type FileSnapshot,
	type ModelShortcutMap,
	SUBAGENT_CAPABILITY_NAMES,
	type SubagentCapability,
	type SubagentConfig,
	type SubagentDispatchResult,
	type WorkflowEffect,
} from "./types.ts";

/** Subagent stop reasons that mean the child never delivered its result. */
export type SubagentFailureReason = "error" | "max-tokens" | "refusal";

/**
 * Subagent failure codes that mean the child cannot be continued, so a retry must start over.
 * Any other error from a continuation attempt is a real failure and must reach the caller.
 */
export const RESUME_UNAVAILABLE_CODES: ReadonlySet<SubagentErrorCode> = new Set(
	[
		"NOT_CONTINUABLE",
		"NOT_RESUMABLE",
		"CONTINUATION_UNAVAILABLE",
		"PERSISTENCE_UNAVAILABLE",
	],
);

const CAPABILITY_LABELS: Readonly<Record<SubagentCapability, string>> = {
	"agents-md": "AGENTS.md",
	skills: "skills",
};

/** Names the capabilities a child keeps, for the warnings that explain a skipped drop. */
function capabilityList(names: readonly SubagentCapability[]): string {
	return names.map((name) => CAPABILITY_LABELS[name]).join(" and ");
}

/** How a step's capability request resolved: derive a preset, or leave the child's defaults. */
type CapabilityDrop =
	| { readonly kind: "derive"; readonly dropped: readonly SubagentCapability[] }
	| {
			readonly kind: "keep";
			readonly reason:
				| "none-requested"
				| "fork"
				| "no-preset-provider"
				| "no-registry";
			readonly dropped: readonly SubagentCapability[];
	  };

/**
 * Purpose: Signals that a subagent run ended without a deliverable result.
 * Contract:
 * - Inputs: provider stop reason, optional diagnostic, the durable child session id, and the
 *   derived preset the attempt started with plus the composition it was built from (absent when
 *   the child ran on a stable preset).
 * - Outputs: An Error whose message is user-facing and whose fields let the runner
 *   persist the failure and continue the same child on retry.
 */
export class SubagentStepError extends Error {
	readonly stopReason: SubagentFailureReason;
	readonly diagnostic: string | undefined;
	readonly childId: string;
	readonly presetId: string | undefined;
	readonly presetBase: string | undefined;
	readonly presetDropped: readonly SubagentCapability[] | undefined;

	constructor({
		stopReason,
		diagnostic,
		childId,
		presetId,
		presetBase,
		presetDropped,
	}: {
		readonly stopReason: SubagentFailureReason;
		readonly diagnostic: string | undefined;
		readonly childId: string;
		readonly presetId?: string | undefined;
		readonly presetBase?: string | undefined;
		readonly presetDropped?: readonly SubagentCapability[] | undefined;
	}) {
		super(
			diagnostic === undefined || diagnostic.length === 0
				? `Subagent ended with stop reason '${stopReason}'`
				: `Subagent ended with stop reason '${stopReason}': ${diagnostic}`,
		);
		this.name = "SubagentStepError";
		this.stopReason = stopReason;
		this.diagnostic = diagnostic;
		this.childId = childId;
		this.presetId = presetId;
		this.presetBase = presetBase;
		this.presetDropped = presetDropped;
	}
}

type TurnEndReason = SessionEventMap["turn/end"]["reason"];

/**
 * Purpose: Reads the reason payload of a `turn/end` session event.
 * Contract:
 * - Inputs: one snapshot event.
 * - Outputs: The typed reason, or undefined for other events and reasonless legacy records.
 */
function readTurnEndReason(event: {
	readonly type: string;
	readonly data?: unknown;
}): TurnEndReason | undefined {
	if (event.type !== "turn/end" || event.data === undefined) return undefined;
	// type-safe: the agent loop appends turn/end with this payload shape.
	const data = event.data as Partial<SessionEventMap["turn/end"]>;
	return data.reason;
}

type PromptTurnOutcome =
	| { readonly kind: "completed" }
	| { readonly kind: "stopped" }
	| { readonly kind: "failed"; readonly message: string };

/**
 * Purpose: Classifies how the last turn in an event interval ended for a workflow prompt.
 * Contract:
 * - Inputs: session events recorded between "before followup" and "after idle".
 * - Outputs: `failed` when that last turn ended in `error`, `max-tokens`, or `blocked`; `stopped` when it
 *   ended `aborted` (including a user stop); otherwise `completed`. `whenIdle()` covers the whole agent, so
 *   only the last turn/end in the interval describes the turn the workflow waited for.
 */
function lastTurnOutcome(
	events: readonly { readonly type: string; readonly data?: unknown }[],
): PromptTurnOutcome {
	for (let i = events.length - 1; i >= 0; i--) {
		const reason = readTurnEndReason(events[i]);
		if (reason === undefined) continue;
		if (reason.kind === "error") {
			return {
				kind: "failed",
				message: `Agent turn failed: ${reason.error.message} (${reason.error.code})`,
			};
		}
		if (reason.kind === "max-tokens") {
			return {
				kind: "failed",
				message: "Agent turn reached the output-token limit (max-tokens)",
			};
		}
		if (reason.kind === "blocked") {
			return {
				kind: "failed",
				message: "Agent turn was blocked before it ran",
			};
		}
		if (reason.kind === "aborted") return { kind: "stopped" };
		return { kind: "completed" };
	}
	return { kind: "completed" };
}

function extractTextBlocks(blocks: readonly unknown[]): string {
	return blocks
		.filter(
			(block): block is { type: "text"; text: string } =>
				typeof block === "object" &&
				block !== null &&
				(block as { type?: unknown }).type === "text" &&
				typeof (block as { text?: unknown }).text === "string" &&
				(block as { text: string }).text.length > 0,
		)
		.map((block) => block.text)
		.join("\n")
		.trim();
}

/**
 * Purpose: Stop waiting for an operation that cannot observe AbortSignal; the shared operation may finish in the background.
 * Contract: Inputs: a promise and optional signal. Outputs: the promise result, or rejects with the abort reason.
 */
function raceAbort<T>(
	promise: Promise<T>,
	signal: AbortSignal | undefined,
): Promise<T> {
	if (signal === undefined) return promise;
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(signal.reason);
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

/**
 * PURPOSE: Abstract execution effect boundary for workflows.
 * CONTRACT:
 * - Subclasses define runtime-specific I/O (DSH/Cordis vs. in-memory test runner).
 * - Stateless workflow runner delegates all side effects through this contract.
 */
export abstract class WorkflowEffectContext {
	abstract readonly sessionId: SessionId;
	abstract readonly modelShortcuts: ModelShortcutMap;

	/**
	 * Resolves a workflow target path or well-known name to an existing workflow file path.
	 * CONTRACT:
	 * - Inputs: targetPath string.
	 * - Outputs: Promise resolving to the absolute file path.
	 * - Throws: Error when workflow file cannot be resolved.
	 */
	abstract resolveWorkflowFile(targetPath: string): Promise<string>;

	/** Reads raw workflow file content from specified target path */
	abstract readWorkflow(targetPath: string): Promise<string>;

	/**
	 * Lists all workflow files (.yaml and .yml) in the specified scope ("local" or "common").
	 * CONTRACT:
	 * - Inputs: scope: "local" (session cwd/.agents/wf) or "common" (~/.agents/wf).
	 * - Outputs: Promise resolving to array of target identifier and raw string content.
	 * - Throws: None (missing directories return empty array).
	 */
	abstract listWorkflowFiles(
		scope: "local" | "common",
	): Promise<
		ReadonlyArray<{ readonly target: string; readonly content: string }>
	>;

	/**
	 * Dispatches an interactive prompt to the agent and awaits completion.
	 * Outputs: `stopped` is true when the waited-for turn ended aborted (a user stop, D3).
	 */
	abstract dispatchPrompt(
		effect: Extract<WorkflowEffect, { type: "prompt" }>,
	): Promise<{ readonly stopped: boolean }>;

	/** Dispatches a subagent activation and awaits completion, returning the output text and optional structured data */
	abstract dispatchSubagent(
		effect: Extract<WorkflowEffect, { type: "subagent" }>,
		signal?: AbortSignal,
	): Promise<SubagentDispatchResult>;

	/** Validates that a subagent step's provider, adapter route, and model are supported and registered */
	abstract validateSubagentRoute(
		config: SubagentConfig,
		signal?: AbortSignal,
		options?: { readonly hasStringOutputs?: boolean },
	): Promise<
		| { readonly valid: true }
		| { readonly valid: false; readonly message: string }
	>;

	/**
	 * Reports whether the step's provider can continue an existing child session.
	 * CONTRACT:
	 * - Inputs: the subagent step configuration.
	 * - Outputs: true when the provider supports reserved child ids, so a retry may
	 *   continue the same child; false when only a fresh start is possible.
	 */
	abstract canContinueSubagent(config: SubagentConfig): boolean;

	/**
	 * Releases resources a run created for its subagent steps (derived presets).
	 * CONTRACT: called when a workflow execution ends, however it ends, and again to retry an
	 * incomplete release; the default holds none.
	 */
	async releaseRunResources(): Promise<void> {}

	/** Emits informational log messages regarding workflow lifecycle */
	abstract logInfo(message: string): void;

	/** Emits warning log messages for lifecycle work that degraded without failing the run */
	abstract logWarn(message: string): void;

	/** Resolves the fully-qualified target path for a file output */
	abstract resolveOutputPath(filePath: string, base: FileOutputBase): string;

	/**
	 * Subscribes an AbortController to agent/turn interruption events during execution.
	 * CONTRACT:
	 * - Inputs: AbortController instance.
	 * - Outputs: Cleanup function to remove event subscriptions.
	 */
	abstract watchAbort(controller: AbortController): () => void;

	/** Captures freshness metadata for a file output before dispatch; propagates errors other than absence. */
	async snapshotFile(_resolvedPath: string): Promise<FileSnapshot | undefined> {
		return undefined;
	}

	/** Checks for a non-empty file (updated since `since` when provided); propagates filesystem errors other than absence. */
	abstract checkFileWritten(
		resolvedPath: string,
		since?: FileSnapshot,
	): Promise<boolean>;

	/** Ensures the scratch directory exists, writing .gitignore if base scratch directory is created */
	abstract ensureScratchDirectory(): Promise<string>;

	/** Appends a low-level session event */
	abstract appendSessionEvent(
		type: "command/run",
		data: SessionEventMap["command/run"],
	): void;
	abstract appendSessionEvent(
		type: "command/done",
		data: SessionEventMap["command/done"],
	): void;
	abstract appendSessionEvent(
		type: "session/title",
		data: SessionEventMap["session/title"],
	): void;

	/** One workflow record as the base emit builds it, before the runtime writes it. */
	abstract appendRecord(write: WorkflowRecordWrite): void;

	/** Retrieves the full chronological snapshot of session events */
	abstract snapshotEvents(): readonly {
		readonly type: string;
		readonly data?: unknown;
	}[];

	/** Updates the agent status */
	abstract setStatus(status: "running" | "idle"): void;

	/**
	 * Purpose: Awaits until the underlying agent finishes its active turn.
	 * Contract:
	 * - Inputs: None.
	 * - Outputs: Promise that resolves when the agent is idle.
	 * - Throws: None.
	 */
	abstract whenIdle(): Promise<void>;

	/** Whether the agent is currently executing a turn, read synchronously for immediate `/wf` feedback. */
	abstract isAgentBusy(): boolean;

	/**
	 * Purpose: Determines whether a session title has already been set in the event log.
	 * Contract:
	 * - Inputs: None.
	 * - Outputs: True if a session/title event exists; false otherwise.
	 */
	hasTitle(): boolean {
		return this.snapshotEvents().some(
			(event) => event.type === "session/title",
		);
	}

	/** Sets the session title */
	setTitle(title: string): void {
		this.appendSessionEvent("session/title", {
			title,
			messageSeqs: [],
			source: { kind: "user" },
		});
	}
}

/** One workflow record as the emit path builds it; the runtime owns the write. */
export interface WorkflowRecordWrite {
	readonly commandId: CommandId;
	readonly name: string;
	readonly args: string;
	readonly done: { readonly kind: "success" | "error"; readonly text?: string };
}

export interface DshWorkflowEffectContextOptions {
	readonly ctx: Context;
	readonly agent: Agent;
	readonly log?: Logger;
	readonly modelShortcuts: ModelShortcutMap;
	/** Capabilities every subagent keeps unless the step sets its own `with`. */
	readonly subagentWith: readonly SubagentCapability[];
}

/**
 * PURPOSE: Resolve one session's scratch directory inside a workspace.
 * CONTRACT:
 * - Inputs: the workspace directory and the session id.
 * - Outputs: the absolute session directory, refused when the id is not one path segment.
 * - Throws / Errors: an unsafe id is a workflow error, never a directory outside the scratch root.
 */
function scratchSessionDirectory(cwd: string, sessionId: string): string {
	const dir = scratchDirectory(path.resolve(cwd, SCRATCH_ROOT), sessionId);
	if (dir === undefined) {
		throw new Error(
			`Workflow scratch directory: "${sessionId}" is not a session id, refusing to write outside ${SCRATCH_ROOT}.`,
		);
	}
	return dir;
}

/**
 * PURPOSE: Production effect context binding the runner to DeepSeek Harness / Cordis runtime.
 * CONTRACT:
 * - Inputs: DshWorkflowEffectContextOptions containing Context, Agent, and optional Logger.
 * - Side-effects: Dispatches to Cordis services, reads files via fs/promises, appends to Session.
 */
export class DshWorkflowEffectContext extends WorkflowEffectContext {
	readonly sessionId: SessionId;
	readonly modelShortcuts: ModelShortcutMap;
	private readonly subagentWith: readonly SubagentCapability[];
	private readonly ctx: Context;
	private readonly agent: Agent;
	private readonly log?: Logger;
	private activeAbortController?: AbortController;
	private derivedPresets?: DerivedPresets;

	constructor({
		ctx,
		agent,
		log,
		modelShortcuts,
		subagentWith,
	}: DshWorkflowEffectContextOptions) {
		super();
		this.ctx = ctx;
		this.agent = agent;
		this.sessionId = agent.id as SessionId;
		this.log = log;
		this.modelShortcuts = modelShortcuts;
		this.subagentWith = subagentWith;
	}

	/**
	 * Purpose: How the step's capability request resolves: a derived preset, or why the child keeps
	 * the provider's defaults.
	 * CONTRACT:
	 * - `fork` inherits the parent context, and providers without preset support cannot take one.
	 * - A missing registry is a configuration problem the caller reports; the child keeps defaults.
	 */
	private capabilityDrop(config: SubagentConfig): CapabilityDrop {
		const kept = config.with ?? this.subagentWith;
		const dropped = SUBAGENT_CAPABILITY_NAMES.filter(
			(name) => !kept.includes(name),
		);
		if (dropped.length === 0)
			return { kind: "keep", reason: "none-requested", dropped };
		const provider = this.ctx.subagents.getProvider(config.provider ?? "spawn");
		if (provider === undefined)
			return { kind: "keep", reason: "no-preset-provider", dropped };
		// the inherited context is the more specific reason: such providers also lack preset support.
		if (provider.inheritsParentContext)
			return { kind: "keep", reason: "fork", dropped };
		if (!provider.capabilities.agentPreset)
			return { kind: "keep", reason: "no-preset-provider", dropped };
		if (this.ctx.get("agentPresets") === undefined)
			return { kind: "keep", reason: "no-registry", dropped };
		return { kind: "derive", dropped };
	}

	/** Warns about capabilities the base cannot drop and about a base that does not resolve. */
	private logPresetGaps(stepLabel: string, resolution: PresetResolution): void {
		if (resolution.agentPreset === undefined) {
			this.logWarn(
				`${stepLabel}: no base preset to derive from, so the subagent keeps ${capabilityList(resolution.unmatched)}`,
			);
			return;
		}
		const baseLabel = resolution.base ?? "the default preset";
		for (const name of resolution.unmatched) {
			this.logWarn(
				`${stepLabel}: '${name}' matched no plugin row in ${baseLabel}, so the subagent keeps it`,
			);
		}
	}

	/** The runner's current preset, so a child differs from its parent only by the requested drop. */
	private composedPresetId(): string | undefined {
		return this.ctx.get("agentPresets")?.composedPreset(this.agent.ctx);
	}

	async releaseRunResources(): Promise<void> {
		const derived = this.derivedPresets;
		if (derived === undefined) return;
		// keep the instance when a release is incomplete, so a later call retries the failures.
		await derived.release();
		this.derivedPresets = undefined;
	}

	private presetsForRun(): DerivedPresets {
		const presets = this.ctx.get("agentPresets");
		if (!presets) {
			throw new Error(
				"Cannot derive a subagent preset: 'agentPresets' service is unavailable",
			);
		}
		this.derivedPresets ??= new DerivedPresets(presets);
		return this.derivedPresets;
	}

	watchAbort(controller: AbortController): () => void {
		this.activeAbortController = controller;
		// cast: Cordis Context type does not export host session/event interface
		const eventDispose = (
			this.ctx.on as unknown as (
				event: string,
				cb: (session: unknown, event: { type: string; data?: unknown }) => void,
			) => () => void
		)("session/event", (session, event) => {
			if (session === this.agent.session && event.type === "turn/end") {
				const reason = (event.data as { reason?: { kind?: string } })?.reason;
				if (reason?.kind === "aborted") {
					controller.abort({ kind: "pause" });
				}
			}
		});

		return () => {
			this.activeAbortController = undefined;
			eventDispose();
		};
	}

	async resolveWorkflowFile(targetPath: string): Promise<string> {
		const cwd = this.ctx.workingDirectory.get(this.agent.session);
		const baseLocations = path.isAbsolute(targetPath)
			? [targetPath]
			: [
					path.resolve(cwd, targetPath),
					path.resolve(cwd, ".agents/wf", targetPath),
					path.resolve(homedir(), ".agents/wf", targetPath),
				];
		const hasExt = targetPath.endsWith(".yaml") || targetPath.endsWith(".yml");
		for (const base of baseLocations) {
			const candidates = hasExt
				? [base]
				: [base, `${base}.yaml`, `${base}.yml`];
			for (const candidate of candidates) {
				try {
					const s = await stat(candidate);
					if (s.isFile()) {
						return candidate;
					}
				} catch (err: unknown) {
					// edge case: candidate path does not exist, continue search
					const nodeErr = err as NodeJS.ErrnoException;
					if (nodeErr.code !== "ENOENT" && nodeErr.code !== "ENOTDIR") {
						throw err;
					}
				}
			}
		}
		throw new Error(
			`Workflow file not found for target '${targetPath}'. Checked locations relative to cwd and ~/.agents/wf.`,
		);
	}

	async readWorkflow(targetPath: string): Promise<string> {
		const resolvedPath = await this.resolveWorkflowFile(targetPath);
		return readFile(resolvedPath, "utf8");
	}

	async listWorkflowFiles(
		scope: "local" | "common",
	): Promise<
		ReadonlyArray<{ readonly target: string; readonly content: string }>
	> {
		const cwd = this.ctx.workingDirectory.get(this.agent.session);
		const dirPath =
			scope === "local"
				? path.resolve(cwd, ".agents/wf")
				: path.resolve(homedir(), ".agents/wf");

		const files = await scanWorkflowDirectory(dirPath, dirPath);
		return files.sort((a, b) => a.target.localeCompare(b.target));
	}

	async dispatchPrompt(
		effect: Extract<WorkflowEffect, { type: "prompt" }>,
	): Promise<{ readonly stopped: boolean }> {
		const before = this.snapshotEvents().length;
		this.agent.followup(
			createUserMessage({
				content: [{ type: "text", text: effect.promptText }],
				source: {
					kind: "workflow",
					form: "notice",
					summary: effect.stepLabel,
				},
			}),
		);
		await this.agent.whenIdle();
		const outcome = lastTurnOutcome(this.snapshotEvents().slice(before));
		if (outcome.kind === "failed") throw new Error(outcome.message);
		return { stopped: outcome.kind === "stopped" };
	}

	async dispatchSubagent(
		effect: Extract<WorkflowEffect, { type: "subagent" }>,
		signal?: AbortSignal,
	): Promise<SubagentDispatchResult> {
		const provider = effect.config.provider ?? "spawn";

		const subagentSignal = signal ?? new AbortController().signal;
		const stringOutputNames = declaredStringOutputNames(effect.outputs);
		const hasStringOutputs = stringOutputNames.length > 0;
		const canContinue =
			hasStringOutputs && this.canContinueSubagent(effect.config);
		const drop = this.capabilityDrop(effect.config);
		let agentPreset = effect.config.preset;
		let derivedPresetId: string | undefined;
		let derivedPresetBase: string | undefined;
		let derivedPresetDropped: readonly SubagentCapability[] | undefined;
		if (drop.kind === "derive") {
			const base = effect.config.preset ?? this.composedPresetId();
			const presets = this.presetsForRun();
			if (effect.resumePresetId !== undefined) {
				const recordedDropped = effect.resumePresetDropped ?? drop.dropped;
				try {
					const restored = await presets.ensure(
						effect.resumePresetId,
						effect.resumePresetBase ?? base,
						recordedDropped,
					);
					agentPreset = restored.agentPreset;
					derivedPresetId = restored.agentPreset;
					derivedPresetBase = restored.base ?? effect.resumePresetBase ?? base;
					derivedPresetDropped = recordedDropped;
					this.logPresetGaps(effect.stepLabel, restored);
				} catch (error: unknown) {
					const message =
						error instanceof Error ? error.message : String(error);
					this.logWarn(
						`${effect.stepLabel}: could not restore derived preset '${effect.resumePresetId}' (${message}); starting a new subagent on the recorded capabilities instead`,
					);
					try {
						const fallback = await presets.resolve(base, recordedDropped);
						agentPreset = fallback.agentPreset;
						this.logPresetGaps(effect.stepLabel, fallback);
						if (fallback.agentPreset !== fallback.base) {
							derivedPresetId = fallback.agentPreset;
							derivedPresetBase = fallback.base;
							derivedPresetDropped = recordedDropped;
						}
					} catch (fallbackError: unknown) {
						const fallbackMessage =
							fallbackError instanceof Error
								? fallbackError.message
								: String(fallbackError);
						this.logWarn(
							`${effect.stepLabel}: could not derive a replacement preset (${fallbackMessage}), so the subagent keeps ${capabilityList(recordedDropped)}`,
						);
					}
				}
			} else {
				const resolution = await presets.resolve(base, drop.dropped);
				agentPreset = resolution.agentPreset;
				this.logPresetGaps(effect.stepLabel, resolution);
				// compare with the effective base: the registry default is not a derivation.
				if (resolution.agentPreset !== resolution.base) {
					derivedPresetId = resolution.agentPreset;
					derivedPresetBase = resolution.base;
					derivedPresetDropped = drop.dropped;
				}
			}
		} else if (drop.reason === "no-registry") {
			this.logWarn(
				`${effect.stepLabel}: 'agentPresets' is unavailable, so the subagent keeps ${capabilityList(drop.dropped)}`,
			);
		}
		const failureContext = {
			presetId: derivedPresetId,
			presetBase: derivedPresetBase,
			presetDropped: derivedPresetDropped,
		};
		// R2b: never cold-resume a persisted child via sendMessage (upstream restoreTarget
		// defaults to delivery: "parent"); always allocate a fresh child id when needed.
		const preallocatedChildId =
			hasStringOutputs && canContinue ? randomUUID() : undefined;
		const contractScope =
			hasStringOutputs && preallocatedChildId !== undefined
				? {
						childId: preallocatedChildId,
						runId: effect.outputContract?.runId ?? "direct",
						stepKey: effect.outputContract?.stepKey ?? effect.stepLabel,
					}
				: undefined;
		if (contractScope !== undefined) {
			writeSubagentOutputRecord(this.agent.session, {
				kind: "contract",
				childId: contractScope.childId,
				runId: contractScope.runId,
				stepKey: contractScope.stepKey,
				allowedNames: stringOutputNames,
				active: true,
			});
		}
		try {
			const activation = await this.ctx.subagents.startActivation({
				...(preallocatedChildId !== undefined
					? { childId: SessionId(preallocatedChildId) }
					: {}),
				provider,
				label: effect.stepLabel,
				delivery: "caller",
				signal: subagentSignal,
				parent: this.agent,
				prompt: [{ type: "text", text: effect.promptText }],
				...(agentPreset ? { agentPreset } : {}),
				...(effect.config.llmProvider ||
				effect.config.model ||
				effect.config.thinking
					? {
							agentOptions: {
								...(effect.config.llmProvider
									? { provider: effect.config.llmProvider }
									: {}),
								...(effect.config.model ? { model: effect.config.model } : {}),
								...(effect.config.thinking
									? {
											reasoningEffort: ReasoningEffortId(
												effect.config.thinking,
											),
										}
									: {}),
							},
						}
					: {}),
			});

			const result = await activation.result;
			if (result.stopReason === "aborted") {
				this.activeAbortController?.abort({ kind: "pause" });
			}
			if (
				result.stopReason === "error" ||
				result.stopReason === "max-tokens" ||
				result.stopReason === "refusal"
			) {
				throw new SubagentStepError({
					stopReason: result.stopReason,
					diagnostic: result.diagnostic,
					childId: String(activation.childId),
					...failureContext,
				});
			}
			const outputText = extractTextBlocks(result.output);

			if (contractScope === undefined) {
				return { outputText };
			}

			const collected = readSubagentOutputs(
				this.snapshotEvents(),
				contractScope.childId,
				contractScope.stepKey,
			);
			return {
				outputText,
				structured: collected,
			};
		} finally {
			if (contractScope !== undefined) {
				writeSubagentOutputRecord(this.agent.session, {
					kind: "contract",
					childId: contractScope.childId,
					runId: contractScope.runId,
					stepKey: contractScope.stepKey,
					allowedNames: [],
					active: false,
				});
			}
		}
	}

	canContinueSubagent(config: SubagentConfig): boolean {
		const provider = this.ctx.subagents.getProvider(config.provider ?? "spawn");
		// Only continuable providers accept a reserved child id.
		return provider !== undefined && provider.continuable === true;
	}

	async validateSubagentRoute(
		config: SubagentConfig,
		signal?: AbortSignal,
		options?: { readonly hasStringOutputs?: boolean },
	): Promise<
		| { readonly valid: true }
		| { readonly valid: false; readonly message: string }
	> {
		const provider = config.provider ?? "spawn";
		const subagentProvider = this.ctx.subagents.getProvider(provider);
		if (!subagentProvider) {
			return {
				valid: false,
				message: `Subagent provider '${provider}' is not registered`,
			};
		}
		if (options?.hasStringOutputs && subagentProvider.continuable !== true) {
			return {
				valid: false,
				message: `Subagent provider '${provider}' does not support declared string outputs via 'save_output' (no in-process Agent tool bridge)`,
			};
		}

		if (config.preset) {
			if (
				!subagentProvider.capabilities.agentPreset ||
				subagentProvider.inheritsParentContext
			) {
				return {
					valid: false,
					message: `Subagent provider '${provider}' does not support independent agent preset selection`,
				};
			}
			const presets = this.ctx.get("agentPresets");
			if (!presets) {
				return {
					valid: false,
					message: `Cannot validate agent preset '${config.preset}': 'agentPresets' service is unavailable`,
				};
			}
			try {
				await presets.readDocument(config.preset);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					valid: false,
					message: `Agent preset '${config.preset}' not found: ${message}`,
				};
			}
		}

		if (config.llmProvider || config.model || config.thinking) {
			if (!subagentProvider.capabilities.agentOptions) {
				return {
					valid: false,
					message: `Subagent provider '${provider}' does not support custom model options (agentOptions: false)`,
				};
			}

			const llm = this.ctx.get("llm");
			if (!llm) {
				return {
					valid: false,
					message:
						"Cannot validate subagent model: 'llm' service is unavailable",
				};
			}

			const currentModel = this.agent.model.current();
			const effectiveProvider = config.llmProvider ?? currentModel?.provider;
			const effectiveModel = config.model ?? currentModel?.model;

			if (!effectiveProvider) {
				return {
					valid: false,
					message:
						"Cannot validate subagent model without an effective LLM provider",
				};
			}
			if (!effectiveModel) {
				return {
					valid: false,
					message:
						"Cannot validate subagent model without an effective model ID",
				};
			}

			const availableProviders = llm.listProviders();
			if (!availableProviders.some((p) => p.id === effectiveProvider)) {
				const available =
					availableProviders.map((p) => p.id).join(", ") || "(none)";
				return {
					valid: false,
					message: `LLM provider '${effectiveProvider}' is not registered; available providers: ${available}`,
				};
			}

			if (
				(config.llmProvider !== undefined || config.model !== undefined) &&
				(signal === undefined || !signal.aborted)
			) {
				try {
					const models = await raceAbort(
						llm.listModels(effectiveProvider),
						signal,
					);
					if (
						models.length > 0 &&
						!models.some((model) => model.id === effectiveModel)
					) {
						const available = models.map((model) => model.id).join(", ");
						return {
							valid: false,
							message: `Model '${effectiveModel}' is not available on LLM provider '${effectiveProvider}'; available models: ${available}`,
						};
					}
				} catch {
					// Providers without a usable advertised catalog still validate through resolveCallConfig.
				}
			}

			try {
				await llm.resolveCallConfig(
					{
						provider: effectiveProvider,
						model: effectiveModel,
						...(config.thinking
							? { reasoningEffort: ReasoningEffortId(config.thinking) }
							: {}),
					},
					signal,
				);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					valid: false,
					message,
				};
			}
		}

		return { valid: true };
	}

	logInfo(message: string): void {
		if (this.log) {
			this.log.info(message);
		}
	}

	logWarn(message: string): void {
		if (this.log) {
			this.log.warn(message);
		}
	}

	resolveOutputPath(filePath: string, base: FileOutputBase): string {
		const cwd = this.ctx.workingDirectory.get(this.agent.session);
		if (base === "workspace") {
			return path.resolve(cwd, filePath);
		}
		const dir = scratchSessionDirectory(cwd, String(this.sessionId));
		const resolved = path.resolve(dir, filePath);
		if (!isPathWithin(resolved, dir)) {
			throw new Error(
				`Workflow scratch output "${filePath}" resolves outside the session scratch directory.`,
			);
		}
		return resolved;
	}

	override async snapshotFile(
		resolvedPath: string,
	): Promise<FileSnapshot | undefined> {
		try {
			const s = await stat(resolvedPath);
			if (!s.isFile()) return undefined;
			return { size: s.size, mtimeMs: s.mtimeMs, ino: s.ino };
		} catch (err: unknown) {
			if (
				err instanceof Error &&
				"code" in err &&
				(err.code === "ENOENT" || err.code === "ENOTDIR")
			) {
				return undefined;
			}
			throw err;
		}
	}

	async checkFileWritten(
		resolvedPath: string,
		since?: FileSnapshot,
	): Promise<boolean> {
		try {
			const s = await stat(resolvedPath);
			if (!s.isFile() || s.size <= 0) return false;
			if (since === undefined) return true;
			return (
				s.mtimeMs !== since.mtimeMs ||
				s.size !== since.size ||
				s.ino !== since.ino
			);
		} catch (err: unknown) {
			// edge case: a missing path component or non-directory parent means no file.
			if (
				err instanceof Error &&
				"code" in err &&
				(err.code === "ENOENT" || err.code === "ENOTDIR")
			) {
				return false;
			}
			throw err;
		}
	}

	async ensureScratchDirectory(): Promise<string> {
		const cwd = this.ctx.workingDirectory.get(this.agent.session);
		const baseScratchDir = path.resolve(cwd, SCRATCH_ROOT);
		let baseExists = false;
		try {
			const s = await stat(baseScratchDir);
			baseExists = s.isDirectory();
		} catch (err: unknown) {
			if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) {
				throw err;
			}
		}
		if (!baseExists) {
			await mkdir(baseScratchDir, { recursive: true });
			await writeFile(path.join(baseScratchDir, ".gitignore"), "*\n", "utf8");
		}
		const sessionScratchDir = scratchSessionDirectory(
			cwd,
			String(this.sessionId),
		);
		await mkdir(sessionScratchDir, { recursive: true });
		return sessionScratchDir;
	}

	appendSessionEvent(
		type: "command/run" | "command/done" | "session/title",
		data:
			| SessionEventMap["command/run"]
			| SessionEventMap["command/done"]
			| SessionEventMap["session/title"],
	): void {
		// smell: Session.append uses generic overloads that cannot be correlated without casting
		(this.agent.session.append as (t: string, d: unknown) => void)(type, data);
	}

	appendRecord(write: WorkflowRecordWrite): void {
		appendPluginRecord(this.agent.session, write);
	}

	snapshotEvents(): readonly {
		readonly type: string;
		readonly data?: unknown;
	}[] {
		return readSessionLog(this.agent.session);
	}

	setStatus(status: "running" | "idle"): void {
		this.ctx.emit("agent/status", { agent: this.agent, status });
	}

	whenIdle(): Promise<void> {
		return this.agent.whenIdle();
	}

	isAgentBusy(): boolean {
		return this.agent.status === "running";
	}
}

/**
 * Recursively scans directory for workflow files (.yaml and .yml).
 * CONTRACT:
 * - Inputs: base directory path and current directory path.
 * - Outputs: Array of target identifier relative to base and raw file content.
 * - Throws: Re-throws unexpected filesystem errors; returns [] on ENOENT / ENOTDIR.
 */
async function scanWorkflowDirectory(
	baseDir: string,
	currentDir: string,
): Promise<Array<{ readonly target: string; readonly content: string }>> {
	try {
		const entries = await readdir(currentDir, { withFileTypes: true });
		const results: Array<{
			readonly target: string;
			readonly content: string;
		}> = [];
		for (const entry of entries) {
			const fullPath = path.join(currentDir, entry.name);
			if (entry.isDirectory()) {
				const nested = await scanWorkflowDirectory(baseDir, fullPath);
				results.push(...nested);
			} else if (
				entry.isFile() &&
				(entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))
			) {
				const relPath = path.relative(baseDir, fullPath);
				const content = await readFile(fullPath, "utf8");
				results.push({ target: relPath, content });
			}
		}
		return results;
	} catch (err: unknown) {
		const nodeErr = err as NodeJS.ErrnoException;
		if (nodeErr.code === "ENOENT" || nodeErr.code === "ENOTDIR") {
			return [];
		}
		throw err;
	}
}
