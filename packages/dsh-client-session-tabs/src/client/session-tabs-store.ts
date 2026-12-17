/**
 * Purpose: Own the one session the workspace shows, its overlay windows and the native-view flag.
 * Contract:
 * - Inputs: Session IDs, the ISessions controller, panel and native-view callbacks.
 * - Outputs: Observable SessionTabsState.
 * - Errors: Throws when sessions are unavailable or a session cannot be retained.
 */
import type {
	ISessions,
	SessionReference,
	SessionTarget,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	ISessionTabs,
	NextView,
	SessionTabsState,
	TabOverlay,
} from "./contract.ts";
import { buildFileOverlay } from "./file-preview.ts";

export type {
	ISessionTabs,
	NextView,
	SessionTabsState,
	TabOverlay,
} from "./contract.ts";

export const SESSION_TABS_STORAGE_KEY = "dsh-client-session-tabs:state:v1";
/** `sessionStorage`, so each browser tab keeps its own windows across a reload. */
const WINDOWS_STORAGE_KEY = "dsh-client-session-tabs:windows:v1";

interface PersistedSessionTabsState {
	version: 2;
	selectedId: string;
	native: boolean;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	const ancestors = new Set<object>();
	const isJson = (entry: unknown): boolean => {
		if (
			entry === null ||
			typeof entry === "string" ||
			typeof entry === "boolean"
		)
			return true;
		if (typeof entry === "number") return Number.isFinite(entry);
		if (typeof entry !== "object" || ancestors.has(entry)) return false;
		if (
			!Array.isArray(entry) &&
			Object.getPrototypeOf(entry) !== Object.prototype
		)
			return false;
		ancestors.add(entry);
		const valid = Object.values(entry).every(isJson);
		ancestors.delete(entry);
		return valid;
	};
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		isJson(value)
	);
}

function sessionIdOf(target: SessionTarget): SessionId {
	return typeof target === "string" ? target : target.childSessionId;
}

/** Hold a session with its conversation loaded, for the pane or a window. */
function retainConversation(
	sessions: ISessions,
	target: SessionTarget,
): SessionReference {
	return sessions.retain(target, {
		source: "sessionTabs",
		facets: { conversation: true },
	});
}

function isSameWindow(a: TabOverlay, b: TabOverlay): boolean {
	if (a.kind === "session")
		return (
			b.kind === "session" && sessionIdOf(a.target) === sessionIdOf(b.target)
		);
	if (a.kind === "file")
		return (
			b.kind === "file" &&
			a.address === b.address &&
			a.line === b.line &&
			a.endLine === b.endLine
		);
	return (
		b.kind === "slot" &&
		a.slotName === b.slotName &&
		JSON.stringify(a.props) === JSON.stringify(b.props)
	);
}

function releaseWindows(windows: readonly TabOverlay[]): void {
	for (const window of windows) {
		if (window.kind === "session") window.reference.release();
	}
}

