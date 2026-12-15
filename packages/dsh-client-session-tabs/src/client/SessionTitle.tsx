/**
 * Purpose: The one session title, shared by the toolbar and every session window.
 * Contract:
 * - Inputs: the titled session, the pane hosting it and the title's depth in the window stack.
 * - Outputs: status, `workspace / … / title` breadcrumb, the title slots, a copy control for the
 *   session name and, in the toolbar only, the short session id with its own copy control.
 * - Errors: Never throws.
 */
import type {
	SessionListState,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import { workspaceDisplayTitle } from "@deepseek-ai/dsh-api-workspace-controller/default-workspace";
import {
	IconCheckOutlineRegular,
	IconCopyOutlineRegular,
	useClipboardCopy,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	FactoryComponentPropsOf,
	FactoryLocalComponentPropsOf,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import {
	isSubagent,
	subagentChain,
} from "@lukstei/dsh-util/hack/subagent-hierarchy";
import "./contract.ts";
import { sessionTabsStore } from "./session-tabs-store.ts";

const SESSION_ID_PREFIX = "session-";
/** Long enough to tell sessions apart in the toolbar, short enough to stay out of the title's way. */
const SHORT_SESSION_ID_LENGTH = 8;

/** Ids arrive as `session-<uuid>`; the value users copy and read drops that prefix. */
function strippedSessionId(id: SessionId): string {
	return id.startsWith(SESSION_ID_PREFIX)
		? id.slice(SESSION_ID_PREFIX.length)
		: id;
}

/**
 * Copy-to-clipboard text: the whole label is the control, and a copy glyph fades in on hover or
 * focus; it is laid out from the start so revealing it never resizes the title.
 * `hint` repeats the text when it can truncate, so the tooltip still reveals the whole value.
 */
function CopyText({
	className,
	text,
	value,
	label,
	hint,
}: {
	className: string;
	text: string;
	value: string;
	label: string;
	hint?: string;
}) {
	const { copied, onCopy } = useClipboardCopy(value);
	return (
		<button
			type="button"
			className={className}
			data-copied={copied ? "true" : undefined}
			title={
				copied
					? `Copied ${label}`
					: hint === undefined
						? `Copy ${label}`
						: `Copy ${label}: ${hint}`
			}
			aria-label={copied ? `Copied ${label}` : `Copy ${label}: ${text}`}
			onClick={onCopy}
		>
			<span className="dsh-tabs-copy-text">{text}</span>
			<span className="dsh-tabs-copy-icon" aria-hidden="true">
				{copied ? (
					<IconCheckOutlineRegular size={12} />
				) : (
					<IconCopyOutlineRegular size={12} />
				)}
			</span>
		</button>
	);
}

function deriveAncestry(list: SessionListState, id: SessionId) {
	const chain: Array<{
		id: SessionId;
		displayTitle: string;
		subagent: boolean;
	}> = [];
	for (const ancestorId of subagentChain(list.byId, id).reverse()) {
		const summary: SessionSummary | undefined = list.byId[ancestorId];
		if (summary === undefined) break;
		chain.push({
			id: summary.id,
			displayTitle: summary.displayTitle || "Untitled Task",
			subagent: isSubagent(summary),
		});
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
	const sessionValue = strippedSessionId(sessionId);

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
						<span className="dsh-tabs-crumb-sep" aria-hidden="true" />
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
							{index > 0 && (
								<span className="dsh-tabs-crumb-sep" aria-hidden="true" />
							)}
							{isLast && renderSlot("sessionTabs.title.prefix", titleActions)}
							{isLast ? (
								<CopyText
									className="dsh-tabs-crumb is-current dsh-tabs-copy"
									text={crumbTitle}
									value={summary.displayTitle || "Untitled Task"}
									label="session name"
									hint={crumbTitle}
								/>
							) : (
								<span className="dsh-tabs-crumb is-parent" title={crumbTitle}>
									{crumbTitle}
								</span>
							)}
							{isLast && depth === 0 && (
								<CopyText
									className="dsh-tabs-session-id dsh-tabs-copy"
									text={sessionValue.slice(0, SHORT_SESSION_ID_LENGTH)}
									value={sessionValue}
									label="session ID"
								/>
							)}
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
