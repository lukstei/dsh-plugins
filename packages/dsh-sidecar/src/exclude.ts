/**
 * Purpose: Decide which sessions never send text to the model.
 * Contract: Pure; workspace paths match by whole segments and `~` expands to the home directory.
 */
import { homedir } from "node:os";
import path from "node:path";
import type { SessionProjectionViewValues } from "@deepseek-ai/dsh-session-projection/types";
import { splitProviderModel } from "@lukstei/dsh-util/model-route";
import { expandHome, isPathWithin } from "@lukstei/dsh-util/paths";
import {
	type SidecarCard,
	type SidecarCommit,
	type SidecarState,
	sidecarCardSchema,
	sidecarCommitSchema,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { z } from "zod";

export const sidecarViewSchema = sidecarCardSchema
	.extend({
		awaitingRequest: z.literal(true).optional(),
		awaitingOutcome: z.literal(true).optional(),
		commits: z.array(sidecarCommitSchema).readonly(),
		liveTurn: z.number().int().nonnegative().nullable(),
	})
	.nullable();

export interface ExcludeConfig {
	readonly providers: readonly string[];
	readonly models: readonly string[];
	readonly workspaces: readonly string[];
}

/**
 * Reject exclusion entries that would silently match nothing (or the wrong tree).
 * @param exclude - configured providers, routes and workspaces.
 * @param home - home directory used for `~` expansion.
 * @throws naming the offending entry: empty, a workspace that is not absolute after `~`
 *   expansion (a relative one would resolve against the host's cwd), or a model that is not "provider/model".
 */
export function assertExcludeValid(
	exclude: ExcludeConfig,
	home: string = homedir(),
): void {
	const fields: [string, readonly string[]][] = [
		["providers", exclude.providers],
		["models", exclude.models],
		["workspaces", exclude.workspaces],
	];
	for (const [field, entries] of fields) {
		if (entries.some((entry) => entry.trim() === "")) {
			throw new Error(`sidecar: exclude.${field} has an empty entry`);
		}
	}
	for (const model of exclude.models) {
		if (splitProviderModel(model) === undefined) {
			throw new Error(
				`sidecar: exclude.models entry "${model}" must be "<provider>/<model>"`,
			);
		}
	}
	for (const entry of exclude.workspaces) {
		if (!path.isAbsolute(expandHome(entry, home))) {
			throw new Error(
				`sidecar: exclude.workspaces entry "${entry}" must be absolute or start with "~/"`,
			);
		}
	}
}

/**
 * Check every route the session ever used.
 * @param routes - `"provider/model"` entries from the session's request headers.
 * @param exclude - configured providers and routes.
 * @returns whether any recorded route is excluded; history keeps an excluded route sticky.
 */
export function isRouteExcluded(
	routes: readonly string[],
	exclude: ExcludeConfig,
): boolean {
	return routes.some(
		(route) =>
			exclude.models.includes(route) ||
			exclude.providers.includes(routeProvider(route)),
	);
}

/**
 * Check one directory against the excluded workspaces.
 * @param cwd - absolute directory, or null when the session has none.
 * @param exclude - configured workspaces; `~` expands to `home`.
 * @param home - home directory used for `~` expansion.
 * @returns whether `cwd` is the workspace itself or lies inside it.
 */
export function isWorkspaceExcluded(
	cwd: string | null,
	exclude: ExcludeConfig,
	home: string = homedir(),
): boolean {
	if (cwd === null) return false;
	// edge case: `isPathWithin` is lexical, so resolve away trailing slashes and `..` first.
	const target = path.resolve(cwd);
	return exclude.workspaces.some((entry) =>
		isPathWithin(target, path.resolve(expandHome(entry, home))),
	);
}

/**
 * Check the history-derived exclusion only (safe for a projection view).
 * @param state - sidecar state with the recorded routes and header cwd.
 * @param exclude - configured providers, routes, and workspaces.
 * @param home - home directory used for `~` expansion.
 * @returns whether the session's route history or header cwd is excluded.
 */
export function isHistoryExcluded(
	state: Pick<SidecarState, "routes" | "cwd">,
	exclude: ExcludeConfig,
	home: string = homedir(),
): boolean {
	return (
		isRouteExcluded(state.routes, exclude) ||
		isWorkspaceExcluded(state.cwd, exclude, home)
	);
}

/**
 * Check both the header cwd and the session's current working directory.
 * @param state - sidecar state with the recorded routes and header cwd.
 * @param currentCwd - effective working directory at call time.
 * @param exclude - configured providers, routes, and workspaces.
 * @param home - home directory used for `~` expansion.
 * @returns whether any exclusion rule matches.
 */
export function isSessionExcluded(
	state: Pick<SidecarState, "routes" | "cwd">,
	currentCwd: string,
	exclude: ExcludeConfig,
	home: string = homedir(),
): boolean {
	return (
		isHistoryExcluded(state, exclude, home) ||
		isWorkspaceExcluded(currentCwd, exclude, home)
	);
}

// The human message array stays stable across assistant-only events.
const pendingViews = new WeakMap<
	readonly string[],
	{
		card: SidecarState["card"];
		admitted: boolean;
		outcome: boolean;
		commits: readonly SidecarCommit[];
		view: SessionProjectionViewValues["sidecar"];
	}
>();

type SidecarView = NonNullable<SessionProjectionViewValues["sidecar"]>;

/**
 * The card's view with its commits, reused while both are unchanged. The registry
 * publishes on `Object.is`, so a fresh object per event would notify on every message.
 */
const composedViews = new WeakMap<
	SidecarCard,
	{
		commits: readonly SidecarCommit[];
		liveTurn: number | null;
		awaitingOutcome: true | undefined;
		view: SidecarView;
	}
>();

function withCommits(
	card: SidecarCard,
	commits: readonly SidecarCommit[],
	liveTurn: number | null,
	awaitingOutcome?: true,
): SidecarView {
	const cached = composedViews.get(card);
	if (
		cached !== undefined &&
		cached.commits === commits &&
		cached.liveTurn === liveTurn &&
		cached.awaitingOutcome === awaitingOutcome
	)
		return cached.view;
	const view = {
		...card,
		commits,
		liveTurn,
		...(awaitingOutcome === undefined ? {} : { awaitingOutcome }),
	};
	composedViews.set(card, { commits, liveTurn, awaitingOutcome, view });
	return view;
}

/** Project the admitted request marker only while its matching summary is missing. */
export function sidecarView(
	state: SidecarState,
	exclude: ExcludeConfig,
	home: string = homedir(),
	modelConfigured = true,
): SessionProjectionViewValues["sidecar"] {
	if (
		state.sourceExcluded ||
		isHistoryExcluded(state, exclude, home) ||
		isWorkspaceExcluded(state.currentCwd ?? null, exclude, home)
	)
		return null;
	const { card, commits, pendingRequest, pendingOutcome } = state;
	if (card === null) return null;
	// The card's live group follows the session, not the summarizer: the newest human turn
	// is known even before its block is written, and the handoff brief turn never counts.
	const liveTurn =
		state.exchanges.findLast(({ user }) => user.length > 0)?.turn ?? null;
	if (!modelConfigured) return withCommits(card, commits, liveTurn);
	const exchange = state.exchanges.findLast(({ user }) => user.length > 0);
	if (exchange?.revision === undefined)
		return withCommits(card, commits, liveTurn);
	const current = card.current;
	const matchingTurn = current?.turn === exchange.turn;
	// The marker is only projected while it still names the newest revision's missing
	// outcome: a landed outcome, or a marker left by an older turn, adds nothing.
	const outcomePending =
		pendingOutcome?.turn === exchange.turn &&
		pendingOutcome.revision === exchange.revision &&
		!(matchingTurn && current?.outcomeRevision === exchange.revision);
	// The instruction already describes this turn: the card's own block is correct and only
	// the outcome marker is added.
	if (matchingTurn && current.instructionRevision === exchange.revision)
		return withCommits(
			card,
			commits,
			liveTurn,
			outcomePending ? true : undefined,
		);
	const admitted =
		pendingRequest?.revision === exchange.revision &&
		pendingRequest.turn === exchange.turn;
	if (!admitted && pendingRequest === undefined && !outcomePending)
		return withCommits(card, commits, liveTurn);

	const cached = pendingViews.get(exchange.user);
	if (
		cached?.card === card &&
		cached.admitted === admitted &&
		cached.outcome === outcomePending &&
		cached.commits === commits
	)
		return cached.view;
	const { failures, ...history } = card;
	const view = {
		...history,
		...(failures?.turn === exchange.turn &&
		failures.revision === exchange.revision
			? { failures }
			: {}),
		error: null,
		current: {
			turn: exchange.turn,
			instruction: null,
			outcome:
				matchingTurn && current.outcomeRevision === exchange.revision
					? current.outcome
					: null,
			...(matchingTurn &&
			current.outcomeRevision === exchange.revision &&
			current.nextSteps !== undefined
				? { nextSteps: current.nextSteps }
				: {}),
		},
		commits,
		liveTurn,
		...(admitted ? { awaitingRequest: true as const } : {}),
		...(outcomePending ? { awaitingOutcome: true as const } : {}),
	};
	pendingViews.set(exchange.user, {
		card,
		admitted,
		outcome: outcomePending,
		commits,
		view,
	});
	return view;
}

/** Provider ids never contain a slash; model ids may, so split at the first one. */
function routeProvider(route: string): string {
	return splitProviderModel(route)?.provider ?? route;
}
