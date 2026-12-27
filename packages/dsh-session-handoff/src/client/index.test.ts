import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import type { SessionBinding } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	DraftAttachmentId,
	DraftInitializationOptions,
	IConversation,
	InputState,
	SessionInput,
} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { TOOL_APPROVALS_RECORD } from "@lukstei/dsh-util/approval-record";
import { BUILTIN_LIMITS, CONFIG_GLOBAL, resolveLimits } from "../limits.ts";
import {
	type AcpUsage,
	currentAcpUsageSubscriber,
	subscribeAcpUsageSubscriber,
} from "./acp-usage.ts";
import { HANDOFF_CSS } from "./styles.ts";

// smell: the real primitives package imports `.css`, which Node's loader rejects
mock.module("@deepseek-ai/dsh-client-ui-primitives", {
	namedExports: {
		Button: () => null,
		DisclosureRow: () => null,
		IconNewChatOutlineRegular: () => null,
		IconRightUpOutlineRegular: () => null,
		Tooltip: () => null,
		IconGaugeOutlineMedium: () => null,
	},
});
const plugin = await import("./index.ts");

const SOURCE = "11111111-2222-3333-4444-555555555555";
const LAUNCHED = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const CREATED = 1700000000000;

type Listener = () => void;

interface Change {
	readonly kind: "replace" | "append";
	readonly entries: readonly unknown[];
}

interface Harness {
	readonly ctx: Context;
	/** Sessions replaced as panes, in call order. */
	readonly replaced: { oldId: SessionId; newId: SessionId }[];
	/** Sessions opened as windows, in call order. */
	readonly opened: { hostId: SessionId; target: SessionId }[];
	/** Raw command lines sent per session. */
	readonly commands: { id: string; line: string }[];
	/** Calls to `sourceInput.setDraft` in call order. */
	readonly setDraftCalls: { id: string; text: string }[];
	/** Calls to `conversation.input.requestDraftInitialization` in call order. */
	readonly draftInitializations: {
		id: string;
		options: DraftInitializationOptions;
	}[];
	/** Composer notices surfaced via `notify`. */
	readonly notices: { id: string; level: "info" | "error"; text: string }[];
	readonly setInputState: (
		id: string,
		patch: Partial<Pick<InputState, "draft" | "phase" | "attachmentIds">>,
	) => void;
	/** Hold or drop client scopes for `ids`, exactly as the object layer does. */
	readonly retain: (ids: readonly string[]) => void;
	readonly release: (id: string) => void;
	/** Publish the session list with these handoff parents, keyed by child id. */
	readonly setParents: (parents: Record<string, string>) => void;
	/** Composer block reason per session. */
	readonly blocks: Map<string, string>;
	/** Change which session the workspace shows. */
	readonly show: (id: string) => void;
	/** Sessions currently held through `sessions.retain`. */
	readonly held: () => readonly string[];
	readonly emit: (id: string, event: SessionEvent) => void;
	readonly reload: (id: string, events: readonly SessionEvent[]) => void;
	/** Decorations hung on host commands through `commandUi.decorate`. */
	readonly ringInjects: (() => Record<string, unknown>)[];
	/** Slot names requested through `slots.inject`. */
	readonly injectedSlots: string[];
	/** Registrations made through `slots.register`. */
	readonly registrations: {
		readonly def: {
			readonly name: string;
			readonly id?: string;
			readonly key?: string;
			readonly order?: number;
			readonly inject?: () => Record<string, unknown>;
		};
		readonly component: unknown;
	}[];
	/** Conversation node Definitions registered through `uiConversation.events.register`. */
	readonly definitions: unknown[];
	readonly decorations: {
		name: string;
		ui: {
			options: (session: { sessionId: string }) => Promise<unknown>;
			onSelect: (
				option: { id: string },
				session: { sessionId: string },
			) => Promise<void>;
		};
	}[];
}

