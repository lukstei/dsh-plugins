/**
 * Client orchestration for `dsh://ref` links: intercepts clicked links, resolves
 * hits on the Host, opens another session in a Session Tabs subwindow when
 * needed, scrolls and highlights the phrase, anchors the match bar near the
 * result, and supports returning to the origin link location.
 */
import type {
	ISessions,
	SessionReference,
	SessionTarget,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	ChatNode,
	ChatSnapshot,
} from "@deepseek-ai/dsh-client-ui-chat/client";
import type { UiConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { SessionSeq as toSessionSeq } from "@deepseek-ai/dsh-session/types";
import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import {
	phraseRanges,
	quoteWords,
} from "@lukstei/dsh-util/client/quote-match.ts";
import {
	CHAT_NODE_KEY_ATTRIBUTE,
	CONVERSATION_SCROLL_ATTRIBUTE,
	CONVERSATION_SESSION_ATTRIBUTE,
	revealHiddenAncestors,
	scrollIntoTranscript,
} from "@lukstei/dsh-util/hack/chat-dom";
import { captureLinks } from "@lukstei/dsh-util/hack/method-override";
import { parseRefLink, type RefLink } from "@lukstei/dsh-util/ref-link";
import type { ResolveHit, ResolveRequest, ResolveResult } from "../remote.ts";
import { MatchBar } from "./bar.ts";
import {
	clearRefHighlight,
	findMessageNode,
	paintRefHighlight,
	transcriptRowsFor,
} from "./ref-jump.ts";

const TICK_MS = 200;
const MAX_ATTEMPTS = 15;
/** The window's opening load can refuse the jump's page; ask once more after it settled. */
const RELOAD_AT = 6;

export interface SessionRefNavigatorDeps {
	readonly sessions: ISessions;
	readonly uiConversation: UiConversation;
	readonly tabs: () => ISessionTabs | undefined;
	readonly resolve: (
		request: ResolveRequest,
		signal: AbortSignal,
	) => Promise<RemoteResult<ResolveResult>>;
}

interface OriginLocation {
	readonly sessionId: SessionId;
	readonly anchor: HTMLAnchorElement;
	readonly nodeKey: string | undefined;
	readonly seq: number | undefined;
	readonly scrollTop: number | undefined;
}

type JumpOutcome =
	| "shown"
	| "not-found"
	| "failed"
	| "no-window"
	| "superseded";

export class SessionRefNavigator {
	private readonly bar: MatchBar;
	private generation = 0;
	private controller: AbortController | undefined;
	private hits: readonly ResolveHit[] = [];
	private index = -1;
	private hasMore = false;
	private truncatedLineage = false;
	private query: string | undefined;
	private origin: OriginLocation | undefined;
	private openedOverlay = false;

	constructor(private readonly deps: SessionRefNavigatorDeps) {
		this.bar = new MatchBar({
			older: () => this.step(1),
			newer: () => this.step(-1),
			back: () => void this.returnToOrigin(),
			dismiss: () => this.dismiss(),
		});
	}

	/** Install the capture-phase link listener and return its removal plus cleanup. */
	install(): () => void {
		const restore = captureLinks(globalThis.document, (anchor, event) =>
			this.onLinkClick(anchor, event),
		);
		return () => {
			restore();
			this.dispose();
		};
	}

	/** Stop any in-flight jump, remove the bar and clear the highlight. */
	dispose(): void {
		this.dismiss();
	}

	private dismiss(): void {
		this.generation += 1;
		this.controller?.abort();
		this.controller = undefined;
		this.bar.dispose();
		this.clearHighlight();
		this.hits = [];
		this.index = -1;
		this.hasMore = false;
		this.truncatedLineage = false;
		this.query = undefined;
		this.origin = undefined;
		this.openedOverlay = false;
	}

	private onLinkClick(anchor: HTMLAnchorElement, event: MouseEvent): boolean {
		const link = parseRefLink(anchor.href, anchor.textContent ?? "");
		if (link === undefined) return false;
		// Cancel before routing: a throw from the route must not fall through to the browser
		event.preventDefault();
		const conversation = anchor.closest<HTMLElement>(
			`[${CONVERSATION_SESSION_ATTRIBUTE}]`,
		);
		const originRaw =
			conversation === null
				? null
				: conversation.getAttribute(CONVERSATION_SESSION_ATTRIBUTE);
		if (originRaw === null || originRaw === "") {
			this.showFailure(
				"Could not determine the source session for this reference.",
			);
			return true;
		}
		const originSessionId = originRaw as SessionId;
		const row = anchor.closest<HTMLElement>(`[${CHAT_NODE_KEY_ATTRIBUTE}]`);
		const nodeKey = row?.getAttribute(CHAT_NODE_KEY_ATTRIBUTE) || undefined;
		const beforeSeq = this.beforeSeqOf(nodeKey, originSessionId);
		const scroller = anchor.closest<HTMLElement>(
			`[${CONVERSATION_SCROLL_ATTRIBUTE}]`,
		);
		const origin: OriginLocation = {
			sessionId: originSessionId,
			anchor,
			nodeKey,
			seq: beforeSeq,
			scrollTop: scroller?.scrollTop,
		};
		void this.start(link, origin);
		return true;
	}

	private beforeSeqOf(
		nodeKey: string | undefined,
		sessionId: SessionId,
	): number | undefined {
		if (nodeKey === undefined) return undefined;
		const chat = this.chatSnapshotOf(sessionId);
		if (chat === undefined) return undefined;
		const node = chat.nodes.values().find((value) => value.key === nodeKey);
		if (node === undefined) return undefined;
		const seq = node.anchorSeq;
		return Number.isSafeInteger(seq) && seq >= 0 ? seq : undefined;
	}

	private chatSnapshotOf(sessionId: SessionId): ChatSnapshot | undefined {
		const binding = this.deps.sessions.binding(sessionId);
		if (binding === undefined) return undefined;
		return this.deps.uiConversation
			.binding(binding)
			.target("chat")
			.getSnapshot();
	}

	private async start(link: RefLink, origin: OriginLocation): Promise<void> {
		const generation = ++this.generation;
		this.controller?.abort();
		const controller = new AbortController();
		this.controller = controller;
		this.bar.dismiss();
		this.clearHighlight();
		this.hits = [];
		this.index = -1;
		this.hasMore = false;
		this.truncatedLineage = false;
		this.query = link.query;
		this.origin = origin;
		this.openedOverlay = false;
		const request: ResolveRequest = {
			originSessionId: origin.sessionId,
			...(origin.seq === undefined ? {} : { beforeSeq: origin.seq }),
			...(link.query === undefined ? {} : { query: link.query }),
			...(link.role === undefined ? {} : { role: link.role }),
			...(link.sessionId === undefined
				? {}
				: { targetSessionId: link.sessionId }),
			...(link.seq === undefined ? {} : { targetSeq: link.seq }),
		};
		let result: RemoteResult<ResolveResult>;
		try {
			result = await this.deps.resolve(request, controller.signal);
		} catch (error) {
			if (generation !== this.generation || controller.signal.aborted) return;
			console.error("session-ref: resolve failed", error);
			this.showFailure("Could not resolve this reference.");
			return;
		}
		if (generation !== this.generation || controller.signal.aborted) return;
		if (!result.ok) {
			console.warn("session-ref: resolve failed", result.error);
			this.showFailure("Could not resolve this reference.");
			return;
		}
		const value = result.value;
		if (generation !== this.generation) return;
		this.hits = value.hits;
		this.hasMore = value.hasMore;
		this.truncatedLineage = value.truncatedLineage;
		if (value.hits.length === 0) {
			this.index = -1;
			this.bar.showMessage(this.noMatchMessage());
			return;
		}
		// Start at the earliest occurrence unless the link gave an explicit session/seq target.
		const hasDirectTarget =
			link.sessionId !== undefined && link.seq !== undefined;
		this.index = hasDirectTarget ? 0 : value.hits.length - 1;
		this.renderBar(true);
		await this.jumpTo(this.index, generation);
	}

	private noMatchMessage(): string {
		const prefix =
			this.query === undefined
				? "No match found."
				: `No match found for "${this.query}".`;
		return this.truncatedLineage
			? `${prefix} Some parent sessions could not be searched (truncated lineage).`
			: prefix;
	}

	private step(delta: number): void {
		const next = this.index + delta;
		if (next < 0 || next >= this.hits.length) return;
		this.index = next;
		this.renderBar(false);
		const generation = ++this.generation;
		void this.jumpTo(next, generation);
	}

	private renderBar(focus: boolean): void {
		const hit = this.hits[this.index];
		if (hit === undefined) return;
		const total = this.hits.length;
		this.bar.showMatches({
			position: total - this.index,
			total,
			hasMore: this.hasMore,
			canOlder: this.index < total - 1,
			canNewer: this.index > 0,
			canReturn: this.origin !== undefined,
			focus,
		});
	}

	private async returnToOrigin(): Promise<void> {
		const origin = this.origin;
		if (origin === undefined) return;
		const openedOverlay = this.openedOverlay;
		this.dismiss();
		if (openedOverlay) {
			const tabs = this.deps.tabs();
			if (tabs !== undefined) {
				const state = tabs.getSnapshot();
				const root = state.selectedId;
				if (root !== undefined && !state.native) {
					tabs.closeOverlay(root, 0);
				}
			}
		}
		const restored = this.restoreOriginScroll(origin);
		if (!restored && origin.seq !== undefined) {
			let reference: SessionReference | undefined;
			try {
				reference = this.deps.sessions.retain(origin.sessionId, {
					source: "dsh-session-ref",
				});
				await reference.ready;
				await reference.binding.session.loadThrough(toSessionSeq(origin.seq));
				const nodeKey =
					origin.nodeKey ??
					findMessageNode(
						this.chatSnapshotOf(origin.sessionId) as ChatSnapshot,
						origin.seq,
					)?.key;
				if (nodeKey !== undefined) {
					const rows = transcriptRowsFor(
						globalThis.document,
						origin.sessionId,
						nodeKey,
					);
					if (
						rows.length > 0 &&
						rows.map(revealHiddenAncestors).every(Boolean)
					) {
						scrollIntoTranscript(rows[0]);
					}
				}
			} catch (error) {
				console.error("session-ref: could not return to origin", error);
			} finally {
				reference?.release();
			}
		}
	}

	private restoreOriginScroll(origin: OriginLocation): boolean {
		if (origin.anchor.isConnected) {
			scrollIntoTranscript(origin.anchor);
			return true;
		}
		if (origin.nodeKey !== undefined) {
			const rows = transcriptRowsFor(
				globalThis.document,
				origin.sessionId,
				origin.nodeKey,
			);
			if (rows.length > 0) {
				scrollIntoTranscript(rows[0]);
				return true;
			}
		}
		const conversation = globalThis.document.querySelector<HTMLElement>(
			`[${CONVERSATION_SESSION_ATTRIBUTE}="${CSS.escape(origin.sessionId)}"]`,
		);
		const scroller = conversation?.closest<HTMLElement>(
			`[${CONVERSATION_SCROLL_ATTRIBUTE}]`,
		);
		if (
			scroller !== null &&
			scroller !== undefined &&
			origin.scrollTop !== undefined
		) {
			scroller.scrollTop = origin.scrollTop;
			return true;
		}
		return false;
	}

	private async jumpTo(index: number, generation: number): Promise<void> {
		const hit = this.hits[index];
		if (hit === undefined) return;
		this.clearHighlight();
		const outcome = await this.performJump(hit, generation);
		if (generation !== this.generation || outcome === "superseded") return;
		if (outcome === "shown") return;
		this.showFailure(
			outcome === "no-window"
				? "Could not open the parent session window."
				: "Could not show this match.",
		);
	}

	private async performJump(
		hit: ResolveHit,
		generation: number,
	): Promise<JumpOutcome> {
		const origin = this.origin;
		if (origin === undefined) return "failed";
		const tabs = this.deps.tabs();
		if (tabs !== undefined) {
			const state = tabs.getSnapshot();
			const displayed = displayedSessionId(state);
			if (displayed !== hit.sessionId) {
				try {
					if (!this.showSession(tabs, state, origin.sessionId, hit.sessionId)) {
						return "no-window";
					}
				} catch (error) {
					if (generation !== this.generation) return "superseded";
					console.error(
						"session-ref: could not open the session window",
						error,
					);
					return "failed";
				}
				if (generation !== this.generation) return "superseded";
			}
		} else if (hit.sessionId !== origin.sessionId) {
			return "no-window";
		}
		let reference: SessionReference | undefined;
		try {
			reference = this.deps.sessions.retain(hit.sessionId, {
				source: "dsh-session-ref",
			});
			await reference.ready;
			if (generation !== this.generation) return "superseded";
			await reference.binding.session.loadThrough(toSessionSeq(hit.seq));
			if (generation !== this.generation) return "superseded";
			return await this.scrollToHit(hit, reference, generation);
		} catch (error) {
			if (generation !== this.generation) return "superseded";
			console.error("session-ref: could not show the match", error);
			return "failed";
		} finally {
			reference?.release();
		}
	}

	private showSession(
		tabs: ISessionTabs,
		state: ReturnType<ISessionTabs["getSnapshot"]>,
		origin: SessionId,
		target: SessionId,
	): boolean {
		const root = state.selectedId;
		if (root === undefined || state.native) return false;
		const stack = state.overlayStacks.get(root) ?? [];
		const originVisible =
			origin === root ||
			stack.some(
				(window) =>
					window.kind === "session" &&
					targetSessionId(window.target) === origin,
			);
		if (!originVisible) return false;
		if (target === root) {
			tabs.closeOverlay(root, 0);
			this.openedOverlay = false;
		} else {
			tabs.open(root, { kind: "session", target });
			this.openedOverlay = true;
		}
		return true;
	}

	private async scrollToHit(
		hit: ResolveHit,
		reference: SessionReference,
		generation: number,
	): Promise<JumpOutcome> {
		for (let attempt = 0; attempt <= MAX_ATTEMPTS; attempt += 1) {
			if (generation !== this.generation) return "superseded";
			const chat = this.deps.uiConversation
				.binding(reference.binding)
				.target("chat")
				.getSnapshot();
			const node: ChatNode | undefined =
				chat === undefined ? undefined : findMessageNode(chat, hit.seq);
			if (node !== undefined) {
				const rows = transcriptRowsFor(
					globalThis.document,
					hit.sessionId,
					node.key,
				);
				if (rows.length > 0 && rows.map(revealHiddenAncestors).every(Boolean)) {
					const ranges = this.highlightRanges(rows);
					if (generation !== this.generation) return "superseded";
					const spans = paintRefHighlight(ranges, rows);
					const anchor = spans[0] ?? rows[0];
					scrollIntoTranscript(anchor);
					await nextFrame();
					if (generation !== this.generation) return "superseded";
					// edge case: paging and fold transitions move the viewport after the first scroll.
					scrollIntoTranscript(anchor);
					this.bar.positionAt(
						anchor,
						anchor.closest<HTMLElement>(`[${CONVERSATION_SCROLL_ATTRIBUTE}]`) ??
							undefined,
					);
					return "shown";
				}
			}
			if (attempt === RELOAD_AT) {
				await reference.binding.session.loadThrough(toSessionSeq(hit.seq));
				if (generation !== this.generation) return "superseded";
			}
			await sleep(TICK_MS);
		}
		return "not-found";
	}

	private highlightRanges(rows: readonly HTMLElement[]): readonly Range[] {
		const query = this.query;
		if (query === undefined) return [];
		for (const words of quoteWords(query)) {
			const ranges = rows.flatMap((row) => [...phraseRanges(row, words)]);
			if (ranges.length > 0) return ranges;
		}
		return [];
	}

	private clearHighlight(): void {
		clearRefHighlight();
	}

	private showFailure(message: string): void {
		this.generation += 1;
		this.controller?.abort();
		this.controller = undefined;
		this.hits = [];
		this.index = -1;
		this.clearHighlight();
		this.bar.showMessage(message);
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		if (typeof requestAnimationFrame === "function") {
			requestAnimationFrame(() => resolve());
			return;
		}
		setTimeout(resolve, 0);
	});
}

function targetSessionId(target: SessionTarget): SessionId {
	return typeof target === "string" ? target : target.childSessionId;
}

/** The session currently displayed by Session Tabs, or undefined when hidden or native. */
function displayedSessionId(
	state: ReturnType<ISessionTabs["getSnapshot"]>,
): SessionId | undefined {
	if (state.selectedId === undefined || state.native) return undefined;
	const stack = state.overlayStacks.get(state.selectedId);
	const top = stack === undefined ? undefined : stack.at(-1);
	if (top === undefined) return state.selectedId;
	return top.kind === "session" ? targetSessionId(top.target) : undefined;
}
