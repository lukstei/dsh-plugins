import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	ISessionTabs,
	SessionTabsState,
} from "@lukstei/dsh-client-session-tabs/client-contract";
import { createOpenedStore } from "./opened-sessions.ts";

type ShownSnapshot = Pick<SessionTabsState, "selectedId" | "native">;

const NO_SESSION: ShownSnapshot = { selectedId: undefined, native: false };

/**
 * Purpose: Keep optional Session Tabs navigation scoped to one Kanban activation.
 * Contract:
 * - Inputs: Native workspace session navigation; `connect` swaps in the session workspace.
 * - Outputs: Observable shown session, opened sessions and the actions Kanban needs.
 * - Throws / Errors: Navigation errors propagate.
 */
export function createNavigation(open: (id: SessionId) => void) {
	let current: ISessionTabs | undefined;
	const listeners = new Set<() => void>();
	const opened = createOpenedStore();
	const notify = () => {
		for (const listener of listeners) listener();
	};
	const select = (id: SessionId) => {
		if (current === undefined) open(id);
		else current.select(id);
	};
	return {
		getSnapshot: (): ShownSnapshot =>
			current === undefined ? NO_SESSION : current.getSnapshot(),
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		select,
		opened,
		close: (id: SessionId) => {
			// the workspace picks the next row while this one is still listed
			current?.close(id);
			opened.remove((entry) => entry === id);
		},
		/** A collected link opens over its owner's pane. */
		openLinked: (ownerId: SessionId, id: SessionId) => {
			if (current === undefined) open(id);
			else current.open(ownerId, { kind: "session", target: id });
		},
		connect: (tabs: ISessionTabs) => {
			current = tabs;
			const off = tabs.subscribe(notify);
			notify();
			return () => {
				off();
				current = undefined;
				notify();
			};
		},
	};
}