function setup(
	current: unknown = { provider: "google", model: "gemini-4" },
): Harness {
	const replaced: { oldId: SessionId; newId: SessionId }[] = [];
	const opened: { hostId: SessionId; target: SessionId }[] = [];
	const commands: { id: string; line: string }[] = [];
	const setDraftCalls: { id: string; text: string }[] = [];
	const draftInitializations: {
		id: string;
		options: DraftInitializationOptions;
	}[] = [];
	const notices: { id: string; level: "info" | "error"; text: string }[] = [];
	const listeners = new Map<string, Set<Listener>>();
	const changes = new Map<string, Change>();
	const scopes = new Map<string, Context>();
	const scopeIds = new Map<Context, string>();
	const bindings = new Map<string, SessionBinding>();
	const inputStates = new Map<string, InputState>();
	const listListeners = new Set<Listener>();
	let ids: string[] = [];
	let byId: Record<string, unknown> = {};
	const blocks = new Map<string, string>();
	const inputForId = (id: string): InputState => {
		const existing = inputStates.get(id);
		return existing === undefined
			? {
					draft: "",
					phase: "plain",
					attachmentIds: [],
					draftRev: 0,
					occurrences: [],
					queue: [],
				}
			: existing;
	};

	const ringInjects: (() => Record<string, unknown>)[] = [];
	const injectedSlots: string[] = [];
	const registrations: Harness["registrations"][number][] = [];
	const definitions: unknown[] = [];
	const decorations: Harness["decorations"] = [];

	const ctx = new Context();
	ctx.provide("commandUi", {
		decorate: (decoration: Harness["decorations"][number]) => {
			decorations.push(decoration);
			return () => {};
		},
	});
	ctx.provide("modelDirectories", {
		directoryFor: () => ({
			load: async () => ({
				current,
				groups: [
					{
						id: "google",
						name: "Google",
						models: [{ id: "gemini-4", name: "Gemini 4" }],
					},
					{
						id: "openrouter",
						name: "OpenRouter",
						models: [{ id: "baidu/ernie", name: "Ernie" }],
					},
				],
			}),
		}),
	});
	ctx.provide("slots", {
		inject: (slot: string, factory: () => () => void) => {
			injectedSlots.push(slot);
			return factory();
		},
		register: (
			spec: Harness["registrations"][number]["def"],
			component: unknown,
		) => {
			registrations.push({ def: spec, component });
			if (spec.name === "conversation.input.right" && spec.inject !== undefined)
				ringInjects.push(spec.inject);
			return () => {};
		},
	});
	ctx.provide("uiConversation", {
		events: {
			register: (definition: unknown) => {
				definitions.push(definition);
				return () => {};
			},
		},
	});
	const sync = (): void => {
		for (const listener of listListeners) listener();
	};
	const retain = (next: readonly string[]): void => {
		const merged = new Set(ids);
		for (const id of next) merged.add(id);
		ids = [...merged];
		for (const id of ids) {
			if (listeners.has(id)) continue;
			const set = new Set<Listener>();
			listeners.set(id, set);
			changes.set(id, { kind: "replace", entries: [] });
			const scope = ctx.extend();
			scopes.set(id, scope);
			scopeIds.set(scope, id);
			bindings.set(id, {
				ctx: scope,
				eventSource: {
					getSnapshot: () => ({ change: changes.get(id) }),
					subscribe: (listener: Listener) => {
						set.add(listener);
						return () => {
							set.delete(listener);
						};
					},
				},
				// type-safe: test bindings only need ctx and eventSource for watcher + draft init
			} as unknown as SessionBinding);
		}
		sync();
	};
	const release = (id: string): void => {
		const scope = scopes.get(id);
		if (scope !== undefined) scopeIds.delete(scope);
		listeners.delete(id);
		changes.delete(id);
		scopes.delete(id);
		bindings.delete(id);
		ids = ids.filter((candidate) => candidate !== id);
		sync();
	};

	let shown = SOURCE;
	const held: string[] = [];
	ctx.provide("sessionTabs", {
		getSnapshot: () => ({ selectedId: shown }),
		replace: (oldId: SessionId, newId: SessionId) => {
			replaced.push({ oldId, newId });
			retain([newId]);
			release(oldId);
		},
		open: (
			hostId: SessionId,
			target: { kind: "session"; target: SessionId },
		) => {
			opened.push({ hostId, target: target.target });
		},
	});
	const inputResolver = {
		for: (actx: Context) => {
			const id = scopeIds.get(actx);
			if (id === undefined || scopes.get(id) !== actx) {
				throw new Error(
					"conversation.input.for requires a retained Session scope",
				);
			}
			const sessionInput = {
				state: {
					getSnapshot: () => inputForId(id),
				} satisfies Pick<SessionInput["state"], "getSnapshot">,
				setDraft: (text: string) => {
					setDraftCalls.push({ id, text });
					const current = inputForId(id);
					inputStates.set(id, { ...current, draft: text });
				},
				notify: (level: "info" | "error", text: string) => {
					notices.push({ id, level, text });
				},
			} satisfies Pick<SessionInput, "setDraft" | "notify"> & {
				readonly state: Pick<SessionInput["state"], "getSnapshot">;
			};
			// type-safe: test stub implements only the SessionInput surface read by this plugin
			return sessionInput as unknown as SessionInput;
		},
		requestDraftInitialization: (
			binding: SessionBinding,
			options: DraftInitializationOptions,
		) => {
			const id = scopeIds.get(binding.ctx);
			if (id === undefined || bindings.get(id) !== binding) {
				throw new Error(
					"conversation.input.requestDraftInitialization requires a retained Session binding",
				);
			}
			draftInitializations.push({ id, options });
			if (options.prompt !== undefined) {
				const current = inputForId(id);
				if (current.draft === "" || options.whenDraftExists === "replace") {
					inputStates.set(id, { ...current, draft: options.prompt });
				}
			}
			return "applied" as const;
		},
	} satisfies Pick<
		IConversation["input"],
		"for" | "requestDraftInitialization"
	>;
	ctx.provide("conversation", {
		input: inputResolver,
		blocks: {
			set: (id: string, block: { reason: string } | undefined) => {
				if (block === undefined) blocks.delete(id);
				else blocks.set(id, block.reason);
			},
		},
		// type-safe: test stub provides only `conversation.blocks.set` and `conversation.input` (`for`, `requestDraftInitialization`)
	} as unknown as IConversation);
	ctx.provide("sessions", {
		retain: (id: string) => {
			held.push(id);
			return {
				release: () => {
					held.splice(held.indexOf(id), 1);
				},
			};
		},
		using: async (
			id: string,
			_options: unknown,
			run: (reference: unknown) => Promise<void>,
		) => {
			await run({
				binding: {
					session: {
						command: async (line: string) => {
							commands.push({ id, line });
							return { ok: true };
						},
					},
				},
			});
		},
		list: {
			getSnapshot: () => ({ ids, byId }),
			subscribe: (listener: Listener) => {
				listListeners.add(listener);
				return () => {
					listListeners.delete(listener);
				};
			},
		},
		scope: (id: string) => scopes.get(id),
		binding: (id: string) => bindings.get(id),
	});
	plugin.apply(ctx);
	const emit = (id: string, event: SessionEvent): void => {
		const set = listeners.get(id);
		changes.set(id, {
			kind: "append",
			entries: [{ type: "event", event }],
		});
		if (set === undefined) return;
		for (const listener of set) listener();
	};
	/** A reconnect: the whole event window is delivered again. */
	const reload = (id: string, events: readonly SessionEvent[]): void => {
		const set = listeners.get(id);
		changes.set(id, {
			kind: "replace",
			entries: events.map((event) => ({ type: "event" as const, event })),
		});
		if (set === undefined) return;
		for (const listener of set) listener();
	};

	const setInputState = (
		id: string,
		patch: Partial<Pick<InputState, "draft" | "phase" | "attachmentIds">>,
	): void => {
		const current = inputForId(id);
		inputStates.set(id, {
			...current,
			draft: patch.draft === undefined ? current.draft : patch.draft,
			phase: patch.phase === undefined ? current.phase : patch.phase,
			attachmentIds:
				patch.attachmentIds === undefined
					? current.attachmentIds
					: patch.attachmentIds,
		});
	};

	return {
		ctx,
		replaced,
		opened,
		commands,
		setDraftCalls,
		draftInitializations,
		notices,
		setInputState,
		retain,
		release,
		blocks,
		setParents: (parents) => {
			byId = Object.fromEntries(
				Object.entries(parents).map(([child, parent]) => [
					child,
					{ projectionValues: { handoffParent: parent } },
				]),
			);
			sync();
		},
		show: (id) => {
			shown = id;
		},
		held: () => held,
		emit,
		reload,
		ringInjects,
		injectedSlots,
		registrations,
		definitions,
		decorations,
	};
}