function normalizeOverlayBadge(badge: string | undefined): string | undefined {
	if (badge === undefined) return undefined;
	const trimmed = badge.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export class SessionTabsStore implements ISessionTabs {
	private selectedId: SessionId | undefined;
	private native = false;
	/** Subwindows per host session, oldest first; arrays are replaced, never mutated, and never empty. */
	private stacks = new Map<SessionId, readonly TabOverlay[]>();
	private readonly references = new Map<SessionId, SessionReference>();
	private readonly listeners = new Set<() => void>();
	private readonly selectListeners = new Set<(id: SessionId) => void>();
	private sessionsProvider?: () => ISessions;
	private nextView?: (closedId: SessionId) => NextView;
	private navCallbacks?: {
		selectPanel: (id: string | null) => void;
		openSession: (id: SessionId) => void;
		activePanelId: () => string | null;
	};
	/** Set while `close` moves the selection. */
	private closing = false;
	private snapshot: SessionTabsState = {
		selectedId: undefined,
		native: false,
		overlays: new Map(),
		overlayStacks: new Map(),
	};

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getSnapshot = (): SessionTabsState => {
		return this.snapshot;
	};

	onSelect: ISessionTabs["onSelect"] = (listener) => {
		this.selectListeners.add(listener);
		return () => {
			this.selectListeners.delete(listener);
		};
	};

	getReference = (id: SessionId): SessionReference | undefined => {
		return this.references.get(id);
	};

	getOverlay = (id: SessionId): TabOverlay | undefined => {
		return this.stacks.get(id)?.at(-1);
	};

	/** The selected session is what the user is looking at, not covered by another panel. */
	private isOnScreen = (): boolean => {
		const panel = this.navCallbacks?.activePanelId();
		return panel === "session-tabs" || (this.native && panel === null);
	};

	private persist = (): void => {
		if (typeof localStorage === "undefined") return;
		try {
			if (this.selectedId !== undefined) {
				const state: PersistedSessionTabsState = {
					version: 2,
					selectedId: this.selectedId,
					native: this.native,
				};
				localStorage.setItem(SESSION_TABS_STORAGE_KEY, JSON.stringify(state));
			} else {
				localStorage.removeItem(SESSION_TABS_STORAGE_KEY);
			}
		} catch {
			// defensive storage isolation: ignore quota/security errors
		}
	};

	/** Restore the windows and the shown session; a version-1 payload only contributes `selectedId` and `native`. */
	hydrate = (
		sessions: ISessions,
		archivedIds: ReadonlySet<SessionId>,
	): void => {
		if (sessions.list.getSnapshot().phase !== "ready") return;
		this.restoreWindows(sessions);
		if (typeof localStorage === "undefined") return;
		try {
			const raw = localStorage.getItem(SESSION_TABS_STORAGE_KEY);
			if (raw === null) return;
			const data = JSON.parse(raw) as {
				selectedId?: unknown;
				native?: unknown;
			};
			if (typeof data.selectedId !== "string") {
				localStorage.removeItem(SESSION_TABS_STORAGE_KEY);
				return;
			}
			const id = data.selectedId as SessionId;

			const listSnapshot = sessions.list.getSnapshot();
			const exists =
				listSnapshot.byId[id] !== undefined || listSnapshot.ids.includes(id);
			if (!exists || archivedIds.has(id)) {
				localStorage.removeItem(SESSION_TABS_STORAGE_KEY);
				return;
			}

			this.retain(id, sessions);
			this.selectedId = id;
			this.native = data.native === true;
			this.emit();
			// edge case: a panel the user opened while this plugin was still activating outranks the saved view
			if (
				!this.native &&
				this.navCallbacks !== undefined &&
				this.navCallbacks.activePanelId() === null
			) {
				this.navCallbacks.selectPanel("session-tabs");
			}
		} catch (error) {
			// storage isolation: an unreadable snapshot must not break activation
			console.warn("[session-tabs] hydrate failed", error);
		}
	};

	private publish = (): void => {
		this.snapshot = {
			selectedId: this.selectedId,
			native: this.native,
			overlays: new Map(
				[...this.stacks].map(([hostId, stack]) => [
					hostId,
					stack[stack.length - 1],
				]),
			),
			overlayStacks: new Map(this.stacks),
		};
		for (const listener of this.listeners) {
			listener();
		}
	};

	private emit = (): void => {
		this.publish();
		this.persist();
		this.persistWindows();
	};

	private persistWindows = (): void => {
		if (typeof sessionStorage === "undefined") return;
		// a session reference and loaded file text are rebuilt on restore
		const saved = [...this.stacks].map(([hostId, stack]) => [
			hostId,
			stack.map((window) => {
				if (window.kind === "session") {
					const { reference: _reference, ...rest } = window;
					return rest;
				}
				if (window.kind === "file") {
					const { contents: _contents, ...rest } = window;
					return rest;
				}
				return window;
			}),
		]);
		try {
			sessionStorage.setItem(WINDOWS_STORAGE_KEY, JSON.stringify(saved));
		} catch {
			// defensive storage isolation: ignore quota/security errors
		}
	};

	/** Reopen the windows this browser tab had before the plugin or page reloaded. */
	private restoreWindows = (sessions: ISessions): void => {
		if (typeof sessionStorage === "undefined") return;
		try {
			const raw = sessionStorage.getItem(WINDOWS_STORAGE_KEY);
			if (raw === null) return;
			// cast: only persistWindows writes this versioned key
			const saved = JSON.parse(raw) as [
				SessionId,
				(
					| Exclude<TabOverlay, { kind: "session" }>
					| Omit<Extract<TabOverlay, { kind: "session" }>, "reference">
				)[],
			][];
			// edge case: retain publishes the session list synchronously, so the stacks are
			// assigned only once complete
			const restored = saved.map(([hostId, stack]) => {
				const windows = stack.flatMap((window): TabOverlay[] => {
					if (window.kind !== "session") return [window];
					try {
						const reference = retainConversation(sessions, window.target);
						return [{ ...window, reference }];
					} catch (error) {
						console.warn("[session-tabs] window restore failed", error);
						return [];
					}
				});
				return [hostId, windows] as const;
			});
			for (const [hostId, windows] of restored) {
				if (windows.length > 0) this.stacks.set(hostId, windows);
			}
			this.publish();
		} catch (error) {
			// storage isolation: an unreadable snapshot must not break activation
			console.warn("[session-tabs] window restore failed", error);
		}
	};

	setCallbacks = (
		selectPanel: (id: string | null) => void,
		openSession: (id: SessionId) => void,
		sessionsProvider: () => ISessions,
		activePanelId: () => string | null,
	): void => {
		this.navCallbacks = { selectPanel, openSession, activePanelId };
		this.sessionsProvider = sessionsProvider;
	};

	setNextView: ISessionTabs["setNextView"] = (resolve) => {
		this.nextView = resolve;
	};

	private requireSessions = (): ISessions => {
		if (this.sessionsProvider === undefined) {
			throw new Error("SessionTabsStore: ISessions provider not configured");
		}
		return this.sessionsProvider();
	};

	/** The pane a window for `id` belongs to: the shown one when `id` sits in one of its subwindows. */
	private paneOf = (id: SessionId): SessionId => {
		const shown = this.selectedId;
		if (shown === undefined) return id;
		const inShownPane = (this.stacks.get(shown) ?? []).some(
			(window) =>
				window.kind === "session" && sessionIdOf(window.target) === id,
		);
		return inShownPane ? shown : id;
	};

	select: ISessionTabs["select"] = (id) => {
		const sessions = this.requireSessions();
		if (this.selectedId !== id) {
			// edge case: retain throws for an unknown session, so it runs before the switch
			this.retain(id, sessions);
			if (this.selectedId !== undefined) this.release(this.selectedId);
			this.selectedId = id;
		}
		this.native = false;
		for (const listener of this.selectListeners) listener(id);
		this.emit();
		this.navCallbacks?.selectPanel("session-tabs");
	};

	close: ISessionTabs["close"] = (id) => {
		if (this.selectedId !== id) {
			if (!this.stacks.has(id)) return;
			this.discardStack(id);
			this.emit();
			return;
		}
		// edge case: retain, release and discardStack publish the session list synchronously,
		// and its subscriber closes the still-selected session again
		if (this.closing) return;
		const next = this.nextView?.(id) ?? { panelId: null };
		// edge case: a close from the board or settings must not pull the user off it
		const onScreen = this.isOnScreen();
		this.closing = true;
		try {
			if ("sessionId" in next)
				this.retain(next.sessionId, this.requireSessions());
			this.release(id);
			this.discardStack(id);
			this.selectedId = "sessionId" in next ? next.sessionId : undefined;
		} finally {
			this.closing = false;
		}
		this.native = false;
		this.emit();
		if (!onScreen) return;
		this.navCallbacks?.selectPanel(
			"sessionId" in next ? "session-tabs" : next.panelId,
		);
	};

	replace: ISessionTabs["replace"] = (oldId, newId) => {
		if (oldId === newId) return;
		const shown = this.selectedId === oldId;
		// edge case: another panel may cover the workspace; a handoff must not pull the user off it
		const onScreen = shown && this.isOnScreen();
		if (shown) {
			this.retain(newId, this.requireSessions());
			this.selectedId = newId;
			this.native = false;
		}
		this.release(oldId);
		this.discardStack(oldId);
		if (shown) for (const listener of this.selectListeners) listener(newId);
		this.emit();
		if (onScreen) this.navCallbacks?.selectPanel("session-tabs");
	};

	openStandalone: ISessionTabs["openStandalone"] = (id) => {
		const root = this.selectedId;
		if (root === undefined || root === id) return;
		const isWindow = (this.stacks.get(root) ?? []).some(
			(window) =>
				window.kind === "session" && sessionIdOf(window.target) === id,
		);
		if (!isWindow) return;
		const sessions = this.requireSessions();
		const onScreen = this.isOnScreen();
		// edge case: retain throws for a session that is gone, and runs before any view changes
		this.retain(id, sessions);
		this.release(root);
		this.discardStack(root);
		this.selectedId = id;
		this.native = false;
		for (const listener of this.selectListeners) listener(id);
		this.emit();
		if (onScreen) this.navCallbacks?.selectPanel("session-tabs");
	};

	openNative: ISessionTabs["openNative"] = () => {
		const id = this.selectedId;
		if (id === undefined) return;
		this.native = true;
		this.emit();
		if (this.navCallbacks !== undefined) {
			this.navCallbacks.openSession(id);
			this.navCallbacks.selectPanel(null);
		}
	};

	closeNative: ISessionTabs["closeNative"] = () => {
		if (!this.native) return;
		this.native = false;
		this.emit();
		this.navCallbacks?.selectPanel("session-tabs");
	};

	/** Prune deleted or archived sessions once the catalog is ready. */
	syncSessions = (
		sessions: ISessions,
		archivedIds: ReadonlySet<SessionId>,
	): void => {
		const listSnapshot = sessions.list.getSnapshot();
		const checkDeleted = listSnapshot.phase === "ready";
		const isGone = (id: SessionId): boolean =>
			archivedIds.has(id) ||
			(checkDeleted &&
				listSnapshot.byId[id] === undefined &&
				!listSnapshot.ids.includes(id));

		const shown = this.selectedId;
		let changed = false;
		for (const hostId of [...this.stacks.keys()]) {
			if (hostId === shown || !isGone(hostId)) continue;
			this.discardStack(hostId);
			changed = true;
		}
		if (changed) this.emit();
		if (shown !== undefined && isGone(shown)) this.close(shown);
	};

	/** Layer anything over `hostId`'s pane. */
	open: ISessionTabs["open"] = (hostId, target, options) => {
		const pane = this.paneOf(hostId);
		const stack = this.stacks.get(pane);
		const top = stack?.at(-1);
		const from =
			options !== undefined && "stack" in options
				? undefined
				: (options?.from ?? 0);
		// edge case: reopening the window already on top of the kept ones changes nothing
		const keepsTop = from === undefined || (stack?.length ?? 0) <= from + 1;

		if (target.kind === "slot") {
			if (!isJsonObject(target.props))
				throw new TypeError("Session tab overlay props must be a JSON object");
			const { badge, ...rest } = target;
			const normalized = normalizeOverlayBadge(badge);
			const next: TabOverlay = {
				...rest,
				...(normalized !== undefined ? { badge: normalized } : undefined),
			};
			if (top !== undefined && isSameWindow(top, next) && keepsTop) return;
			if (from !== undefined) this.discardStack(pane, from);
			this.push(pane, next);
		} else if (target.kind === "file") {
			const { kind: _kind, ...file } = target;
			const next: TabOverlay = { kind: "file", ...buildFileOverlay(file) };
			if (top !== undefined && isSameWindow(top, next) && keepsTop) return;
			if (from !== undefined) this.discardStack(pane, from);
			this.push(pane, next);
		} else {
			const sessions = this.requireSessions();
			const targetId = sessionIdOf(target.target);
			if (targetId === pane) return;
			if (
				top?.kind === "session" &&
				sessionIdOf(top.target) === targetId &&
				keepsTop
			) {
				return;
			}
			// edge case: retain throws for an unknown session, so it runs before the stack changes
			const reference = retainConversation(sessions, target.target);
			if (from !== undefined) this.discardStack(pane, from);
			this.push(pane, {
				kind: "session",
				target: target.target,
				title:
					target.title ??
					(sessions.list.getSnapshot().byId[targetId]?.displayTitle ||
						"Untitled Task"),
				reference,
			});
		}
		this.emit();
	};

	private push = (hostId: SessionId, window: TabOverlay): void => {
		this.stacks.set(hostId, [...(this.stacks.get(hostId) ?? []), window]);
	};

	private replaceTop = (hostId: SessionId, window: TabOverlay): void => {
		const stack = this.stacks.get(hostId) ?? [];
		this.stacks.set(hostId, [...stack.slice(0, -1), window]);
		this.emit();
	};

	/** Update resolved full path for a file overlay. */
	updateFileOverlayFullPath = (
		hostId: SessionId,
		address: string,
		fullPath: string,
	): void => {
		const current = this.getOverlay(hostId);
		if (
			current === undefined ||
			current.kind !== "file" ||
			current.address !== address
		) {
			return;
		}

		if (current.fullPath !== fullPath) {
			this.replaceTop(hostId, { ...current, fullPath });
		}
	};

	/** Publish the fully loaded text of a file overlay for the copy action. */
	updateFileOverlayContents = (
		hostId: SessionId,
		address: string,
		contents: string,
	): void => {
		const current = this.getOverlay(hostId);
		if (
			current === undefined ||
			current.kind !== "file" ||
			current.address !== address ||
			current.contents === contents
		) {
			return;
		}
		this.replaceTop(hostId, { ...current, contents });
	};

	/** Switch the top Markdown window between rendered and source. */
	toggleFileSource = (hostId: SessionId): void => {
		const current = this.getOverlay(hostId);
		if (current?.kind !== "file") return;
		this.replaceTop(hostId, { ...current, source: !current.source });
	};

	/** Remember the top file window's scroll position. No publish: nothing renders from it. */
	saveFileScroll = (
		hostId: SessionId,
		address: string,
		scrollTop: number,
	): void => {
		const stack = this.stacks.get(hostId);
		const current = stack?.at(-1);
		if (stack === undefined || current?.kind !== "file") return;
		if (current.address !== address) return;
		this.stacks.set(hostId, [...stack.slice(0, -1), { ...current, scrollTop }]);
		this.persistWindows();
	};

	closeOverlay: ISessionTabs["closeOverlay"] = (hostId, from) => {
		const stack = this.stacks.get(hostId);
		if (stack === undefined) return;
		const keep = Math.max(from ?? stack.length - 1, 0);
		if (keep >= stack.length) return;
		this.discardStack(hostId, keep);
		this.emit();
	};

	private retain = (id: SessionId, sessions: ISessions): void => {
		if (!this.references.has(id)) {
			const ref = retainConversation(sessions, id);
			// edge case: a listener inside retain may have loaded the same session
			if (this.references.has(id)) ref.release();
			else this.references.set(id, ref);
		}
	};

	private release = (id: SessionId): void => {
		const ref = this.references.get(id);
		if (ref !== undefined) {
			this.references.delete(id);
			ref.release();
		}
	};

	/** Release the windows from position `keep` up. */
	private discardStack = (hostId: SessionId, keep = 0): void => {
		const stack = this.stacks.get(hostId) ?? [];
		if (keep === 0) this.stacks.delete(hostId);
		else this.stacks.set(hostId, stack.slice(0, keep));
		releaseWindows(stack.slice(keep));
	};

	/** In-memory teardown releasing references without deleting persisted state. */
	private releaseAllOverlays = (): void => {
		for (const hostId of [...this.stacks.keys()]) {
			this.discardStack(hostId);
		}
	};

	dispose = (): void => {
		for (const ref of this.references.values()) {
			ref.release();
		}
		this.references.clear();
		this.releaseAllOverlays();
		this.selectedId = undefined;
		this.native = false;
		this.snapshot = {
			selectedId: undefined,
			native: false,
			overlays: new Map(),
			overlayStacks: new Map(),
		};
		for (const listener of this.listeners) {
			listener();
		}
	};

	/** Clear both in-memory and persisted state for tests. */
	clear = (): void => {
		this.dispose();
		try {
			if (typeof localStorage !== "undefined") {
				localStorage.removeItem(SESSION_TABS_STORAGE_KEY);
			}
			if (typeof sessionStorage !== "undefined") {
				sessionStorage.removeItem(WINDOWS_STORAGE_KEY);
			}
		} catch {
			// ignore
		}
	};
}

export const sessionTabsStore = new SessionTabsStore();
