/**
 * Session-toolbar action that lists the scratch files of the shown session and
 * of its handoff parents, and opens a picked file as a window over the session.
 */
import {
	Button,
	IconDeliverDocRegular,
	Menu,
	type MenuEntry,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	InjectFace,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { useEffect, useRef, useState } from "react";
import {
	handoffChain,
	type ScratchChainEntry,
	type ScratchLoad,
	type ScratchSessionGroup,
} from "./scratch-files.ts";

/** Which session a menu row opens, and the file to show. */
interface ScratchTarget {
	readonly ownerSessionId: SessionId;
	readonly path: string;
}

type ScratchMenuLoad =
	| { readonly status: "loading" }
	| {
			readonly status: "ready";
			readonly groups: readonly ScratchSessionGroup[];
	  };

const LOADING_MENU: ScratchMenuLoad = { status: "loading" };

/** What the plugin supplies: the listing and the window opener. */
export interface ScratchFilesInjected {
	readonly loadScratch: (
		sessionId: SessionId,
		signal: AbortSignal,
	) => Promise<ScratchLoad>;
	readonly openFile: (ownerSessionId: SessionId, path: string) => void;
}

export type ScratchFilesMenuProps =
	PropsRuntime<"sessionTabs.toolbar.actions"> &
		InjectFace<ScratchFilesInjected>;

/** The menu heading of one chain level, named by its distance from the shown session. */
function groupLabel(depth: number): string {
	if (depth === 0) return "This session";
	if (depth === 1) return "Parent";
	return `Parent (${depth})`;
}

/**
 * Purpose: Turn one loading or settled chain into menu entries and their targets.
 * Contract:
 * - Inputs: The loading state or the settled session groups, chain order preserved.
 * - Outputs: `items` with a heading per session that has files or failed, one row
 *   per file, and a disabled status row for loading, empty, failed and cut
 *   sessions; `targets` maps file row ids to the session and path they open.
 * - Throws / Errors: Never throws.
 */
export function buildScratchMenu(load: ScratchMenuLoad): {
	readonly items: readonly MenuEntry[];
	readonly targets: ReadonlyMap<string, ScratchTarget>;
} {
	const items: MenuEntry[] = [];
	const targets = new Map<string, ScratchTarget>();
	if (load.status === "loading") {
		items.push({
			id: "loading",
			label: "Loading scratch files…",
			disabled: true,
		});
		return { items, targets };
	}
	for (const group of load.groups) {
		if (group.status === "failed") {
			items.push({
				type: "label",
				id: `label:${group.sessionId}`,
				text: groupLabel(group.depth),
			});
			items.push({
				id: `failed:${group.sessionId}`,
				label: (
					<span className="dsh-kanban-scratch-item">
						<span className="dsh-kanban-scratch-name">
							Could not read scratch files
						</span>
						<span className="dsh-kanban-scratch-path">{group.message}</span>
					</span>
				),
				disabled: true,
			});
			continue;
		}
		if (
			group.status !== "ready" ||
			(group.files.length === 0 && !group.truncated)
		)
			continue;
		items.push({
			type: "label",
			id: `label:${group.sessionId}`,
			text: groupLabel(group.depth),
		});
		for (const file of group.files) {
			const id = `${group.sessionId}:${file.path}`;
			targets.set(id, { ownerSessionId: group.sessionId, path: file.path });
			items.push({
				id,
				label: (
					<span className="dsh-kanban-scratch-item">
						<span className="dsh-kanban-scratch-name" title={file.displayPath}>
							{file.displayPath}
						</span>
					</span>
				),
			});
		}
		if (group.truncated) {
			items.push({
				id: `more:${group.sessionId}`,
				label: "More files not shown",
				disabled: true,
			});
		}
	}
	if (items.length === 0) {
		items.push({ id: "empty", label: "No scratch files yet", disabled: true });
	}
	return { items, targets };
}

/** Chains keep their reference while their sessions and titles do not move. */
const isChainEqual = (
	left: readonly ScratchChainEntry[],
	right: readonly ScratchChainEntry[],
): boolean =>
	left.length === right.length &&
	left.every(
		(entry, index) =>
			entry.sessionId === right[index].sessionId &&
			entry.depth === right[index].depth,
	);

/**
 * Purpose: Render the scratch-files trigger and its grouped, session-agnostic menu.
 * Contract:
 * - Inputs: The shown session, the session list hook, the scratch loader bound to
 *   that session's workspace files, and the file window opener.
 * - Outputs: A toolbar icon button; its menu lists the files of the shown session
 *   first, then of each handoff parent. Picking a row opens the file window.
 * - Throws / Errors: Never throws; read failures render as a disabled row.
 */
export function ScratchFilesMenu({
	sessionId,
	useSessions,
	loadScratch,
	openFile,
}: ScratchFilesMenuProps) {
	const chain = useSessions(
		(state) => handoffChain(state, sessionId),
		isChainEqual,
	);
	const [open, setOpen] = useState(false);
	const [load, setLoad] = useState<ScratchMenuLoad>(LOADING_MENU);
	const controllerRef = useRef<AbortController | null>(null);
	useEffect(
		() => () => {
			controllerRef.current?.abort();
		},
		[],
	);
	const close = () => {
		controllerRef.current?.abort();
		setOpen(false);
	};
	const toggle = () => {
		if (open) {
			close();
			return;
		}
		controllerRef.current?.abort();
		const controller = new AbortController();
		controllerRef.current = controller;
		setLoad(LOADING_MENU);
		setOpen(true);
		void Promise.all(
			chain.map(
				async (entry): Promise<ScratchSessionGroup> => ({
					...entry,
					...(await loadScratch(entry.sessionId, controller.signal)),
				}),
			),
		).then((groups) => {
			if (controller.signal.aborted) return;
			setLoad({ status: "ready", groups });
		});
	};
	const { items, targets } = buildScratchMenu(load);
	return (
		<Menu
			open={open}
			portal
			compact
			align="end"
			listClassName="dsh-kanban-scratch-menu"
			onClose={close}
			onSelect={(id) => {
				const target = targets.get(id);
				if (target === undefined) return;
				close();
				openFile(target.ownerSessionId, target.path);
			}}
			items={items}
			anchor={
				<Tooltip label="Scratch files" portal>
					<Button
						variant="ghost"
						size="sm"
						className="dsh-tabs-icon-btn dsh-pin"
						aria-label="Scratch files"
						aria-haspopup="menu"
						aria-expanded={open}
						icon={<IconDeliverDocRegular size={14} />}
						onClick={toggle}
					/>
				</Tooltip>
			}
		/>
	);
}