const launchedEvent = (id: string): SessionEvent =>
	({
		type: "command/done",
		seq: 7,
		time: CREATED,
		data: {
			commandId: "handoff",
			kind: "success",
			text: `Handoff launched: ${id}`,
		},
	}) as unknown as SessionEvent;

test("launch replaces the source session with the launched session in the tabs", () => {
	const harness = setup();
	harness.retain([SOURCE]);

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.replaced, [{ oldId: SOURCE, newId: LAUNCHED }]);
});

test("blocks the composer of a handed-off session until no session points to it", () => {
	const harness = setup();

	harness.setParents({ [LAUNCHED]: SOURCE });
	assert.deepEqual(
		[...harness.blocks],
		[[SOURCE, "Handed off, continue in the new session"]],
	);

	harness.setParents({});
	assert.deepEqual([...harness.blocks], []);
});

test("hides the carried approvals record from the transcript", () => {
	const harness = setup();

	assert.ok(harness.injectedSlots.includes("conversation.chat.commandview"));
	const record = harness.registrations.find(
		({ def }) =>
			def.name === "conversation.chat.commandview" &&
			def.key === TOOL_APPROVALS_RECORD,
	);
	assert.ok(record !== undefined);
	const view = (record.component as () => { props: Record<string, unknown> })();
	assert.equal(view.props.hidden, true);
	assert.equal(view.props["data-handoff-record"], "");
	assert.match(
		HANDOFF_CSS,
		/\[data-chat-flow-kind="command"\]:has\(\[data-handoff-record\]\)/,
	);
});

