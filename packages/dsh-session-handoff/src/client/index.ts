import type { Context } from "@deepseek-ai/cordis";
import type {
	ISessions,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-client-commands/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-commands/client";
import type { InputState } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-model-selection/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { TOOL_APPROVALS_RECORD } from "@lukstei/dsh-util/approval-record";
import { clientSessionService } from "@lukstei/dsh-util/hack/client-sessions";
import type {} from "@zaimokuza/dsh-acp-adapter/remote";
import { createElement } from "react";
import { launchedSessionId } from "../launch.ts";
import { CONFIG_GLOBAL, type LimitsConfig } from "../limits.ts";
import { type AcpUsageSubscribe, setAcpUsageSubscriber } from "./acp-usage.ts";
import { HandoffCommand } from "./handoff-command.ts";
import { ParentButton } from "./parent-button.ts";
import {
	ParentMessageCard,
	parentMessageDefinition,
} from "./parent-message.ts";
import { HandoffRing } from "./ring.ts";
import { registerHandoffStyles } from "./styles.ts";

export const inject = [
	"sessions",
	"sessionTabs",
	"slots",
	"commandUi",
	"modelDirectories",
	"conversation",
	"uiConversation",
];

const PLUGIN_ID = "dsh-session-handoff";

// Legacy `command/run` name the removed Sidecar plugin's handoff seed used. Old sessions
// keep the row hidden; the other legacy Sidecar records render as generic command rows.
const LEGACY_SIDECAR_HANDOFF_COMMAND = "sidecar-handoff";

const HANDED_OFF_REASON = "Handed off, continue in the new session";

const ATTACHMENTS_DROPPED_NOTICE =
	"Attached files or images from the previous session's draft were not carried over.";

interface CarryoverDraft {
	readonly prompt?: string;
	readonly droppedAttachments: boolean;
}

function extractCarryoverDraft(state: InputState): CarryoverDraft | undefined {
	// edge case: a draft that starts with a command chip is `claimed`, yet unsent like any other.
	if (state.phase !== "plain" && state.phase !== "claimed") return undefined;
	const trimmed = state.draft.trim();
	const isHandoffDraft =
		/^\/handoff(?:\s|$)/u.test(trimmed) ||
		(trimmed !== "" && "/handoff".startsWith(trimmed.toLowerCase()));
	const hasText = trimmed !== "" && !isHandoffDraft;
	const droppedAttachments = state.attachmentIds.length > 0;
	if (!hasText && !droppedAttachments) return undefined;
	return {
		...(hasText ? { prompt: state.draft } : {}),
		droppedAttachments,
	};
}

/**
 * Open every session the Host reports as launched as a pane of its own. A slash
 * command cannot reach the client, so the Host publishes the new id in the
 * command's own `command/done` record and this plugin reads that durable window
 * back.
 *
 * The pane is added through the tabs store, not `uiWorkspace.openSession`: the
 * tabs plugin patches that method into a read-only overlay, whose embedded
 * transcript has no composer of its own, so the prompts would keep landing in
 * the session of the pane underneath.
 */
export function apply(ctx: Context): void {
	const sessions = clientSessionService<ISessions>(ctx.sessions, [
		"using",
		"retain",
		"list",
	]);
	const off = new Map<SessionId, () => void>();
	/** One reference per running `/handoff`, by command id, so switching sessions cannot drop its result. */
	const running = new Map<string, SessionReference>();

	ctx.effect(() => registerHandoffStyles(PLUGIN_ID), "session-handoff: styles");

	// Same effect as the Kanban Done button: record done.
	const markDone = async (id: SessionId): Promise<void> => {
		await sessions.using(id, { source: "sessionTabs" }, async (reference) => {
			await reference.binding.session.command(
				`/kanban ${JSON.stringify({ action: "done", doneAt: Date.now() })}`,
			);
		});
	};

	// Same command the user would type; sent directly so the composer draft stays untouched.
	const run = async (id: SessionId, line: string): Promise<void> => {
		await sessions.using(id, { source: "sessionTabs" }, async (reference) => {
			const result = await reference.binding.session.command(line);
			if (!result.ok) {
				console.warn(`session-handoff: ${line} failed`, result);
			}
		});
	};
	// edge case: HMR updates or shells without webserver/index-inject leave the global unset.
	const injectedConfig = (
		globalThis as unknown as Record<string, LimitsConfig | undefined>
	)[CONFIG_GLOBAL];
	const config: LimitsConfig =
		injectedConfig === undefined ? {} : injectedConfig;
	const loadRoute = async (
		id: SessionId,
	): Promise<{ provider: string; model: string } | undefined> => {
		const { current } = await ctx.modelDirectories.directoryFor(id).load();
		return current === null ? undefined : current;
	};
	const handoff = (id: SessionId): Promise<void> => run(id, "/handoff");

	// A bare composer `/handoff` opens the same model list as `/model`; the pick is
	// submitted back as the argued line the Host command parses (the ring sends the bare line straight to the Host, which keeps the source model).
	ctx.effect(
		() =>
			ctx.commandUi.decorate({
				name: "handoff",
				available: () => true,
				ui: {
					kind: "popupSelect",
					options: async (session) => {
						const state = await ctx.modelDirectories
							.directoryFor(session.sessionId)
							.load();
						// smell: ModelProviderGroup resolves to any because @deepseek-ai/dsh-api-settings-controller is only in dsh-client-ui-model-selection devDependencies
						const groups: readonly {
							readonly id: string;
							readonly name: string;
							readonly models: readonly {
								readonly id: string;
								readonly name: string;
							}[];
						}[] = state.groups;
						return groups.flatMap((group) =>
							group.models.map((model) => ({
								id: `${group.id}/${model.id}`,
								label: model.name,
								group: { name: group.id, label: group.name },
								...(state.current !== null &&
								state.current.provider === group.id &&
								state.current.model === model.id
									? { active: true }
									: {}),
							})),
						);
					},
					onSelect: (option, session) =>
						run(session.sessionId, `/handoff ${option.id}`),
				},
			}),
		"session-handoff: /handoff picker",
	);

	/** Put the launched session where the source was and carry the unsent draft over. */
	const follow = (id: SessionId, launched: SessionId): void => {
		// edge case: a source that is not shown keeps its draft, because nothing retains the new session to receive it
		const sourceScope =
			ctx.sessionTabs.getSnapshot().selectedId === id
				? sessions.scope(id)
				: undefined;
		let carryover: CarryoverDraft | undefined;
		if (sourceScope !== undefined) {
			const sourceInput = ctx.conversation.input.for(sourceScope);
			carryover = extractCarryoverDraft(sourceInput.state.getSnapshot());
			if (carryover !== undefined && carryover.prompt !== undefined) {
				sourceInput.setDraft("");
			}
		}
		ctx.sessionTabs.replace(id, launched);
		if (carryover !== undefined) {
			const targetBinding = sessions.binding(launched);
			if (targetBinding !== undefined) {
				if (carryover.prompt !== undefined) {
					ctx.conversation.input.requestDraftInitialization(targetBinding, {
						prompt: carryover.prompt,
						whenDraftExists: "keep",
					});
				}
				if (carryover.droppedAttachments) {
					ctx.conversation.input
						.for(targetBinding.ctx)
						.notify("info", ATTACHMENTS_DROPPED_NOTICE);
				}
			}
		}
		void markDone(id);
	};

	const watch = (id: SessionId): void => {
		const binding = sessions.binding(id);
		if (binding === undefined) return;
		const unsubscribe = binding.eventSource.subscribe(() => {
			const { change } = binding.eventSource.getSnapshot();
			// edge case: `replace` replays the whole window on first open and again
			// after every reconnect gap, so it would re-open panes the user closed;
			// the tabs plugin already restores its own tabs from local storage. Only
			// a `/handoff` still running is completed from it, as the gap may have
			// swallowed its `command/done`.
			if (change.kind !== "append" && change.kind !== "replace") return;
			for (const entry of change.entries) {
				if (entry.type !== "event") continue;
				const { event } = entry;
				if (
					change.kind === "replace" &&
					!(event.type === "command/done" && running.has(event.data.commandId))
				)
					continue;
				if (event.type === "command/run" && event.data.name === "handoff") {
					running.set(
						event.data.commandId,
						sessions.retain(id, { source: "sessionTabs" }),
					);
				}
				if (event.type !== "command/done") continue;
				const launched = launchedSessionId(event);
				if (launched !== undefined) follow(id, launched);
				const reference = running.get(event.data.commandId);
				if (reference === undefined) continue;
				running.delete(event.data.commandId);
				reference.release();
			}
		});
		off.set(id, unsubscribe);
	};

	/** Sessions whose composer this plugin blocked; other plugins' blocks are left alone. */
	const locked = new Set<SessionId>();
	// UI only: the Host still accepts prompts for a handed-off session. Read from the
	// children's parent link, so a fork of the source stays writable.
	const lockHandedOff = (): void => {
		const parents = new Set<SessionId>();
		for (const summary of Object.values(sessions.list.getSnapshot().byId)) {
			if (summary.projectionValues === undefined) continue;
			const parent = summary.projectionValues.handoffParent;
			if (parent !== undefined && parent !== null) parents.add(parent);
		}
		for (const id of parents) {
			ctx.conversation.blocks.set(id, { reason: HANDED_OFF_REASON });
			locked.add(id);
		}
		for (const id of locked) {
			if (parents.has(id)) continue;
			ctx.conversation.blocks.set(id, undefined);
			locked.delete(id);
		}
	};

	const sync = (): void => {
		lockHandedOff();
		for (const id of sessions.list.getSnapshot().ids) {
			if (off.has(id)) continue;
			watch(id);
		}
		for (const [id, unsubscribe] of off) {
			if (sessions.binding(id) !== undefined) continue;
			unsubscribe();
			off.delete(id);
		}
	};

	ctx.effect(
		() =>
			ctx.slots.inject("conversation.input.right", () =>
				ctx.slots.register(
					{
						name: "conversation.input.right",
						id: "session-handoff.ring",
						order: 1000,
						inject: () => ({ onHandoff: handoff, loadRoute, config }),
					},
					HandoffRing,
				),
			),
		"session-handoff: handoff ring",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("sessionTabs.title.prefix", () =>
				ctx.slots.register(
					// order 0 keeps the ↑ button first among prefix entries, ahead of the kanban links (order 10)
					{
						name: "sessionTabs.title.prefix",
						id: "session-handoff.parent",
						order: 0,
					},
					ParentButton,
				),
			),
		"session-handoff: parent button",
	);

	// The carried approval record is bookkeeping for the sandbox gate, not a command the
	// user ran, and the legacy sidecar handoff seed is left over from the removed plugin.
	// The chat keeps a row around an empty command view, so the view leaves a marker that
	// lets the stylesheet take the whole row out of the flow.
	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.commandview", function* () {
				for (const key of [
					TOOL_APPROVALS_RECORD,
					LEGACY_SIDECAR_HANDOFF_COMMAND,
				]) {
					yield ctx.slots.register(
						{ name: "conversation.chat.commandview", key },
						() =>
							createElement("span", {
								hidden: true,
								"data-handoff-record": "",
							}),
					);
				}
			}),
		"session-handoff: commandview",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.commandview", () =>
				ctx.slots.register(
					{
						name: "conversation.chat.commandview",
						key: "handoff",
						inject: () => ({
							openSessionWindow: (hostId: SessionId, target: SessionId) => {
								try {
									ctx.sessionTabs.open(hostId, { kind: "session", target });
								} catch (error) {
									console.warn(
										"session-handoff: could not open the launched session",
										error,
									);
								}
							},
						}),
					},
					HandoffCommand,
				),
			),
		"session-handoff: handoff command card",
	);

	ctx.effect(
		() => ctx.uiConversation.events.register(parentMessageDefinition),
		"session-handoff: parent message node",
	);

	ctx.effect(
		() =>
			ctx.slots.inject("conversation.chat.node", () =>
				ctx.slots.register(
					{
						name: "conversation.chat.node",
						key: "parent-message",
					},
					ParentMessageCard,
				),
			),
		"session-handoff: parent message card",
	);

	// Optional: the ACP adapter's remote exists only while that plugin is mounted. Outside this
	// scope the subscriber stays unset and the ring falls back to the DSH `contextPressure`.
	// `remote` is requested alongside, as the adapter's own client does for its namespace.
	ctx.inject(["remote", "remote:dshAcp"], (acpCtx) => {
		const remote = acpCtx.remote.dshAcp;
		const subscribeFor = (): AcpUsageSubscribe => (id, onUsage) => {
			const controller = new AbortController();
			void (async () => {
				try {
					for await (const frame of remote.agentSessionFollow(
						id,
						controller.signal,
					)) {
						if (controller.signal.aborted) return;
						onUsage(
							frame.snapshot === null || frame.snapshot.contextUsage === null
								? undefined
								: frame.snapshot.contextUsage,
						);
					}
				} catch (error: unknown) {
					if (!controller.signal.aborted) {
						console.warn("session-handoff: ACP usage unavailable", error);
					}
				}
			})();
			return () => {
				controller.abort();
			};
		};
		setAcpUsageSubscriber(subscribeFor());
		const offReset = acpCtx.on("connection/reset", () => {
			setAcpUsageSubscriber(subscribeFor());
		});
		return () => {
			offReset();
			setAcpUsageSubscriber(undefined);
		};
	});

	const dispose = sessions.list.subscribe(sync);
	sync();
	ctx.effect(
		() => () => {
			dispose();
			for (const id of locked) ctx.conversation.blocks.set(id, undefined);
			locked.clear();
			for (const unsubscribe of off.values()) unsubscribe();
			off.clear();
			for (const reference of running.values()) reference.release();
			running.clear();
		},
		"session-handoff: launch watcher",
	);
}
