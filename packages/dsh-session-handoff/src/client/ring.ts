import {
	Button,
	IconGaugeOutlineMedium,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { SessionStandardProps } from "@deepseek-ai/dsh-client-ui-slots";
import type {} from "@deepseek-ai/dsh-session-query";
import type {} from "@deepseek-ai/dsh-token-meter/client";
import {
	createElement,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type LimitsConfig, resolveLimits } from "../limits.ts";
import {
	type AcpUsage,
	currentAcpUsageSubscriber,
	subscribeAcpUsageSubscriber,
} from "./acp-usage.ts";
import { handoffLevel } from "./level.ts";

const COLOR = { soft: "#d9a400", strong: "#d62839" } as const;

/** Gauge icon beside the send button once the session is big enough that `/handoff` pays off. */
export function HandoffRing({
	sessionId,
	useProjection,
	useSession,
	onHandoff,
	loadRoute,
	config,
}: Pick<SessionStandardProps, "sessionId" | "useProjection" | "useSession"> & {
	onHandoff: (sessionId: SessionStandardProps["sessionId"]) => Promise<void>;
	/** The session's current provider and model, which select its limits. */
	loadRoute: (
		sessionId: SessionStandardProps["sessionId"],
	) => Promise<{ provider: string; model: string } | undefined>;
	config: LimitsConfig;
}) {
	const pressure = useProjection("contextPressure");
	const listMetadata = useProjection("sessionListMetadata");
	const running = useSession((session) => session.running);
	const [acpState, setAcpState] = useState<
		| {
				readonly sessionId: SessionStandardProps["sessionId"];
				readonly usage: AcpUsage | undefined;
		  }
		| undefined
	>(undefined);
	const [routeState, setRouteState] = useState<
		| {
				readonly sessionId: SessionStandardProps["sessionId"];
				readonly route: { provider: string; model: string } | undefined;
		  }
		| undefined
	>(undefined);
	const [cold, setCold] = useState(false);
	const [pendingSession, setPendingSession] = useState<
		SessionStandardProps["sessionId"] | undefined
	>(undefined);

	// ACP agents report occupancy to the adapter, never to DSH's `contextPressure`; follow live
	// frames across turns. The subscriber is unset (so this is a no-op) without the adapter.
	const subscribeUsage = useSyncExternalStore(
		subscribeAcpUsageSubscriber,
		currentAcpUsageSubscriber,
	);
	useEffect(() => {
		if (subscribeUsage === undefined) return;
		let live = true;
		const off = subscribeUsage(sessionId, (usage) => {
			if (live) setAcpState({ sessionId, usage });
		});
		return () => {
			live = false;
			off();
		};
	}, [sessionId, subscribeUsage]);

	// The model can change between turns, so re-read it whenever a turn settles.
	useEffect(() => {
		if (running) return;
		let live = true;
		void loadRoute(sessionId)
			.then((current) => {
				if (live) setRouteState({ sessionId, route: current });
			})
			.catch(() => {
				// edge case: addressed subagent sessions or transient catalog errors keep built-in limits.
			});
		return () => {
			live = false;
		};
	}, [sessionId, running, loadRoute]);
	const acp =
		subscribeUsage !== undefined &&
		acpState !== undefined &&
		acpState.sessionId === sessionId
			? acpState.usage
			: undefined;
	const route =
		routeState !== undefined && routeState.sessionId === sessionId
			? routeState.route
			: undefined;
	const limits = resolveLimits(config, route);

	const tokens =
		pressure !== undefined && pressure.pressureTokens !== undefined
			? pressure.pressureTokens
			: acp === undefined
				? undefined
				: acp.used;
	const window =
		pressure !== undefined && pressure.contextWindow !== undefined
			? pressure.contextWindow
			: acp === undefined
				? undefined
				: acp.size;

	const lastPromptAt =
		listMetadata === undefined ? null : listMetadata.lastPromptAt;
	const activityRef = useRef<{
		sessionId: SessionStandardProps["sessionId"];
		tokens: number | undefined;
		wasRunning: boolean;
		touchedAt: number | undefined;
	}>({
		sessionId,
		tokens: undefined,
		wasRunning: false,
		touchedAt: undefined,
	});

	// Running turns and subsequent token changes mean the cache was just touched; otherwise
	// derive idle time since `lastPromptAt` so reopening an already-cold session shows cold state immediately.
	useEffect(() => {
		if (activityRef.current.sessionId !== sessionId) {
			activityRef.current = {
				sessionId,
				tokens: undefined,
				wasRunning: false,
				touchedAt: undefined,
			};
		}
		const activity = activityRef.current;
		const now = Date.now();
		if (running) {
			activity.wasRunning = true;
			activity.touchedAt = now;
			activity.tokens = tokens;
			setCold(false);
			return;
		}
		if (
			activity.wasRunning ||
			(activity.tokens !== undefined &&
				tokens !== undefined &&
				activity.tokens !== tokens)
		) {
			activity.wasRunning = false;
			activity.touchedAt = now;
		}
		activity.tokens = tokens;

		const warmSince =
			activity.touchedAt !== undefined
				? activity.touchedAt
				: lastPromptAt === null
					? undefined
					: lastPromptAt;
		const delay =
			warmSince === undefined
				? limits.cacheTtlMs
				: warmSince + limits.cacheTtlMs - now;
		if (delay <= 0) {
			setCold(true);
			return;
		}
		setCold(false);
		const timer = setTimeout(() => setCold(true), delay);
		return () => clearTimeout(timer);
	}, [sessionId, tokens, running, limits.cacheTtlMs, lastPromptAt]);

	const level = handoffLevel(tokens, window, cold, limits);
	if (level === "none" || tokens === undefined) return null;
	const k = Math.round(tokens / 1000);
	const pending = pendingSession === sessionId;
	const isDisabled = running || pending;
	const startHandoff = async (): Promise<void> => {
		if (isDisabled) return;
		setPendingSession(sessionId);
		try {
			await onHandoff(sessionId);
		} catch (error: unknown) {
			console.error("session-handoff: handoff failed", error);
		} finally {
			setPendingSession((current) =>
				current === sessionId ? undefined : current,
			);
		}
	};
	const hint = cold
		? "cache is cold, a fresh session is cheaper now"
		: "consider a fresh session";
	const action = pending
		? "Handing off…"
		: running
			? "Wait for the current turn to finish to hand off (/handoff)"
			: "Click to hand off (/handoff)";
	const label = `Context ${k}k tokens: ${hint}. ${action}`;
	return createElement(Tooltip, {
		label,
		side: "top",
		portal: true,
		// Disabled native buttons omit mouseleave, so close Tooltip from state.
		disabled: isDisabled,
		// biome-ignore lint/correctness/noChildrenProp: Tooltip types `children` as a required prop, which createElement's 3rd argument does not satisfy
		children: createElement(Button, {
			variant: "ghost",
			size: "sm",
			disabled: isDisabled,
			title: isDisabled ? label : undefined,
			"aria-label": label,
			// the icon strokes with currentColor; 28px square instead of the text-button padding
			style: { color: COLOR[level], padding: 0, width: 28 },
			icon: createElement(IconGaugeOutlineMedium, { size: 16 }),
			onClick: () => void startHandoff(),
		}),
	});
}