test("hides legacy sidecar handoff seed rows from the transcript", () => {
	const harness = setup();

	const record = harness.registrations.find(
		({ def }) =>
			def.name === "conversation.chat.commandview" &&
			def.key === "sidecar-handoff",
	);
	assert.ok(record !== undefined);
	const view = (record.component as () => { props: Record<string, unknown> })();
	assert.equal(view.props.hidden, true);
	assert.equal(view.props["data-handoff-record"], "");
});

test("registers the parent message node definition and its card renderer", () => {
	const harness = setup();

	const definition = harness.definitions.find(
		(candidate) =>
			typeof candidate === "object" &&
			candidate !== null &&
			"kind" in candidate &&
			candidate.kind === "parent-message",
	);
	assert.ok(definition !== undefined);
	assert.ok(harness.injectedSlots.includes("conversation.chat.node"));
	const registration = harness.registrations.find(
		({ def }) =>
			def.name === "conversation.chat.node" && def.key === "parent-message",
	);
	assert.ok(registration !== undefined);
	const view = (
		registration.component as (props: {
			node: { data: { text: string } };
			renderFactorySlot: (
				name: string,
				input: { text: string; running: boolean },
			) => unknown;
		}) => { props: Record<string, unknown> }
	)({
		node: { data: { text: "Parent reply" } },
		renderFactorySlot: () => "MARKDOWN",
	});
	assert.equal(view.props["data-handoff-parent-message"], true);
});

test("renders the /handoff command as a card that opens the launched session in a window", () => {
	const harness = setup();
	const registration = harness.registrations.find(
		({ def }) =>
			def.name === "conversation.chat.commandview" && def.key === "handoff",
	);
	assert.ok(registration !== undefined);
	const injected = registration.def.inject?.() as {
		openSessionWindow: (hostId: SessionId, target: SessionId) => void;
	};
	injected.openSessionWindow(SOURCE as SessionId, LAUNCHED as SessionId);
	assert.deepEqual(harness.opened, [{ hostId: SOURCE, target: LAUNCHED }]);
});

test("installs the handoff stylesheet", () => {
	const styles: {
		textContent: string;
		attrs: Record<string, string>;
	}[] = [];
	const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: {
			createElement: () => {
				const element = {
					textContent: "",
					attrs: {} as Record<string, string>,
					setAttribute: (name: string, value: string) => {
						element.attrs[name] = value;
					},
					remove: () => {},
				};
				styles.push(element);
				return element;
			},
			head: { appendChild: () => {} },
		},
	});
	try {
		setup();
	} finally {
		if (previous === undefined)
			delete (globalThis as { document?: unknown }).document;
		else Object.defineProperty(globalThis, "document", previous);
	}

	assert.equal(styles.length, 1);
	assert.equal(styles[0].textContent, HANDOFF_CSS);
	assert.equal(styles[0].attrs["data-plugin"], "dsh-session-handoff");
});

test("launch marks the source done in Kanban", async () => {
	const harness = setup();
	harness.retain([SOURCE]);

	harness.emit(SOURCE, launchedEvent(LAUNCHED));
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(harness.commands.length, 1);
	assert.equal(harness.commands[0].id, SOURCE);
	assert.match(
		harness.commands[0].line,
		/^\/kanban \{"action":"done","doneAt":\d+\}$/,
	);
});

