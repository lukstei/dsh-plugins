import type { ISession } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	ChatNode,
	ChatSnapshot,
	UseChat,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import { SessionSeq } from "@deepseek-ai/dsh-session/types";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { phraseRanges } from "./search-match.ts";

export interface KanbanJump {
	readonly seq: number;
	readonly query: string;
}

const HIGHLIGHT = "dsh-kanban-match";
const TICK_MS = 200;
const MAX_ATTEMPTS = 15;

function findMessageNode(chat: ChatSnapshot, seq: number) {
	return chat.nodes.values().find((value) => {
		// edge case: the node store is typed by its base shape; `kind` selects the payload
		const node = value as ChatNode;
		switch (node.kind) {
			case "user":
			case "steering":
				return node.data.seq === seq;
			// edge case: the display anchor can be an earlier streaming event
			case "assistant-step":
				return node.data.finalNode?.seq === seq;
			default:
				return false;
		}
	});
}

/** Open collapsed ancestors the way browser find does; true once nothing hides the element. */
function reveal(element: Element): boolean {
	let visible = true;
	for (
		let current: Element | null = element;
		current !== null;
		current = current.parentElement
	) {
		if (!current.hasAttribute("hidden")) continue;
		visible = false;
		// smell: relies on DSH Chat's browser-find listener; replace with a reveal API once one exists
		current.dispatchEvent(new Event("beforematch", { bubbles: true }));
	}
	return visible;
}

/** Scroll only the preview's own scrollports; `scrollIntoView` would also move the board. */
function scrollPreviewTo(row: HTMLElement, range: Range | undefined): void {
	let current =
		range === undefined
			? row.parentElement
			: range.startContainer.parentElement;
	while (current !== null) {
		const outer = current.hasAttribute("data-conversation-scroll");
		if (
			outer ||
			(current.scrollHeight > current.clientHeight &&
				/auto|scroll/.test(getComputedStyle(current).overflowY))
		) {
			const target = (range ?? row).getBoundingClientRect();
			current.scrollTop +=
				target.top -
				current.getBoundingClientRect().top -
				Math.max(0, (current.clientHeight - target.height) / 2);
		}
		if (outer) return;
		current = current.parentElement;
	}
}

/**
 * Purpose: Scroll the embedded transcript to the selected search match and highlight it.
 * Contract:
 * - Inputs: The requested jump (a new object per request), the preview's Chat hook, whether history is open, and the session whose history to load.
 * - Outputs: The children, plus a status line when the match cannot be shown. A new request or unmount removes the highlight.
 * - Throws / Errors: Never throws.
 */
export function KanbanMatchJump({
	jump,
	useChat,
	open,
	history,
	children,
}: {
	readonly jump: KanbanJump | undefined;
	readonly useChat: UseChat;
	readonly open: boolean;
	readonly history: ISession;
	readonly children: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const nodeKey = useChat((chat) =>
		jump === undefined ? undefined : findMessageNode(chat, jump.seq)?.key,
	);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		setFailed(false);
		const container = root.current;
		if (jump === undefined || container === null || !open) return;
		let cancelled = false;
		let attempts = 0;
		let timer: ReturnType<typeof setTimeout>;
		let marked: HTMLElement | undefined;
		const later = () => {
			if (cancelled) return;
			attempts += 1;
			if (attempts > MAX_ATTEMPTS) {
				setFailed(true);
				return;
			}
			timer = setTimeout(step, TICK_MS);
		};
		const step = () => {
			if (nodeKey === undefined) {
				// edge case: resolves without loading while another page is in flight, hence the retries
				void history.loadThrough(SessionSeq(jump.seq)).then(later);
				return;
			}
			// edge case: reasoning is not indexed, and its part shares the reply's node key
			const rows = [
				...container.querySelectorAll<HTMLElement>(
					`[data-chat-node-key="${CSS.escape(nodeKey)}"]:not([data-chat-group-part="reasoning"])`,
				),
			];
			// edge case: reveal every part before checking, so one tick opens them all
			if (rows.length === 0 || rows.map(reveal).includes(false)) {
				later();
				return;
			}
			const found = rows.map((row) => ({
				row,
				ranges: phraseRanges(row, jump.query),
			}));
			const target = found.find((part) => part.ranges.length > 0) ?? found[0];
			marked = target.row;
			marked.setAttribute("data-kanban-match", "");
			CSS.highlights.set(HIGHLIGHT, new Highlight(...target.ranges));
			scrollPreviewTo(target.row, target.ranges[0]);
		};
		// edge case: the first tick lets Chat place its own opening scroll position
		later();
		return () => {
			cancelled = true;
			clearTimeout(timer);
			if (marked === undefined) return;
			marked.removeAttribute("data-kanban-match");
			CSS.highlights.delete(HIGHLIGHT);
		};
	}, [jump, nodeKey, open, history]);

	return (
		<div className="dsh-kanban-preview-jump" ref={root}>
			{failed && (
				<div className="dsh-kanban-preview-jump-notice" role="status">
					Could not show this match in the preview.
				</div>
			)}
			{children}
		</div>
	);
}
