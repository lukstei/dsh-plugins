/**
 * Purpose: Publish the Session Workspace contract and Cordis augmentations.
 * Contract:
 * - Types and interfaces for the shown session, its overlay windows, and the service.
 */
import type {
	SessionReference,
	SessionTarget,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SlotFactoryMap } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";

type FactoryProps<F extends keyof SlotFactoryMap & string> =
	SlotFactoryMap[F] extends { props: infer P extends object } ? P : object;

type FactoryOverlay = {
	[F in keyof SlotFactoryMap & string]: {
		readonly kind: "slot";
		readonly slotName: F;
		readonly title: string;
		readonly badge?: string;
		readonly props: FactoryProps<F>;
	};
}[keyof SlotFactoryMap & string];

export type TabOverlay =
	| {
			readonly kind: "session";
			readonly target: SessionTarget;
			readonly title: string;
			readonly reference: SessionReference;
	  }
	| FactoryOverlay
	| {
			readonly kind: "file";
			readonly address: string;
			readonly ownerSessionId: SessionId;
			readonly path: string;
			readonly title: string;
			readonly fullPath?: string;
			readonly line?: number;
			readonly endLine?: number;
			/** Complete text of a text/markdown file; set only once every page has loaded. */
			readonly contents?: string;
			/** A Markdown window showing its source instead of the rendered document. */
			readonly source?: boolean;
			/** Last scroll position, kept so the window reopens where the user left it. */
			readonly scrollTop?: number;
	  };

/** What `ISessionTabs.open` can layer over the shown session. */
export type OverlayTarget =
	| {
			readonly kind: "session";
			readonly target: SessionTarget;
			/** Defaults to the session's display title. */
			readonly title?: string;
	  }
	| Omit<
			Extract<TabOverlay, { kind: "file" }>,
			"title" | "contents" | "source" | "scrollTop"
	  >
	| FactoryOverlay;

/** What the workspace shows after a close. */
export type NextView =
	| { readonly sessionId: SessionId }
	| { readonly panelId: string | null };

export interface SessionTabsState {
	/** The one session the workspace shows. */
	readonly selectedId: SessionId | undefined;
	/** The shown session is open in the upstream native view instead of the workspace. */
	readonly native: boolean;
	/** Top window per host session. */
	readonly overlays: ReadonlyMap<SessionId, TabOverlay>;
	/** Every host's subwindows, oldest first; `overlays` holds the last of each. */
	readonly overlayStacks: ReadonlyMap<SessionId, readonly TabOverlay[]>;
}

export interface ISessionTabs {
	getSnapshot(): SessionTabsState;
	subscribe(listener: () => void): () => void;

	/** Show `id` in the workspace, leaving the native view. */
	select(id: SessionId): void;
	/**
	 * The one way a session leaves the view: drop its windows and, when it is
	 * shown, move to the next view. Never switches away from another panel.
	 */
	close(id: SessionId): void;
	/** Handoff: `newId` takes over from `oldId`; the shown session follows. */
	replace(oldId: SessionId, newId: SessionId): void;
	/**
	 * Close the shown root session and all its windows, then show the session
	 * window `id` as the new root. No-op when `id` is not a session window in the
	 * shown root's stack.
	 */
	openStandalone(id: SessionId): void;
	/**
	 * Fires when a session is opened (`select`, a handoff taking over the shown
	 * one, or a window opened standalone), before the new state is published.
	 * Restores and closes do not fire it.
	 */
	onSelect(listener: (id: SessionId) => void): () => void;

	/** Show the selected session in the native view. */
	openNative(): void;
	/** Back to sessions. */
	closeNative(): void;
	/**
	 * The session list's owner decides what follows a closed session; without
	 * one the native view takes over.
	 */
	setNextView(resolve: ((closedId: SessionId) => NextView) | undefined): void;

	/**
	 * Layer `target` over `hostId`'s pane. A session shown in a subwindow may be
	 * passed as `hostId`; the window goes to the pane holding it.
	 * Replaces the open windows by default: only a click inside a subwindow
	 * stacks (`stack`), everything else starts over.
	 */
	open(hostId: SessionId, target: OverlayTarget, options?: OpenOptions): void;
	/** Close the subwindow at index `from` and all above it; default: the top one. */
	closeOverlay(hostId: SessionId, from?: number): void;
}

/** How `open` treats the windows already open; the default drops them all. */
export type OpenOptions =
	| {
			/** Push onto the stack: for opens that come from inside a subwindow. */
			readonly stack: true;
	  }
	| {
			/** Keep the first `from` windows and drop the rest before pushing. */
			readonly from: number;
	  };

declare module "@deepseek-ai/cordis" {
	interface Context {
		sessionTabs: ISessionTabs;
	}
}

declare module "@deepseek-ai/dsh-api-session-controller/client" {
	interface SessionReferenceSourceMap {
		sessionTabs: unknown;
	}
}

/** What a button beside a session title can do. */
interface TitleActions {
	/** Close the windows above this title, then open `id` in a window. */
	openSession: (id: SessionId) => void;
}

declare module "@deepseek-ai/dsh-client-ui-slots" {
	interface SlotFactoryMap {
		"sessionTabs.title": {
			scope: "session";
			props: {
				hostSessionId: SessionId;
				/** 0 for the toolbar, else the window's stack position + 1. */
				depth: number;
			};
			children: {
				"sessionTabs.title.status": {
					kind: "single";
					scope: "session";
					inline: true;
				};
				"sessionTabs.tab.status": {
					kind: "single";
					scope: "session";
					inline: true;
				};
				"sessionTabs.title.prefix": {
					kind: "list";
					scope: "session";
					inline: true;
				};
				"sessionTabs.title.suffix": {
					kind: "list";
					scope: "session";
					inline: true;
				};
			};
			slots: { status: { scope: "session" } };
		};
	}
	interface SlotMap {
		"sessionTabs.pane": { kind: "single"; scope: "session" };
		"sessionTabs.toolbar.actions": { kind: "list"; scope: "session" };
		/**
		 * Sections of the side panel, shaped like the native
		 * `conversation.session.panel.section` so one component serves both.
		 * The panel draws the registration's `label` as the section title; a
		 * section with nothing to show renders nothing.
		 */
		"sessionTabs.panel.section": {
			kind: "list";
			scope: "session";
			owner: {
				presentation: "docked" | "overlay";
				dismissOverlay: () => void;
			};
		};
		/**
		 * Trailing content in a section's title row, keyed by the section's `id`
		 * and shaped like the native `conversation.session.panel.section.actions`
		 * so one contribution serves both panels.
		 */
		"sessionTabs.panel.section.actions": {
			kind: "keyed";
			scope: "session";
		};
		"sessionTabs.title.prefix": {
			kind: "list";
			scope: "session";
			owner: TitleActions;
		};
		"sessionTabs.title.suffix": {
			kind: "list";
			scope: "session";
			owner: TitleActions;
		};
		"sessionTabs.title.status": {
			kind: "single";
			scope: "session";
		};
		"sessionTabs.tab.status": {
			kind: "single";
			scope: "session";
		};
		"sessionTabs.subagent.status": {
			kind: "single";
			scope: "session";
			owner: { state: "active" | "review" | "alert" };
		};
		"sessionTabs.overlay": {
			kind: "single";
			scope: "session";
			owner: {
				hostSessionId: SessionId;
			};
		};
	}
}