test("a handoff from a session that is not shown leaves its draft in place", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.show(LAUNCHED);
	harness.setInputState(SOURCE, { draft: "keep me" });

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, []);
	assert.deepEqual(harness.draftInitializations, []);
	assert.deepEqual(harness.replaced, [{ oldId: SOURCE, newId: LAUNCHED }]);
});

test("a running /handoff holds its source session until it settles", () => {
	const harness = setup();
	harness.retain([SOURCE]);

	harness.emit(SOURCE, {
		type: "command/run",
		seq: 6,
		time: CREATED,
		data: { commandId: "handoff", name: "handoff" },
	} as unknown as SessionEvent);
	assert.deepEqual(harness.held(), [SOURCE]);

	harness.emit(SOURCE, launchedEvent(LAUNCHED));
	assert.deepEqual(harness.held(), []);
});

test("only an appended launch result replaces the pane", () => {
	const harness = setup();
	// `retain` replays a `replace` change for the freshly opened session.
	harness.retain([SOURCE]);
	harness.emit(SOURCE, {
		type: "user/message",
		seq: 8,
		time: CREATED,
		data: {},
	} as unknown as SessionEvent);

	assert.deepEqual(harness.replaced, []);

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.replaced, [{ oldId: SOURCE, newId: LAUNCHED }]);
});

test("a reconnect that swallowed the completion still follows it", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.emit(SOURCE, {
		type: "command/run",
		seq: 6,
		time: CREATED,
		data: { commandId: "handoff", name: "handoff" },
	} as unknown as SessionEvent);

	harness.reload(SOURCE, [launchedEvent(LAUNCHED)]);

	assert.deepEqual(harness.replaced, [{ oldId: SOURCE, newId: LAUNCHED }]);
	assert.deepEqual(harness.held(), []);
});

test("a reload does not follow a handoff that is not running", () => {
	const harness = setup();
	harness.retain([SOURCE]);

	harness.reload(SOURCE, [launchedEvent(LAUNCHED)]);

	assert.deepEqual(harness.replaced, []);
});

test("a released session stops watching", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.release(SOURCE);

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.replaced, []);
});

test("a bare /handoff lists the catalog and submits the pick as an argued line", async () => {
	const harness = setup();
	const [decoration] = harness.decorations;
	const session = { sessionId: SOURCE };

	assert.equal(decoration.name, "handoff");
	assert.deepEqual(await decoration.ui.options(session), [
		{
			id: "google/gemini-4",
			label: "Gemini 4",
			group: { name: "google", label: "Google" },
			active: true,
		},
		{
			id: "openrouter/baidu/ernie",
			label: "Ernie",
			group: { name: "openrouter", label: "OpenRouter" },
		},
	]);

	await decoration.ui.onSelect({ id: "openrouter/baidu/ernie" }, session);

	assert.deepEqual(harness.commands, [
		{ id: SOURCE, line: "/handoff openrouter/baidu/ernie" },
	]);
});

test("without a current model no picker row is marked active", async () => {
	const harness = setup(null);
	const [decoration] = harness.decorations;

	const options = await decoration.ui.options({ sessionId: SOURCE });

	assert.equal(JSON.stringify(options).includes("active"), false);
});

test("handoff ring falls back to empty config when the page global is absent", () => {
	const store = globalThis as unknown as Record<string, unknown>;
	const had = Object.hasOwn(store, CONFIG_GLOBAL);
	const prev = store[CONFIG_GLOBAL];
	delete store[CONFIG_GLOBAL];
	try {
		const harness = setup();
		assert.equal(harness.ringInjects.length, 1);
		const injected = harness.ringInjects[0]();
		assert.deepEqual(injected.config, {});
		assert.deepEqual(
			resolveLimits(injected.config as never, undefined),
			BUILTIN_LIMITS,
		);
	} finally {
		if (had) store[CONFIG_GLOBAL] = prev;
		else delete store[CONFIG_GLOBAL];
	}
});

