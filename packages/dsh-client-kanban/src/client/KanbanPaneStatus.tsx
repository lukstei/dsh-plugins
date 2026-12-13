import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import { SessionActivityDot } from "@lukstei/dsh-util/client/SessionActivityDot.tsx";
import { sessionAlertLabel } from "@lukstei/dsh-util/client/session-activity.ts";
import { CloseSessionButton } from "./CloseSessionButton.tsx";
import type { KanbanPaneInjected } from "./KanbanPane.tsx";
import type { createNavigation } from "./navigation.ts";
import { getKanbanSessionTitle } from "./store.ts";
import { useKanban, useStore } from "./use-kanban.ts";

type StatusStores = Pick<
	KanbanPaneInjected,
	"sessionsList" | "workspacesList" | "sessionStatus"
>;

/**
 * Purpose: Render a session's Kanban lane and alert indicator.
 * Contract:
 * - Inputs: Bound Session identity and the sidebar's reactive stores.
 * - Outputs: An accessible dot using the sidebar's classification and paint rules.
 * - Throws / Errors: Missing required stores fail at the call site.
 */
export function KanbanTitleStatus({
	sessionId,
	sessionsList,
	workspacesList,
	sessionStatus,
}: Pick<PropsRuntime<"sessionTabs.title.status">, "sessionId"> & StatusStores) {
	const board = useKanban(sessionsList, workspacesList, sessionStatus);
	const lane = board.getLane(sessionId);
	const alert = board.getAlert(sessionId);
	const label =
		alert === undefined
			? {
					todo: "To Do",
					active: "In Progress",
					review: "In Review",
					done: "Done",
				}[lane]
			: sessionAlertLabel(alert);
	return (
		<span
			className="dsh-kanban-pane-status"
			role="img"
			aria-label={label}
			title={label}
		>
			<SessionActivityDot state={alert === undefined ? lane : "alert"} />
		</span>
	);
}

/** The toolbar's status: the dot, or the close control once the session is not live. */
export function KanbanPaneStatus({
	sessionId,
	sessionsList,
	workspacesList,
	sessionStatus,
	navigation,
}: Pick<PropsRuntime<"sessionTabs.tab.status">, "sessionId"> &
	StatusStores & {
		readonly navigation: Pick<ReturnType<typeof createNavigation>, "close">;
	}) {
	const summary = useStore(sessionsList).byId[sessionId];
	const board = useKanban(sessionsList, workspacesList, sessionStatus);
	if (!board.liveSessionIds.has(sessionId) && summary !== undefined) {
		return (
			<CloseSessionButton
				title={getKanbanSessionTitle(summary)}
				onClose={() => navigation.close(sessionId)}
			/>
		);
	}
	return (
		<KanbanTitleStatus
			sessionId={sessionId}
			sessionsList={sessionsList}
			workspacesList={workspacesList}
			sessionStatus={sessionStatus}
		/>
	);
}
