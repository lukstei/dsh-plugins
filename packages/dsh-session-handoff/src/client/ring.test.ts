import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { LimitsConfig } from "../limits.ts";
import { setAcpUsageSubscriber } from "./acp-usage.ts";

const states: unknown[] = [];
const refs: { current: unknown }[] = [];
const effects: (() => unknown)[] = [];
let cursor = 0;
let refCursor = 0;

interface VNode {
	readonly type: unknown;
	readonly props: Record<string, unknown>;
}

mock.module("react", {
	namedExports: {
		createElement: (type: unknown, props: Record<string, unknown>): VNode => ({
			type,
			props,
		}),
		useState: <T>(initial: T): [T, (next: T | ((prev: T) => T)) => void] => {
			const idx = cursor++;
			if (!(idx in states)) states[idx] = initial;
			const setState = (next: T | ((prev: T) => T)): void => {
				const prev = states[idx] as T;
				states[idx] =
					typeof next === "function" ? (next as (value: T) => T)(prev) : next;
			};
			return [states[idx] as T, setState];
		},
		useEffect: (fn: () => unknown): void => {
			effects.push(fn);
		},
		useRef: <T>(initial: T): { current: T } => {
			const idx = refCursor++;
			if (!(idx in refs)) refs[idx] = { current: initial };
			return refs[idx] as { current: T };
		},
		useSyncExternalStore: <T>(
			_subscribe: (listener: () => void) => () => void,
			getSnapshot: () => T,
		): T => getSnapshot(),
	},
});

const ButtonMarker = Symbol("Button");
const TooltipMarker = Symbol("Tooltip");
const IconMarker = Symbol("Icon");

mock.module("@deepseek-ai/dsh-client-ui-primitives", {
	namedExports: {
		Button: ButtonMarker,
		Tooltip: TooltipMarker,
		IconGaugeOutlineMedium: IconMarker,
	},
});

const { HandoffRing } = await import("./ring.ts");

const SESSION_A = "11111111-2222-3333-4444-555555555555" as SessionId;
const SESSION_B = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" as SessionId;

function resetHooks(): void {
	states.length = 0;
	refs.length = 0;
	effects.length = 0;
	cursor = 0;
	refCursor = 0;
}

function flushEffects(prevCleanups: (() => void)[] = []): (() => void)[] {
	for (const cleanup of prevCleanups) cleanup();
	const nextCleanups: (() => void)[] = [];
	for (const fn of effects) {
		const cleanup = fn();
		if (typeof cleanup === "function") nextCleanups.push(cleanup as () => void);
	}
	return nextCleanups;
}

function renderRing(opts: {
	sessionId?: SessionId;
	tokens: number | undefined;
	contextWindow?: number;
	lastPromptAt?: number | null | "omitted";
	running: boolean;
	onHandoff?: (id: SessionId) => Promise<void>;
	loadRoute?: () => Promise<{ provider: string; model: string } | undefined>;
	config?: LimitsConfig;
}): VNode | null {
	cursor = 0;
	refCursor = 0;
	effects.length = 0;
	const result = HandoffRing({
		sessionId: opts.sessionId ?? SESSION_A,
		useProjection: ((key: string) => {
			if (key === "contextPressure") {
				return {
					pressureTokens: opts.tokens,
					contextWindow: opts.contextWindow ?? 1_000_000,
				};
			}
			if (key === "sessionListMetadata") {
				return opts.lastPromptAt === "omitted"
					? undefined
					: { blank: false, lastPromptAt: opts.lastPromptAt ?? null };
			}
			return undefined;
		}) as never,
		useSession: ((selector: (session: { running: boolean }) => unknown) =>
			selector({ running: opts.running })) as never,
		onHandoff: opts.onHandoff ?? (async () => {}),
		loadRoute: opts.loadRoute ?? (async () => undefined),
		config: opts.config ?? {},
	});
	return result as unknown as VNode | null;
}

function buttonOf(tooltip: VNode): VNode {
	assert.equal(tooltip.type, TooltipMarker);
	const button = tooltip.props.children as VNode;
	assert.equal(button.type, ButtonMarker);
	return button;
}

test("HandoffRing returns null below threshold", () => {
	resetHooks();
	const node = renderRing({ tokens: 50_000, running: false });
	assert.equal(node, null);
});

test("HandoffRing renders enabled button and tooltip when idle above threshold", () => {
	resetHooks();
	const tooltip = renderRing({ tokens: 120_000, running: false });
	assert.ok(tooltip !== null);
	const button = buttonOf(tooltip);

	assert.equal(tooltip.props.disabled, false);
	assert.equal(button.props.disabled, false);
	assert.equal(button.props.title, undefined);
	assert.match(
		String(button.props["aria-label"]),
		/^Context 120k tokens: consider a fresh session\. Click to hand off \(\/handoff\)$/,
	);
});

