/**
 * Purpose: The one session title, shared by the toolbar and every session window.
 * Contract:
 * - Inputs: the titled session, the pane hosting it and the title's depth in the window stack.
 * - Outputs: status, `workspace / … / title` breadcrumb and the title slots.
 * - Errors: Never throws.
 */
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import { workspaceDisplayTitle } from "@deepseek-ai/dsh-api-workspace-controller/default-workspace";
import type {
	FactoryComponentPropsOf,
	FactoryLocalComponentPropsOf,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import "./contract.ts";
import { sessionTabsStore } from "./session-tabs-store.ts";

function deriveAncestry(list: SessionListState, id: SessionId) {
	const chain: Array<{
		id: SessionId;
		displayTitle: string;
		subagent: boolean;
	}> = [];
	const seen = new Set<SessionId>();
	let cursor: SessionId | undefined = id;
	while (cursor !== undefined) {
		if (seen.has(cursor)) break;
		seen.add(cursor);
		const summary: SessionSummary | undefined = list.byId[cursor];
		if (summary === undefined) break;
		chain.unshift({
			id: summary.id,
			displayTitle: summary.displayTitle || "Untitled Task",
			subagent: summary.origin === "subagent",
		});
		if (summary.origin !== "subagent") break;
		cursor = summary.parentId;
	}
	return chain;
}
const isAncestryEqual = (
	a: ReturnType<typeof deriveAncestry>,
	b: ReturnType<typeof deriveAncestry>,
): boolean =>
	a.length === b.length &&
	a.every(
		(item, i) =>
			item.id === b[i].id &&
			item.displayTitle === b[i].displayTitle &&
			item.subagent === b[i].subagent,
	);

type StatusProps = FactoryLocalComponentPropsOf<"sessionTabs.title", "status">;

/** Default status: shows state only. */
function DotStatus({ renderSlot }: StatusProps) {
	return renderSlot("sessionTabs.title.status", {});
}

/** The toolbar's status override, which may offer an action in place of the dot. */
export function ToolbarStatus({ renderSlot }: StatusProps) {
	return renderSlot("sessionTabs.tab.status", {});
}

export function SessionTitle({
	sessionId,
	hostSessionId,
	depth,
	useSessions,
	useWorkspaces,
	useFactorySlot,
	renderSlot,
}: FactoryComponentPropsOf<"sessionTabs.title">) {
	const Status = useFactorySlot("status", DotStatus);
	const ancestry = useSessions(
		(s) => deriveAncestry(s, sessionId),
		isAncestryEqual,
	);
	const workspace = useWorkspaces((s) =>
		s.items.find((item) =>
			item.sessionIds.includes(
				ancestry.length === 0 ? sessionId : ancestry[0].id,
			),
		),
	);
	const workspaceTitle =
		workspace === undefined
			? undefined
			: workspaceDisplayTitle(workspace.title, "Default workspace");
	// a title button closes the windows above its own title, then opens
	const titleActions = {
		openSession: (id: SessionId) =>
			sessionTabsStore.open(
				hostSessionId,
				{ kind: "session", target: id },
				{ from: depth },
			),
	};

	return (
		<span className="dsh-tabs-title">
			<span className="dsh-tabs-toolbar-status">
				<Status />
			</span>
			<nav className="dsh-tabs-crumbs" aria-label="Session hierarchy">
				{workspaceTitle !== undefined && (
					<span className="dsh-tabs-crumb-seg is-workspace">
						<span
							className="dsh-tabs-crumb is-workspace"
							title={workspaceTitle}
						>
							{workspaceTitle}
						</span>
						<span className="dsh-tabs-crumb-sep" aria-hidden="true">
							/
						</span>
					</span>
				)}
				{ancestry.map((summary, index) => {
					const isLast = index === ancestry.length - 1;
					// a window row already carries the origin badge, so its title must not repeat it
					const badged = isLast && depth > 0;
					const crumbTitle =
						summary.subagent && !badged
							? `Subagent: ${summary.displayTitle}`
							: summary.displayTitle;
					return (
						<span key={summary.id} className="dsh-tabs-crumb-seg">
							{index > 0 && <span className="dsh-tabs-crumb-sep">/</span>}
							{isLast && renderSlot("sessionTabs.title.prefix", titleActions)}
							<span
								className={`dsh-tabs-crumb ${isLast ? "is-current" : "is-parent"}`}
								title={crumbTitle}
							>
								{crumbTitle}
							</span>
							{isLast && renderSlot("sessionTabs.title.suffix", titleActions)}
						</span>
					);
				})}
				{ancestry.length === 0 && (
					<span className="dsh-tabs-crumb is-current" title="Untitled Task">
						Untitled Task
					</span>
				)}
			</nav>
		</span>
	);
}
