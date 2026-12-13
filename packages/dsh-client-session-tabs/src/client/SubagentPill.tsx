/**
 * Purpose: Toolbar entry listing the shown session's child subagents: a count
 * pill whose menu opens one of them beside the session. A subagent waiting for
 * the user, itself or through a nested one, turns its row and the pill red.
 * Contract:
 * - Inputs: the shown session, the standard Session hooks, and the subagent
 *   status slot.
 * - Outputs: The pill and its menu, or nothing while the session has no
 *   subagents; the pill stays in place while subagents run and finish.
 * - Throws / Errors: Never throws.
 */
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import {
	Button,
	IconChevronDownOutlineRegular,
	Menu,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	PropsRenderSlots,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { sessionAlertOf } from "@lukstei/dsh-util/client/session-activity.ts";
import {
	isSubagent,
	subagentChain,
} from "@lukstei/dsh-util/hack/subagent-hierarchy";
import { useState } from "react";
import { sessionTabsStore } from "./session-tabs-store.ts";

const isChildSubagent = (
	item: SessionSummary | undefined,
	parentId: SessionId,
): item is SessionSummary =>
	item !== undefined && isSubagent(item) && item.parentId === parentId;

/** Live status overrides the summary's `running` flag. */
const isSubagentRunning = (
	item: SessionSummary,
	statuses: ReadonlyMap<SessionId, { running?: boolean }>,
): boolean => {
	const status = statuses.get(item.id);
	return status !== undefined && status.running !== undefined
		? status.running
		: item.running;
};

/** The direct children of `parentId` that lead to one of the `askingIds`. */
const childrenLeadingTo = (
	byId: Readonly<Record<SessionId, SessionSummary>>,
	parentId: SessionId,
	askingIds: readonly SessionId[],
): SessionId[] =>
	askingIds.flatMap((id) => {
		const direct = subagentChain(byId, id).find(
			(childId) =>
				isSubagent(byId[childId]) && byId[childId]?.parentId === parentId,
		);
		return direct === undefined ? [] : [direct];
	});

const isIdsEqual = (a: readonly SessionId[], b: readonly SessionId[]) =>
	a.length === b.length && a.every((id, i) => id === b[i]);

const isSubagentsEqual = (
	a: readonly SessionSummary[],
	b: readonly SessionSummary[],
): boolean =>
	a.length === b.length &&
	a.every(
		(item, i) =>
			item.id === b[i].id &&
			item.running === b[i].running &&
			item.displayTitle === b[i].displayTitle,
	);

export type SessionSubagentPillProps =
	PropsRuntime<"sessionTabs.toolbar.actions"> &
		PropsRenderSlots<"sessionTabs.subagent.status">;

export function SessionSubagentPill({
	sessionId,
	useSessions,
	useSessionStatus,
	renderSlot,
}: SessionSubagentPillProps) {
	const statuses = useSessionStatus((s) => s);
	const subagents = useSessions(
		(s) =>
			Object.values(s.byId).filter((item): item is SessionSummary =>
				isChildSubagent(item, sessionId),
			),
		isSubagentsEqual,
	);
	// the shared alert rule keeps this dot in step with the session's own status dot
	const askingIds = [...statuses]
		.filter(([, status]) => sessionAlertOf(status) !== undefined)
		.map(([id]) => id);
	const alerting = new Set(
		useSessions(
			(s) => childrenLeadingTo(s.byId, sessionId, askingIds),
			isIdsEqual,
		),
	);
	const runningSubagents = subagents.filter((item) =>
		isSubagentRunning(item, statuses),
	);
	const hasRunningSubagents = runningSubagents.length > 0;
	const [menuOpen, setMenuOpen] = useState(false);

	const pillLabel =
		subagents.length === 1
			? "1 subagent"
			: hasRunningSubagents
				? `${runningSubagents.length}/${subagents.length} subagents`
				: `${subagents.length} subagents`;

	const pillTooltip =
		subagents.length === 1
			? hasRunningSubagents
				? `Subagent active: ${subagents[0].displayTitle || "Untitled"}. Click to select.`
				: `Subagent finished: ${subagents[0].displayTitle || "Untitled"}. Click to select.`
			: hasRunningSubagents
				? `${runningSubagents.length} active of ${subagents.length} subagents. Click to select.`
				: `${subagents.length} subagents finished. Click to select.`;

	if (subagents.length === 0) return null;
	return (
		<Menu
			className="dsh-tabs-subagent-menu"
			open={menuOpen}
			portal
			compact
			align="end"
			onClose={() => setMenuOpen(false)}
			onSelect={(id) => {
				setMenuOpen(false);
				// a pick in the toolbar starts over; clicks inside content stack
				sessionTabsStore.open(
					sessionId,
					{
						kind: "session",
						target: id as SessionId,
					},
					{ from: 0 },
				);
			}}
			items={subagents.map((item) => {
				const running = isSubagentRunning(item, statuses);
				return {
					id: item.id,
					icon: renderSlot("sessionTabs.subagent.status", {
						state: alerting.has(item.id)
							? "alert"
							: running
								? "active"
								: "review",
					}),
					label: (
						<span className="dsh-tabs-subagent-menu-item">
							<span
								className="dsh-tabs-subagent-menu-title"
								title={item.displayTitle}
							>
								{item.displayTitle || "Untitled Subagent"}
							</span>
							<span className="dsh-tabs-subagent-menu-status">
								{alerting.has(item.id)
									? "Needs you"
									: running
										? "Running"
										: "Finished"}
							</span>
						</span>
					),
				};
			})}
			anchor={
				<Button
					variant="ghost"
					size="sm"
					className={`dsh-tabs-subagent-pill dsh-pin${menuOpen ? " is-active" : ""}`}
					title={pillTooltip}
					aria-haspopup="menu"
					aria-expanded={menuOpen}
					onClick={(event) => {
						event.stopPropagation();
						setMenuOpen((open) => !open);
					}}
				>
					{renderSlot("sessionTabs.subagent.status", {
						state:
							alerting.size > 0
								? "alert"
								: hasRunningSubagents
									? "active"
									: "review",
					})}
					<span className="dsh-tabs-subagent-text">{pillLabel}</span>
					<IconChevronDownOutlineRegular size={12} />
				</Button>
			}
		/>
	);
}
