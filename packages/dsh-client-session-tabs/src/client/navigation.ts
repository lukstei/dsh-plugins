/**
 * Purpose: Decide where an "open" request lands while the tabs are on screen.
 * Contract:
 * - Inputs: the Client context, the session controller and the native main-view Session.
 * - Outputs: a pane overlay, or the pane's Session shown natively with the request replayed in its Sidebar.
 * - Errors: a Sidebar that never mounts, and an unknown linked session, are reported to the user.
 */
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {
	ISessions,
	SessionTarget,
} from "@deepseek-ai/dsh-api-session-controller/client";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	fileAddressFor,
	isAbsoluteWorkspacePath,
	parseFileAddress,
} from "@deepseek-ai/dsh-util-workspace-path";
import { sessionLinkId } from "@lukstei/util-review-ui/session-link";
import { normalizeLineRange, parseFileUri } from "./file-preview.ts";
import { sessionTabsStore } from "./session-tabs-store.ts";

function reportNavigationError(error: unknown): void {
	console.error(error);
	window.alert(error instanceof Error ? error.message : String(error));
}

/** The Sidebar builds its store one render after `mounted` changes; until then its writes throw this. */
const SURFACE_NOT_MOUNTED = "no session surface is mounted";

/**
 * Show `hostId` natively and run `replay` once its Sidebar is mounted.
 * The Sidebar exists only for the Session in the full view, so nothing can open in it from the split.
 */
export function handOffToSidebar(
	sidebarRight: ClientContext["sidebarRight"],
	hostId: SessionId,
	replay: () => void,
): void {
	sessionTabsStore.select(hostId);
	sessionTabsStore.openNative();
	const attempt = (framesLeft: number): void => {
		requestAnimationFrame(() => {
			// edge case: the user returned to the tabs before the Sidebar mounted
			if (!sessionTabsStore.getSnapshot().native) return;
			if (sidebarRight.mounted.getSnapshot() !== hostId) {
				if (framesLeft === 0) {
					reportNavigationError(
						new Error("session-tabs: the sidebar did not mount"),
					);
					return;
				}
				attempt(framesLeft - 1);
				return;
			}
			try {
				replay();
			} catch (error) {
				// edge case: `mounted` changes before React creates the Sidebar store, so early calls still throw
				const storeIsPending =
					error instanceof Error && error.message.includes(SURFACE_NOT_MOUNTED);
				if (storeIsPending && framesLeft > 0) attempt(framesLeft - 1);
				else reportNavigationError(error);
			}
		});
	};
	attempt(60);
}

/** The host's "most recent workspace" default for New Session, which it does not export. */
function recentWorkspaceId(
	workspaces: ReturnType<
		ClientContext["workspaces"]["list"]["getSnapshot"]
	>["items"],
	byId: ReturnType<ISessions["list"]["getSnapshot"]>["byId"],
) {
	const usedAt = (workspace: (typeof workspaces)[number]): number => {
		const times = workspace.sessionIds.flatMap((id) => {
			const session = byId[id];
			return session === undefined ? [] : [session.updatedAt];
		});
		return times.length > 0
			? Math.max(...times)
			: Date.parse(workspace.createdAt);
	};
	return [...workspaces].sort((a, b) => usedAt(b) - usedAt(a)).at(0)
		?.workspaceId;
}

/**
 * Patch the host's navigation methods and intercept Markdown links.
 * @returns restores the originals and removes the listeners.
 */