test("HandoffRing disables button and tooltip with title fallback while running", () => {
	resetHooks();
	let calls = 0;
	const tooltip = renderRing({
		tokens: 120_000,
		running: true,
		onHandoff: async () => {
			calls += 1;
		},
	});
	assert.ok(tooltip !== null);
	const button = buttonOf(tooltip);

	assert.equal(tooltip.props.disabled, true);
	assert.equal(button.props.disabled, true);
	assert.match(
		String(button.props["aria-label"]),
		/Wait for the current turn to finish to hand off \(\/handoff\)$/,
	);
	assert.equal(button.props.title, button.props["aria-label"]);

	(button.props.onClick as () => void)();
	assert.equal(calls, 0);
});

test("HandoffRing blocks duplicate clicks while pending and recovers on rejection", async (t) => {
	resetHooks();
	const errorMock = t.mock.method(console, "error", () => {});
	let rejectHandoff!: (err: Error) => void;
	let calls = 0;
	const onHandoff = () => {
		calls += 1;
		return new Promise<void>((_resolve, reject) => {
			rejectHandoff = reject;
		});
	};

	const initial = renderRing({ tokens: 120_000, running: false, onHandoff });
	assert.ok(initial !== null);
	(buttonOf(initial).props.onClick as () => void)();

	const pendingTree = renderRing({
		tokens: 120_000,
		running: false,
		onHandoff,
	});
	assert.ok(pendingTree !== null);
	const pendingButton = buttonOf(pendingTree);
	assert.equal(pendingTree.props.disabled, true);
	assert.equal(pendingButton.props.disabled, true);
	assert.match(String(pendingButton.props["aria-label"]), /Handing off…$/);
	assert.equal(pendingButton.props.title, pendingButton.props["aria-label"]);

	(pendingButton.props.onClick as () => void)();
	assert.equal(calls, 1);

	rejectHandoff(new Error("boom"));
	await new Promise((resolve) => setImmediate(resolve));

	const recovered = renderRing({
		tokens: 120_000,
		running: false,
		onHandoff,
	});
	assert.ok(recovered !== null);
	assert.equal(recovered.props.disabled, false);
	assert.equal(buttonOf(recovered).props.disabled, false);
	const handoffErrors = errorMock.mock.calls.filter(
		(call) => call.arguments[0] === "session-handoff: handoff failed",
	);
	assert.equal(handoffErrors.length, 1);
});

test("HandoffRing scopes pending state to the clicked sessionId", async () => {
	resetHooks();
	let resolveHandoff!: () => void;
	const onHandoff = () =>
		new Promise<void>((resolve) => {
			resolveHandoff = resolve;
		});

	const treeA = renderRing({
		sessionId: SESSION_A,
		tokens: 120_000,
		running: false,
		onHandoff,
	});
	assert.ok(treeA !== null);
	(buttonOf(treeA).props.onClick as () => void)();

	const treeB = renderRing({
		sessionId: SESSION_B,
		tokens: 120_000,
		running: false,
		onHandoff,
	});
	assert.ok(treeB !== null);
	assert.equal(buttonOf(treeB).props.disabled, false);

	resolveHandoff();
	await new Promise((resolve) => setImmediate(resolve));
});

test("HandoffRing honours configured limits", () => {
	resetHooks();
	const node = renderRing({
		tokens: 50_000,
		running: false,
		config: { defaults: { warmSoft: 40_000, warmStrong: 60_000 } },
	});
	assert.ok(node !== null);
});

test("HandoffRing absorbs a rejected loadRoute without an unhandled rejection", async () => {
	resetHooks();
	let unhandled = false;
	const onUnhandled = () => {
		unhandled = true;
	};
	process.on("unhandledRejection", onUnhandled);
	try {
		const node = renderRing({
			tokens: 120_000,
			running: false,
			loadRoute: async () => {
				throw new Error("subagent unavailable");
			},
		});
		assert.ok(node !== null);
		const cleanups: (() => void)[] = [];
		for (const fn of effects) {
			const cleanup = fn();
			if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
		}
		await new Promise((resolve) => setImmediate(resolve));
		for (const cleanup of cleanups) cleanup();
		assert.equal(unhandled, false);
	} finally {
		process.off("unhandledRejection", onUnhandled);
	}
});

test("HandoffRing receives live ACP usage updates while running", () => {
	resetHooks();
	const listeners = new Map<
		string,
		(usage: { used: number; size: number } | undefined) => void
	>();
	setAcpUsageSubscriber((id, onUsage) => {
		listeners.set(id, onUsage);
		return () => {
			listeners.delete(id);
		};
	});
	let cleanups: (() => void)[] = [];
	try {
		assert.equal(renderRing({ tokens: undefined, running: true }), null);
		cleanups = flushEffects(cleanups);

		const onUsage = listeners.get(SESSION_A);
		assert.ok(onUsage !== undefined);
		onUsage({ used: 180_000, size: 1_000_000 });

		const tooltip = renderRing({ tokens: undefined, running: true });
		assert.ok(tooltip !== null);
		const button = buttonOf(tooltip);
		assert.equal(button.props.disabled, true);
		assert.match(String(button.props["aria-label"]), /^Context 180k tokens/);
	} finally {
		for (const cleanup of cleanups) cleanup();
		setAcpUsageSubscriber(undefined);
	}
});