test("handoff ring forwards the injected page global when present", () => {
	const store = globalThis as unknown as Record<string, unknown>;
	const had = Object.hasOwn(store, CONFIG_GLOBAL);
	const prev = store[CONFIG_GLOBAL];
	const configured = { defaults: { warmSoft: 50_000 } };
	store[CONFIG_GLOBAL] = configured;
	try {
		const harness = setup();
		assert.deepEqual(harness.ringInjects[0]().config, configured);
	} finally {
		if (had) store[CONFIG_GLOBAL] = prev;
		else delete store[CONFIG_GLOBAL];
	}
});

test("remote.dshAcp streams live contextUsage updates and aborts cleanly", async () => {
	const harness = setup();
	const received: (AcpUsage | undefined)[] = [];
	const signals: AbortSignal[] = [];
	let releaseSecondFrame!: () => void;
	let bothDelivered!: () => void;
	const delivered = new Promise<void>((resolve) => {
		bothDelivered = resolve;
	});

	const dshAcp = {
		agentSessionFollow: (_id: string, signal: AbortSignal) => {
			signals.push(signal);
			return {
				async *[Symbol.asyncIterator]() {
					yield {
						type: "opened",
						snapshot: { contextUsage: null },
					};
					yield {
						type: "changed",
						snapshot: { contextUsage: { used: 180_000, size: 1_000_000 } },
					};
					bothDelivered();
					await new Promise<void>((resolve) => {
						releaseSecondFrame = resolve;
					});
				},
			};
		},
	};
	harness.ctx.provide("remote", { dshAcp } as never);
	harness.ctx.provide("remote:dshAcp", dshAcp as never);

	try {
		await new Promise((resolve) => setImmediate(resolve));
		const subscribe = currentAcpUsageSubscriber();
		assert.ok(subscribe !== undefined);

		const stop = subscribe(SOURCE, (usage) => {
			received.push(usage);
		});
		await delivered;

		assert.deepEqual(received, [undefined, { used: 180_000, size: 1_000_000 }]);
		assert.equal(signals[0].aborted, false);
		stop();
		assert.equal(signals[0].aborted, true);
		releaseSecondFrame();

		let resets = 0;
		const off = subscribeAcpUsageSubscriber(() => {
			resets += 1;
		});
		harness.ctx.emit("connection/reset");
		off();
		assert.equal(resets, 1);
		assert.notEqual(currentAcpUsageSubscriber(), subscribe);
	} finally {
		await harness.ctx.fiber.dispose();
	}
	assert.equal(currentAcpUsageSubscriber(), undefined);
});

test("remote.dshAcp absorbs stream failures without unhandled rejections", async (t) => {
	const harness = setup();
	const warnMock = t.mock.method(console, "warn", () => {});
	let unhandled = false;
	const onUnhandled = () => {
		unhandled = true;
	};
	process.on("unhandledRejection", onUnhandled);
	const dshAcp = {
		agentSessionFollow: () => ({
			[Symbol.asyncIterator]: () => ({
				async next() {
					throw new Error("stream dropped");
				},
			}),
		}),
	};
	harness.ctx.provide("remote", { dshAcp } as never);
	harness.ctx.provide("remote:dshAcp", dshAcp as never);

	try {
		await new Promise((resolve) => setImmediate(resolve));
		const subscribe = currentAcpUsageSubscriber();
		assert.ok(subscribe !== undefined);
		const stop = subscribe(SOURCE, () => {});
		for (let i = 0; i < 5 && warnMock.mock.calls.length === 0; i++) {
			await new Promise((resolve) => setImmediate(resolve));
		}
		stop();
		assert.equal(unhandled, false);
		const warnings = warnMock.mock.calls.filter(
			(call) => call.arguments[0] === "session-handoff: ACP usage unavailable",
		);
		assert.equal(warnings.length, 1);
		assert.match(String(warnings[0].arguments[1]), /stream dropped/);
	} finally {
		process.off("unhandledRejection", onUnhandled);
		await harness.ctx.fiber.dispose();
	}
});

test("unsent plain draft, mentions, and quotes move from source to launched session", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	const draft =
		"> quoted line\ncheck @src/index.ts and @[prev](dsh-session:123)";
	harness.setInputState(SOURCE, { draft });

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, [{ id: SOURCE, text: "" }]);
	assert.deepEqual(harness.draftInitializations, [
		{
			id: LAUNCHED,
			options: { prompt: draft, whenDraftExists: "keep" },
		},
	]);
	assert.deepEqual(harness.notices, []);
});

