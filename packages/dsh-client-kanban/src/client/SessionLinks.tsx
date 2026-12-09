import {
	IconLinkOutlineRegular,
	Menu,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { sessionLinkId } from "@lukstei/util-review-ui/session-link";
import { useState } from "react";
import type { KanbanRecord } from "../types.ts";

/**
 * Purpose: Show collected session links in a shared icon-triggered popover.
 * Contract:
 * - Inputs: Validated projected links sorted by priority and collection order for ties.
 * - Outputs: An accessible link menu, hidden for an empty collection.
 * - Throws / Errors: Browser navigation errors propagate.
 */
export function SessionLinks({
	links,
	onOpenSession,
	triggerClassName,
}: {
	readonly links: KanbanRecord["links"];
	readonly onOpenSession: (id: SessionId) => void;
	readonly triggerClassName: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		links.length > 0 && (
			<Menu
				open={open}
				portal
				compact
				align="end"
				className="dsh-session-links"
				listClassName="dsh-session-links-menu"
				onClose={() => setOpen(false)}
				onSelect={(url) => {
					const sessionId = sessionLinkId(url);
					if (sessionId === undefined) {
						window.open(url, "_blank", "noopener,noreferrer");
					} else {
						onOpenSession(sessionId);
					}
					setOpen(false);
				}}
				items={links.map((link) => ({
					id: link.url,
					label: <span className="dsh-session-link">{link.label}</span>,
				}))}
				anchor={
					<button
						type="button"
						className={`${triggerClassName} dsh-session-links-trigger`}
						aria-label={`Session links (${links.length})`}
						title="Session links"
						aria-haspopup="menu"
						aria-expanded={open}
						onClick={(event) => {
							event.stopPropagation();
							setOpen(!open);
						}}
						onDragStart={(event) => {
							event.preventDefault();
							event.stopPropagation();
						}}
					>
						<IconLinkOutlineRegular size={14} />
					</button>
				}
			/>
		)
	);
}

/** The link menu of the session whose title it follows; session links open from that title. */
export function TitleSessionLinks({
	sessionId,
	useSessions,
	openSession,
	openLink,
}: Pick<
	PropsRuntime<"sessionTabs.title.suffix">,
	"sessionId" | "useSessions" | "openSession"
> & {
	readonly openLink: (id: SessionId, open: (id: SessionId) => void) => void;
}) {
	const record = useSessions((state) => {
		const summary = state.byId[sessionId];
		if (summary === undefined || summary.projectionValues === undefined)
			return undefined;
		return summary.projectionValues.kanban;
	});
	if (record === undefined || record === null) return null;
	return (
		<SessionLinks
			links={record.links}
			onOpenSession={(id) => openLink(id, openSession)}
			triggerClassName="dsh-tabs-icon-btn dsh-pin"
		/>
	);
}