export function installNavigation(
	ctx: ClientContext,
	sessions: ISessions,
	getActiveSessionId: () => SessionId | undefined,
): () => void {
	const uiWorkspace = ctx.uiWorkspace;
	const sidebarRight = ctx.sidebarRight;
	const originalOpenSession = uiWorkspace.openSession;
	const originalStartSession = uiWorkspace.startSession;
	const originalOpenResource = sidebarRight.openResource;
	const originalOpenTab = sidebarRight.openTab;
	const originalOpenContent = sidebarRight.openContent;
	const originalOpenResourceIn = sidebarRight.openResourceIn;
	const originalOpenTabIn = sidebarRight.openTabIn;

	const tabsShown = (): boolean =>
		!sessionTabsStore.getSnapshot().native &&
		ctx.layout.panelInfo.getSnapshot().activePanelId === "session-tabs";
	/** The pane that stands in for the Sidebar; the tabs view has none of its own. */
	const sidebarPane = (): SessionId | undefined =>
		tabsShown() ? sessionTabsStore.getSnapshot().selectedId : undefined;
	const resolveOverlayOwnerSessionId = (hostId: SessionId): SessionId => {
		const overlay = sessionTabsStore.getOverlay(hostId);
		if (overlay?.kind === "session") {
			return typeof overlay.target === "string"
				? overlay.target
				: overlay.target.childSessionId;
		}
		if (overlay?.kind === "file") {
			return overlay.ownerSessionId;
		}
		return hostId;
	};
	uiWorkspace.openSession = (target: SessionTarget) => {
		const hostId = sidebarPane();
		if (hostId !== undefined) {
			sessionTabsStore.open(hostId, { kind: "session", target });
			return;
		}
		sessionTabsStore.select(
			typeof target === "string" ? target : target.childSessionId,
		);
	};

	/** The native New Session without its main-view reveal: the workspace's blank session, shown in the tabs. */
	const showBlank = async (
		workspaceId: Parameters<typeof uiWorkspace.connectWorkspace>[0],
		options: Parameters<typeof originalStartSession>[1],
	): Promise<void> => {
		const superseded = ctx.layout.beginNavigation();
		const { agentPreset, ...draft } = options ?? {};
		const id = await uiWorkspace.connectWorkspace(
			workspaceId,
			agentPreset === undefined ? {} : { agentPreset },
		);
		if (superseded.aborted) return;
		sessionTabsStore.select(id);
		const replaces =
			draft.whenDraftExists ??
			(draft.clearPreviousDraft === true ? "replace" : "keep");
		if (draft.prompt === undefined && replaces !== "replace") return;
		const binding = sessions.binding(id);
		if (
			binding === undefined ||
			ctx.conversation.input.requestDraftInitialization(binding, draft) ===
				"blocked"
		) {
			throw new Error("session-tabs: the prompt could not be prefilled");
		}
	};

	let disposed = false;
	const startSession = (
		workspaceId?: Parameters<typeof originalStartSession>[0],
		options?: Parameters<typeof originalStartSession>[1],
	) => {
		// edge case: a wrapper installed on top of this one keeps calling it after disposal
		if (disposed || !tabsShown()) {
			originalStartSession.call(uiWorkspace, workspaceId, options);
			return;
		}
		const { items } = ctx.workspaces.list.getSnapshot();
		const shown = sessionTabsStore.getSnapshot().selectedId;
		const target =
			workspaceId ??
			items.find(
				(item) => shown !== undefined && item.sessionIds.includes(shown),
			)?.workspaceId ??
			recentWorkspaceId(items, sessions.list.getSnapshot().byId);
		if (target === undefined) {
			originalStartSession.call(uiWorkspace, workspaceId, options);
			return;
		}
		void showBlank(target, options).catch(reportNavigationError);
	};
	uiWorkspace.startSession = startSession;

	sidebarRight.openResource = (address, options) => {
		const hostId = sidebarPane();
		if (hostId === undefined) {
			originalOpenResource.call(sidebarRight, address, options);
			return;
		}
		const parsed = parseFileAddress(address);
		if (parsed === undefined) {
			handOffToSidebar(sidebarRight, hostId, () =>
				originalOpenResource.call(sidebarRight, address, options),
			);
			return;
		}
		const rawParams: unknown = options?.params;
		const line =
			typeof rawParams === "object" && rawParams !== null && "line" in rawParams
				? rawParams.line
				: undefined;
		const endLine =
			typeof rawParams === "object" &&
			rawParams !== null &&
			"endLine" in rawParams
				? rawParams.endLine
				: undefined;
		sessionTabsStore.open(hostId, {
			kind: "file",
			address,
			ownerSessionId:
				parsed.scope === "session" ? SessionId(parsed.sessionId) : hostId,
			path: parsed.path,
			fullPath:
				parsed.scope === "absolute" || isAbsoluteWorkspacePath(parsed.path)
					? parsed.path
					: undefined,
			...normalizeLineRange(line, endLine),
		});
	};

	/** A pane cannot show pages or transient content, so they always go to the Sidebar. */
	const handedOff =
		<A extends unknown[]>(original: (...args: A) => void) =>
		(...args: A): void => {
			const hostId = sidebarPane();
			if (hostId === undefined) original.apply(sidebarRight, args);
			else
				handOffToSidebar(sidebarRight, hostId, () =>
					original.apply(sidebarRight, args),
				);
		};
	sidebarRight.openTab = handedOff(originalOpenTab);
	sidebarRight.openContent = handedOff(originalOpenContent);

	// A tab's own menu action names its session; leaving the tabs mounts that session's Sidebar,
	// so replay through the on-screen face, whose store readiness is the one it reports.
	sidebarRight.openResourceIn = (targetId, address, options) => {
		if (!tabsShown()) {
			originalOpenResourceIn.call(sidebarRight, targetId, address, options);
			return;
		}
		handOffToSidebar(sidebarRight, targetId, () =>
			originalOpenResource.call(sidebarRight, address, options),
		);
	};
	sidebarRight.openTabIn = (targetId, kind, options) => {
		if (!tabsShown()) {
			originalOpenTabIn.call(sidebarRight, targetId, kind, options);
			return;
		}
		handOffToSidebar(sidebarRight, targetId, () =>
			originalOpenTab.call(sidebarRight, kind, options),
		);
	};

	// Markdown renders session and file:// links as plain anchors; open them in the app
	const openDocumentLink = (event: MouseEvent) => {
		const target = event.target;
		if (
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey ||
			!(target instanceof Element)
		) {
			return;
		}
		const anchor = target.closest<HTMLAnchorElement>("a[href]");
		if (anchor === null) return;
		const sessionId = sessionLinkId(anchor.href);
		if (sessionId !== undefined) {
			event.preventDefault();
			try {
				uiWorkspace.openSession(sessionId);
			} catch (error) {
				reportNavigationError(error);
			}
			return;
		}
		const fileLink = parseFileUri(anchor.href);
		if (fileLink === undefined) return;
		const hostId = sidebarPane();
		const ownerSessionId =
			hostId === undefined
				? getActiveSessionId()
				: resolveOverlayOwnerSessionId(hostId);
		if (ownerSessionId === undefined) return;
		event.preventDefault();
		const address = fileAddressFor(
			ownerSessionId,
			sessions.list.getSnapshot().byId[ownerSessionId]?.cwd,
			fileLink.path,
		);
		if (hostId !== undefined) {
			sessionTabsStore.open(hostId, {
				kind: "file",
				address,
				ownerSessionId,
				path: fileLink.path,
				line: fileLink.line,
				endLine: fileLink.endLine,
			});
			return;
		}
		sidebarRight.openResource(
			address,
			fileLink.line !== undefined
				? { params: { line: fileLink.line } }
				: undefined,
		);
	};

	if (typeof document !== "undefined") {
		document.addEventListener("click", openDocumentLink, true);
	}

	return () => {
		uiWorkspace.openSession = originalOpenSession;
		disposed = true;
		// edge case: the service proxy wraps reads, so only the own property tells whether this wrapper is current
		if (
			Object.getOwnPropertyDescriptor(uiWorkspace, "startSession")?.value ===
			startSession
		) {
			uiWorkspace.startSession = originalStartSession;
		}
		sidebarRight.openResource = originalOpenResource;
		sidebarRight.openTab = originalOpenTab;
		sidebarRight.openContent = originalOpenContent;
		sidebarRight.openResourceIn = originalOpenResourceIn;
		sidebarRight.openTabIn = originalOpenTabIn;
		if (typeof document !== "undefined") {
			document.removeEventListener("click", openDocumentLink, true);
		}
	};
}