test("whitespace-only drafts are not carried over", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.setInputState(SOURCE, { draft: "   \n\t  " });

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, []);
	assert.deepEqual(harness.draftInitializations, []);
	assert.deepEqual(harness.notices, []);
});

test("unconsumed /handoff command drafts and prefixes are not carried over", () => {
	for (const draft of [
		"/",
		"/h",
		"/ha",
		"/han",
		" /han ",
		"/Han",
		"/handof",
		"/handoff",
		" /handoff",
		"/handoff google/gemini-4",
		"\t/handoff google/gemini-4",
	]) {
		const harness = setup();
		harness.retain([SOURCE]);
		harness.setInputState(SOURCE, { draft });

		harness.emit(SOURCE, launchedEvent(LAUNCHED));

		assert.deepEqual(harness.setDraftCalls, []);
		assert.deepEqual(harness.draftInitializations, []);
		assert.deepEqual(harness.notices, []);
	}
});

test("non-prefix slash drafts and /han with trailing text still carry over", () => {
	for (const draft of ["/help", "/Users/foo/bar.ts", "/han keep this"]) {
		const harness = setup();
		harness.retain([SOURCE]);
		harness.setInputState(SOURCE, { draft });

		harness.emit(SOURCE, launchedEvent(LAUNCHED));

		assert.deepEqual(harness.setDraftCalls, [{ id: SOURCE, text: "" }]);
		assert.deepEqual(harness.draftInitializations, [
			{
				id: LAUNCHED,
				options: { prompt: draft, whenDraftExists: "keep" },
			},
		]);
		assert.deepEqual(harness.notices, []);
	}
});

test("non-plain submit phases are not carried over", () => {
	for (const phase of ["adjudicating", "submitting", "sending"] as const) {
		const harness = setup();
		harness.retain([SOURCE]);
		harness.setInputState(SOURCE, {
			draft: "in flight text",
			phase,
			attachmentIds: ["att-1" as DraftAttachmentId],
		});

		harness.emit(SOURCE, launchedEvent(LAUNCHED));

		assert.deepEqual(harness.setDraftCalls, []);
		assert.deepEqual(harness.draftInitializations, []);
		assert.deepEqual(harness.notices, []);
	}
});

test("a draft that starts with a command chip is carried over", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.setInputState(SOURCE, {
		draft: "/goal ship it",
		phase: "claimed",
	});

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, [{ id: SOURCE, text: "" }]);
	assert.deepEqual(harness.draftInitializations, [
		{
			id: LAUNCHED,
			options: { prompt: "/goal ship it", whenDraftExists: "keep" },
		},
	]);
});

test("attachments are not carried over and trigger an info notice on the new session", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.setInputState(SOURCE, {
		draft: "explain this screenshot",
		attachmentIds: ["att-1" as DraftAttachmentId],
	});

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, [{ id: SOURCE, text: "" }]);
	assert.deepEqual(harness.draftInitializations, [
		{
			id: LAUNCHED,
			options: { prompt: "explain this screenshot", whenDraftExists: "keep" },
		},
	]);
	assert.equal(harness.notices.length, 1);
	assert.equal(harness.notices[0].id, LAUNCHED);
	assert.equal(harness.notices[0].level, "info");
	assert.match(harness.notices[0].text, /not carried over/i);
});

test("attachment-only drafts still notify on the new session without initializing empty text", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.setInputState(SOURCE, {
		draft: "",
		attachmentIds: ["att-1" as DraftAttachmentId],
	});

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, []);
	assert.deepEqual(harness.draftInitializations, []);
	assert.equal(harness.notices.length, 1);
	assert.equal(harness.notices[0].id, LAUNCHED);
	assert.equal(harness.notices[0].level, "info");
});

test("unconsumed /handoff draft with attachments still notifies without carrying /handoff text over", () => {
	const harness = setup();
	harness.retain([SOURCE]);
	harness.setInputState(SOURCE, {
		draft: " /handoff",
		attachmentIds: ["att-1" as DraftAttachmentId],
	});

	harness.emit(SOURCE, launchedEvent(LAUNCHED));

	assert.deepEqual(harness.setDraftCalls, []);
	assert.deepEqual(harness.draftInitializations, []);
	assert.equal(harness.notices.length, 1);
	assert.equal(harness.notices[0].id, LAUNCHED);
	assert.equal(harness.notices[0].level, "info");
	assert.match(harness.notices[0].text, /not carried over/i);
});