test("HandoffRing discards prior session ACP usage and route immediately on sessionId change", async () => {
	resetHooks();
	const listeners = new Map<
		string,
		(usage: { used: number; size: number } | undefined) => void
	>();
	setAcpUsageSubscriber((id, onUsage) => {
		listeners.set(id, onUsage);
		return () => {
			listeners.delete(id);
		};
	});
	const config: LimitsConfig = {
		providers: { custom: { warmSoft: 40_000, warmStrong: 60_000 } },
	};
	let cleanups: (() => void)[] = [];
	try {
		assert.equal(
			renderRing({
				sessionId: SESSION_A,
				tokens: undefined,
				running: false,
				config,
				loadRoute: async () => ({ provider: "custom", model: "m1" }),
			}),
			null,
		);
		cleanups = flushEffects(cleanups);
		await new Promise((resolve) => setImmediate(resolve));
		listeners.get(SESSION_A)?.({ used: 50_000, size: 1_000_000 });

		const activeA = renderRing({
			sessionId: SESSION_A,
			tokens: undefined,
			running: false,
			config,
		});
		assert.ok(activeA !== null);

		// Switching to SESSION_B with pressure below default threshold drops SESSION_A's ACP usage & route immediately.
		const switchedB = renderRing({
			sessionId: SESSION_B,
			tokens: 50_000,
			running: false,
			config,
		});
		assert.equal(switchedB, null);
	} finally {
		for (const cleanup of cleanups) cleanup();
		setAcpUsageSubscriber(undefined);
	}
});

test("HandoffRing marks idle sessions cold immediately from lastPromptAt across initial ACP snapshot arrival", () => {
	resetHooks();
	const listeners = new Map<
		string,
		(usage: { used: number; size: number } | undefined) => void
	>();
	setAcpUsageSubscriber((id, onUsage) => {
		listeners.set(id, onUsage);
		return () => {
			listeners.delete(id);
		};
	});
	const config: LimitsConfig = {
		defaults: {
			warmSoft: 150_000,
			warmStrong: 250_000,
			coldSoft: 120_000,
			coldStrong: 200_000,
			cacheTtlMs: 300_000,
		},
	};
	const stalePromptAt = Date.now() - 400_000;
	let cleanups: (() => void)[] = [];
	try {
		assert.equal(
			renderRing({
				tokens: undefined,
				lastPromptAt: stalePromptAt,
				running: false,
				config,
			}),
			null,
		);
		cleanups = flushEffects(cleanups);

		// Initial ACP snapshot (undefined -> 130k, between coldSoft 120k and warmSoft 150k) must stay cold.
		listeners.get(SESSION_A)?.({ used: 130_000, size: 1_000_000 });
		renderRing({
			tokens: undefined,
			lastPromptAt: stalePromptAt,
			running: false,
			config,
		});
		cleanups = flushEffects(cleanups);

		const tooltip = renderRing({
			tokens: undefined,
			lastPromptAt: stalePromptAt,
			running: false,
			config,
		});
		assert.ok(tooltip !== null);
		assert.match(
			String(buttonOf(tooltip).props["aria-label"]),
			/cache is cold, a fresh session is cheaper now/,
		);
	} finally {
		for (const cleanup of cleanups) cleanup();
		setAcpUsageSubscriber(undefined);
	}
});

test("HandoffRing resets warm timer for full cacheTtlMs when a running turn finishes", (t) => {
	resetHooks();
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
	const config: LimitsConfig = {
		defaults: {
			warmSoft: 150_000,
			warmStrong: 250_000,
			coldSoft: 120_000,
			coldStrong: 200_000,
			cacheTtlMs: 300_000,
		},
	};
	let cleanups: (() => void)[] = [];
	try {
		// Even with an old lastPromptAt (prompt started >5m ago), a running turn keeps the cache warm.
		assert.equal(
			renderRing({
				tokens: 130_000,
				lastPromptAt: 0,
				running: true,
				config,
			}),
			null,
		);
		cleanups = flushEffects(cleanups);

		// Turn finishes at t = 1_000_000: stays warm for the full cacheTtlMs (300_000 ms).
		assert.equal(
			renderRing({
				tokens: 130_000,
				lastPromptAt: 0,
				running: false,
				config,
			}),
			null,
		);
		cleanups = flushEffects(cleanups);

		t.mock.timers.tick(299_999);
		assert.equal(
			renderRing({
				tokens: 130_000,
				lastPromptAt: 0,
				running: false,
				config,
			}),
			null,
		);

		t.mock.timers.tick(1);
		const tooltip = renderRing({
			tokens: 130_000,
			lastPromptAt: 0,
			running: false,
			config,
		});
		assert.ok(tooltip !== null);
		assert.match(
			String(buttonOf(tooltip).props["aria-label"]),
			/cache is cold, a fresh session is cheaper now/,
		);
	} finally {
		for (const cleanup of cleanups) cleanup();
	}
});
