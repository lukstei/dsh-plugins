/**
 * Purpose: Render the workspace toolbar and the one shown session with its overlay windows.
 * Contract:
 * - Inputs: PropsRuntime, PropsRenderSlots, and PropsRenderFactories from the DSH slots system.
 * - Outputs: Toolbar row (session title, actions), the overlay stack and the conversation.
 * - Errors: Never throws; renders nothing while no session is shown.
 */
import type {
	WorkspaceFileBytes,
	WorkspaceFileStat,
	WorkspaceFileText,
} from "@deepseek-ai/dsh-api-workspace-files/types";
import type {
	ConversationViewsProps,
	InputActions,
	WorkspaceSelectedHandler,
} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {
	MarkdownLabels,
	TagTone,
} from "@deepseek-ai/dsh-client-ui-primitives";
import {
	Button,
	CodeBlock,
	IconCheckOutlineRegular,
	IconChevronLeftOutlineRegular,
	IconCloseOutlineRegular,
	IconCopyOutlineRegular,
	IconFullscreenOutlineRegular,
	isBehindModal,
	languageForPath,
	MarkdownDelegateProvider,
	MarkdownText,
	observeComposition,
	PathLabel,
	Tag,
	Tooltip,
	useClipboardCopy,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type {
	PropsRenderFactories,
	PropsRenderSlots,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	RemoteDecoded,
	RemoteResult,
} from "@deepseek-ai/dsh-typert-protocol";
import {
	isAbsoluteWorkspacePath,
	pathPartsOf,
	relativizeToCwd,
	resolveWorkspacePath,
	sessionFileAddress,
} from "@deepseek-ai/dsh-util-workspace-path";
import { conversationPanePhase } from "@lukstei/dsh-util/hack/conversation-pane-phase";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { imageMimeTypeOf, previewKindOf } from "./file-preview.ts";
import "./contract.ts";
import { QuoteSource } from "@lukstei/dsh-util/client/QuoteSource.tsx";
import {
	CODE_LINE_SELECTOR,
	COMPOSER_INPUT_SELECTOR,
} from "@lukstei/dsh-util/hack/chat-dom";
import { sessionPanelStore } from "./panel-store.ts";
import { ToolbarStatus } from "./SessionTitle.tsx";
import { SessionSidePanel } from "./SidePanel.tsx";
import { sessionTabsStore, type TabOverlay } from "./session-tabs-store.ts";
import { SIDE_WINDOW_MIN_AVAILABLE } from "./styles.ts";
import { OVERLAY_VIEW_CLASS, SIDE_WINDOW_CLASS } from "./window-classes.ts";

/** Normalize separators and `.`/`..` segments for a POSIX, drive, or UNC path. */
function normalizeOverlayPath(path: string): string {
	const raw = path.replace(/\\/g, "/");
	let prefix = "";
	let rest = raw;
	const uncMatch = /^(\/\/[^/]+\/[^/]+)(?:\/(.*))?$/.exec(raw);
	if (uncMatch !== null) {
		prefix = `${uncMatch[1]}/`;
		rest = uncMatch[2] ?? "";
	} else if (/^[A-Za-z]:\//.test(raw)) {
		prefix = raw.slice(0, 3);
		rest = raw.slice(3);
	} else if (raw.startsWith("/")) {
		prefix = "/";
		rest = raw.slice(1);
	}
	const resolved: string[] = [];
	for (const segment of rest.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (resolved.length > 0 && resolved[resolved.length - 1] !== "..") {
				resolved.pop();
			} else if (prefix === "") {
				resolved.push("..");
			}
			continue;
		}
		resolved.push(segment);
	}
	return `${prefix}${resolved.join("/")}`;
}

/** Resolve a Markdown file link against the active overlay document's directory. */
export function resolveOverlayFilePath(
	baseDocumentPath: string,
	targetPath: string,
): string {
	if (isAbsoluteWorkspacePath(targetPath)) return targetPath;
	return normalizeOverlayPath(
		`${pathPartsOf(baseDocumentPath).directory}${targetPath}`,
	);
}

/**
 * Return candidate paths for a Markdown file link in RFC 3986 order:
 * document-relative first, then workspace-root fallback when distinct.
 */
export function overlayFileCandidates(
	ownerCwd: string | undefined,
	baseDocumentPath: string,
	targetPath: string,
): string[] {
	if (isAbsoluteWorkspacePath(targetPath)) return [targetPath];
	const relativeCandidate = resolveOverlayFilePath(
		baseDocumentPath,
		targetPath,
	);
	if (ownerCwd === undefined || ownerCwd === "") return [relativeCandidate];
	const workspaceCandidate = normalizeOverlayPath(
		resolveWorkspacePath(ownerCwd, targetPath),
	);
	if (workspaceCandidate === relativeCandidate) return [relativeCandidate];
	return [relativeCandidate, workspaceCandidate];
}

/** Resolve the first existing candidate, falling back only when the primary entry is missing. */
async function resolveExistingOverlayPath(
	statFile: NonNullable<TabOverlayServices["statFile"]>,
	ownerSessionId: SessionId,
	primary: string,
	fallback: string,
	signal: AbortSignal,
): Promise<string> {
	const primaryStat = await statFile(ownerSessionId, primary, signal);
	if (primaryStat.ok || primaryStat.error.code !== "workspace-file/not-found") {
		return primary;
	}
	const fallbackStat = await statFile(ownerSessionId, fallback, signal);
	return fallbackStat.ok ? fallback : primary;
}

/** English chrome for Markdown rendered inside a pane. */
const MARKDOWN_LABELS: MarkdownLabels = {
	code: {
		copyLabel: "Copy",
		copiedLabel: "Copied",
		toolbarLabels: {
			codeLabel: "Code",
			wrapLabel: "Wrap",
			unwrapLabel: "Unwrap",
		},
	},
	footnotes: "Footnotes",
};

/** Host services a pane needs, supplied by the plugin's inject face. */
export interface SessionPaneServices {
	openWorkspace: WorkspaceSelectedHandler;
}

/** Host services the overlay occupants need, supplied by the plugin's inject face. */
export interface TabOverlayServices extends SessionPaneServices {
	readFile: (
		sessionId: SessionId,
		path: string,
		offset: number,
		signal: AbortSignal,
	) => Promise<RemoteResult<WorkspaceFileText>>;
	readBytes: (
		sessionId: SessionId,
		path: string,
		signal: AbortSignal,
	) => Promise<RemoteResult<RemoteDecoded<WorkspaceFileBytes>>>;
	statFile?: (
		sessionId: SessionId,
		path: string,
		signal: AbortSignal,
	) => Promise<RemoteResult<WorkspaceFileStat>>;
	openInSidebar: (hostId: SessionId, address: string) => void;
}

type PaneHooks = Pick<
	PropsRuntime<"sessionTabs.pane">,
	"useSession" | "useConversation" | "useSessions"
>;

function usePanePhase(
	sessionId: SessionId,
	{ useSession, useConversation, useSessions }: PaneHooks,
): { phase: "settling" | "hero" | "active"; hero: boolean } {
	const session = useSession((value) => value);
	const conversation = useConversation((value) => value);
	const summaryBlank = useSessions((state) => state.byId[sessionId]?.blank);
	return conversationPanePhase({
		activeTargets: conversation.activeTargets.size,
		blank: session.blank,
		awaitingFirstTurn: session.awaitingFirstTurn,
		running: session.running,
		promptAttempted: session.promptAttempted,
		openState: session.openState,
		summaryBlank,
	});
}

type FilePageState =
	| {
			status: "markdown";
			address: string;
			text: string;
			nextOffset: number | undefined;
			/** Why the last "Load more" failed; `nextOffset` stays so it can be retried. */
			moreError?: string;
	  }
	| {
			status: "text";
			address: string;
			text: string;
			nextOffset: number | undefined;
			/** Why the last "Load more" failed; `nextOffset` stays so it can be retried. */
			moreError?: string;
	  };

type FileViewState =
	| { status: "loading" }
	| FilePageState
	| { status: "image"; url: string }
	| { status: "failed"; message: string };

/** Copies a file overlay's text; disabled until every page has loaded. */
function CopyContentsButton({ contents }: { contents: string | undefined }) {
	const { copied, onCopy } = useClipboardCopy(contents ?? "");
	const label =
		contents === undefined
			? "Loading full file…"
			: copied
				? "Copied!"
				: "Copy contents";
	return (
		<Tooltip label={label} portal>
			<button
				type="button"
				className="dsh-tabs-overlay-icon-btn"
				aria-label="Copy contents"
				disabled={contents === undefined}
				onClick={(event) => {
					event.stopPropagation();
					onCopy();
				}}
			>
				{copied ? (
					<IconCheckOutlineRegular size={14} />
				) : (
					<IconCopyOutlineRegular size={14} />
				)}
			</button>
		</Tooltip>
	);
}

/**
 * Copies the path a file window shows. It leads the path rather than following it, so the trailing
 * copy icon keeps meaning "the file's text"; the tooltip repeats no path the row already shows.
 */
function CopyPathButton({ path }: { path: string }) {
	const { copied, onCopy } = useClipboardCopy(path);
	return (
		<Tooltip label={copied ? "Copied!" : "Copy path"} portal>
			<button
				type="button"
				className="dsh-tabs-overlay-icon-btn"
				data-file-path-copy
				data-copied={copied ? "true" : undefined}
				aria-label={copied ? "Copied path" : "Copy path"}
				onClick={(event) => {
					event.stopPropagation();
					onCopy();
				}}
			>
				{copied ? (
					<IconCheckOutlineRegular size={14} />
				) : (
					<IconCopyOutlineRegular size={14} />
				)}
			</button>
		</Tooltip>
	);
}

const LINKED_LINE_CLASS = "dsh-tabs-linked-line";
const MAX_LINKED_RANGE_AUTOLOAD_LINES = 200;

/** Mark the 1-based line (or inclusive range) inside a CodeBlock container and return the first line element. */
export function syncLinkedLineHighlight(
	container:
		| { querySelectorAll(selector: string): ArrayLike<Element> }
		| null
		| undefined,
	line: number | undefined,
	endLine?: number,
): Element | undefined {
	if (container === null || container === undefined) return undefined;
	const rows = container.querySelectorAll(`pre ${CODE_LINE_SELECTOR}`);
	const hasTarget =
		line !== undefined && Number.isSafeInteger(line) && line >= 1;
	const start = hasTarget ? line - 1 : -1;
	const end =
		hasTarget &&
		endLine !== undefined &&
		Number.isSafeInteger(endLine) &&
		endLine >= line
			? endLine - 1
			: start;
	for (let i = 0; i < rows.length; i += 1) {
		const row = rows[i];
		const shouldHighlight = hasTarget && i >= start && i <= end;
		const highlighted = row.classList.contains(LINKED_LINE_CLASS);
		if (shouldHighlight && !highlighted) {
			row.classList.add(LINKED_LINE_CLASS);
		} else if (!shouldHighlight && highlighted) {
			row.classList.remove(LINKED_LINE_CLASS);
		}
	}
	return hasTarget ? rows[start] : undefined;
}

/** Inline Markdown/text/image preview for one addressed file; other formats fall back to the Sidebar. */
function FileOverlay({
	hostSessionId,
	overlay,
	readFile,
	readBytes,
	statFile,
	openInSidebar,
	inputActions,
	useSessions,
}: Pick<
	TabOverlayServices,
	"readFile" | "readBytes" | "statFile" | "openInSidebar"
> & {
	useSessions: PaneHooks["useSessions"];
	hostSessionId: SessionId;
	overlay: Extract<TabOverlay, { kind: "file" }>;
	inputActions?: Pick<
		InputActions,
		"insertQuote" | "insertText" | "captureInsertion" | "persistDraft"
	>;
}) {
	const { path, ownerSessionId } = overlay;
	const kind = previewKindOf(path);
	const rendered = kind === "markdown" && overlay.source !== true;
	const [state, setState] = useState<FileViewState>({ status: "loading" });
	const [loadingMore, setLoadingMore] = useState(false);
	const controllerRef = useRef<AbortController | null>(null);
	const objectUrlRef = useRef<string | undefined>(undefined);
	const ownerCwd = useSessions((state) => state.byId[ownerSessionId]?.cwd);
	const hostCwd = useSessions((state) => state.byId[hostSessionId]?.cwd);
	const quotePath = resolveWorkspacePath(
		ownerCwd,
		overlay.fullPath ?? overlay.path,
	);
	const codeContentRef = useRef<HTMLDivElement>(null);
	const scrolledTargetRef = useRef<string | undefined>(undefined);
	const scrollRestoredRef = useRef(false);
	const loadMoreRef = useRef<() => Promise<void>>(async () => {});
	const fullText =
		(state.status === "markdown" || state.status === "text") &&
		state.address === overlay.address &&
		state.nextOffset === undefined
			? state.text
			: undefined;
	useEffect(() => {
		if (fullText !== undefined) {
			sessionTabsStore.updateFileOverlayContents(
				hostSessionId,
				overlay.address,
				fullText,
			);
		}
	}, [fullText, hostSessionId, overlay]);

	const baseDocumentPath = overlay.fullPath ?? overlay.path;
	const linkResolveRef = useRef<AbortController | null>(null);
	useEffect(
		() => () => {
			linkResolveRef.current?.abort();
			linkResolveRef.current = null;
		},
		[],
	);
	const handleOpenMarkdownFile = useMemo(
		() =>
			(targetPath: string, options?: { line?: number; endLine?: number }) => {
				const openResolved = (resolvedPath: string) => {
					sessionTabsStore.open(
						hostSessionId,
						{
							kind: "file",
							address: sessionFileAddress(overlay.ownerSessionId, resolvedPath),
							ownerSessionId: overlay.ownerSessionId,
							path: resolvedPath,
							line: options?.line,
							endLine: options?.endLine,
						},
						{ stack: true },
					);
				};
				const candidates = overlayFileCandidates(
					ownerCwd,
					baseDocumentPath,
					targetPath,
				);
				const primary = candidates[0];
				if (primary === undefined) return;
				const fallback = candidates[1];
				// Skip stat when there is no distinct fallback or when the primary path is not yet absolute
				if (
					fallback === undefined ||
					statFile === undefined ||
					!isAbsoluteWorkspacePath(primary) ||
					!isAbsoluteWorkspacePath(fallback)
				) {
					openResolved(primary);
					return;
				}
				linkResolveRef.current?.abort();
				const controller = new AbortController();
				linkResolveRef.current = controller;
				void resolveExistingOverlayPath(
					statFile,
					overlay.ownerSessionId,
					primary,
					fallback,
					controller.signal,
				).then((resolved) => {
					if (!controller.signal.aborted) openResolved(resolved);
				});
			},
		[
			hostSessionId,
			overlay.ownerSessionId,
			ownerCwd,
			baseDocumentPath,
			statFile,
		],
	);

	const targetEnd =
		overlay.line !== undefined
			? Math.max(overlay.line, overlay.endLine ?? overlay.line)
			: undefined;
	const targetKey =
		overlay.line !== undefined
			? `${overlay.address}:${overlay.line}:${targetEnd}`
			: undefined;
	useEffect(() => {
		const container = codeContentRef.current;
		const targetLine = overlay.line;
		// The code view also shows a Markdown file's source while its rendered form is hidden
		const codeShown =
			state.status === "text" || (state.status === "markdown" && !rendered);
		if (
			targetKey === undefined ||
			!codeShown ||
			state.address !== overlay.address ||
			targetLine === undefined
		) {
			if (targetKey === undefined || rendered) {
				scrolledTargetRef.current = undefined;
			}
			syncLinkedLineHighlight(container, undefined);
			return;
		}
		// edge case: cap auto-paging for large #L ranges so jumping to a deep anchor stays responsive
		const loadUntilLine =
			overlay.endLine !== undefined
				? Math.min(
						overlay.endLine,
						targetLine + MAX_LINKED_RANGE_AUTOLOAD_LINES,
					)
				: targetLine;
		const row = syncLinkedLineHighlight(container, targetLine, overlay.endLine);
		if (
			state.nextOffset !== undefined &&
			loadUntilLine >= state.nextOffset &&
			state.moreError === undefined
		) {
			if (!loadingMore) {
				void loadMoreRef.current();
			}
		}
		if (
			row !== undefined &&
			scrolledTargetRef.current !== targetKey &&
			(state.nextOffset === undefined || targetLine < state.nextOffset)
		) {
			row.scrollIntoView({ block: "center" });
			scrolledTargetRef.current = targetKey;
		}
		if (container === null || typeof MutationObserver === "undefined") {
			return;
		}
		const observer = new MutationObserver(() => {
			const updatedRow = syncLinkedLineHighlight(
				container,
				targetLine,
				overlay.endLine,
			);
			if (
				updatedRow !== undefined &&
				scrolledTargetRef.current !== targetKey &&
				(state.nextOffset === undefined || targetLine < state.nextOffset)
			) {
				updatedRow.scrollIntoView({ block: "center" });
				scrolledTargetRef.current = targetKey;
			}
		});
		observer.observe(container, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
		};
	}, [
		targetKey,
		overlay.address,
		overlay.line,
		overlay.endLine,
		state,
		loadingMore,
		rendered,
	]);

	useEffect(() => {
		const controller = new AbortController();
		controllerRef.current = controller;
		setState({ status: "loading" });
		setLoadingMore(false);
		const load = async () => {
			if (kind === "image") {
				const mime = imageMimeTypeOf(path);
				if (mime === undefined) {
					setState({ status: "failed", message: "Unsupported preview" });
					return;
				}
				const bytes = await readBytes(ownerSessionId, path, controller.signal);
				if (controller.signal.aborted) return;
				if (!bytes.ok) {
					setState({ status: "failed", message: bytes.error.message });
					return;
				}
				if (bytes.value.absolutePath) {
					sessionTabsStore.updateFileOverlayFullPath(
						hostSessionId,
						overlay.address,
						bytes.value.absolutePath,
					);
				}
				const objectUrl = URL.createObjectURL(
					new Blob([bytes.value.data], { type: mime }),
				);
				objectUrlRef.current = objectUrl;
				setState({ status: "image", url: objectUrl });
				return;
			}
			const page = await readFile(ownerSessionId, path, 1, controller.signal);
			if (controller.signal.aborted) return;
			if (!page.ok) {
				setState({ status: "failed", message: page.error.message });
				return;
			}
			if (page.value.absolutePath) {
				sessionTabsStore.updateFileOverlayFullPath(
					hostSessionId,
					overlay.address,
					page.value.absolutePath,
				);
			}
			setState({
				status: kind,
				address: overlay.address,
				text: page.value.text,
				nextOffset:
					page.value.eof || page.value.lines === 0
						? undefined
						: page.value.offset + page.value.lines,
			});
		};
		void load();
		return () => {
			controller.abort();
			if (controllerRef.current === controller) controllerRef.current = null;
			if (objectUrlRef.current !== undefined) {
				URL.revokeObjectURL(objectUrlRef.current);
				objectUrlRef.current = undefined;
			}
		};
	}, [
		kind,
		path,
		ownerSessionId,
		hostSessionId,
		readFile,
		readBytes,
		overlay.address,
	]);

	const loadMore = async () => {
		if (loadingMore) return;
		if (state.status !== "text" && state.status !== "markdown") return;
		const nextOffset = state.nextOffset;
		const controller = controllerRef.current;
		if (
			nextOffset === undefined ||
			controller === null ||
			controller.signal.aborted
		) {
			return;
		}
		setLoadingMore(true);
		setState((previous) =>
			previous.status === "text" || previous.status === "markdown"
				? { ...previous, moreError: undefined }
				: previous,
		);
		const page = await readFile(
			ownerSessionId,
			path,
			nextOffset,
			controller.signal,
		);
		if (controller.signal.aborted) return;
		setLoadingMore(false);
		if (!page.ok) {
			setState((previous) =>
				previous.status === "text" || previous.status === "markdown"
					? { ...previous, moreError: page.error.message }
					: previous,
			);
			return;
		}
		setState((previous) =>
			previous.status === "text" || previous.status === "markdown"
				? {
						...previous,
						text: `${previous.text}\n${page.value.text}`,
						nextOffset:
							page.value.eof || page.value.lines === 0
								? undefined
								: page.value.offset + page.value.lines,
					}
				: previous,
		);
	};
	loadMoreRef.current = loadMore;

	if (state.status === "loading") {
		return <p className="dsh-tabs-file-note">Loading…</p>;
	}
	if (state.status === "failed") {
		return (
			<div className="dsh-tabs-file-note">
				<p>{state.message}</p>
				<button
					type="button"
					className="dsh-tabs-btn"
					onClick={() => openInSidebar(hostSessionId, overlay.address)}
				>
					Open in sidebar
				</button>
			</div>
		);
	}
	if (state.status === "image") {
		return (
			<div className="dsh-tabs-file dsh-tabs-file-media">
				<img
					className="dsh-tabs-file-image"
					src={state.url}
					alt={overlay.title}
				/>
			</div>
		);
	}
	const truncated = state.nextOffset !== undefined;
	return (
		<div
			className="dsh-tabs-file"
			ref={(element) => {
				if (element === null || scrollRestoredRef.current) return;
				scrollRestoredRef.current = true;
				// read from the store: scrolling saves without publishing, so `overlay` can be stale
				const saved = sessionTabsStore.getOverlay(hostSessionId);
				if (saved?.kind !== "file" || saved.scrollTop === undefined) return;
				element.scrollTop = saved.scrollTop;
				// the saved position outranks the jump to a linked line
				scrolledTargetRef.current = targetKey;
			}}
			onScroll={(event) => {
				sessionTabsStore.saveFileScroll(
					hostSessionId,
					overlay.address,
					event.currentTarget.scrollTop,
				);
			}}
		>
			{state.status === "markdown" && rendered ? (
				<QuoteSource
					className="dsh-tabs-file-markdown"
					kind="markdown"
					path={quotePath}
					cwd={hostCwd}
					inputActions={inputActions}
				>
					<MarkdownDelegateProvider openFile={handleOpenMarkdownFile}>
						<MarkdownText text={state.text} labels={MARKDOWN_LABELS} />
					</MarkdownDelegateProvider>
				</QuoteSource>
			) : (
				<QuoteSource
					className="dsh-tabs-file-code"
					kind="code"
					path={quotePath}
					cwd={hostCwd}
					inputActions={inputActions}
				>
					<CodeBlock
						code={state.text}
						lang={languageForPath(path)}
						lineNumbers
						streaming={truncated}
						contentRef={codeContentRef}
						copyLabel={MARKDOWN_LABELS.code.copyLabel}
						copiedLabel={MARKDOWN_LABELS.code.copiedLabel}
						toolbarLabels={MARKDOWN_LABELS.code.toolbarLabels}
					/>
				</QuoteSource>
			)}
			{truncated && (
				<p className="dsh-tabs-file-note">
					{loadingMore
						? "Loading…"
						: (state.moreError ?? "Showing the first page only.")}{" "}
					<button
						type="button"
						className="dsh-tabs-btn"
						disabled={loadingMore}
						onClick={() => {
							void loadMore();
						}}
					>
						Load more
					</button>{" "}
					<button
						type="button"
						className="dsh-tabs-btn"
						onClick={() => openInSidebar(hostSessionId, overlay.address)}
					>
						Open in sidebar
					</button>
				</p>
			)}
		</div>
	);
}

function SessionOverlay({
	sessionId,
	useSession,
	useConversation,
	useSessions,
	renderFactorySlot,
	openWorkspace,
}: SessionPaneServices & {
	sessionId: SessionId;
	useSession: PaneHooks["useSession"];
	useConversation: PaneHooks["useConversation"];
	useSessions: PaneHooks["useSessions"];
	renderFactorySlot: PropsRenderFactories["renderFactorySlot"];
}) {
	const { phase, hero } = usePanePhase(sessionId, {
		useSession,
		useConversation,
		useSessions,
	});
	return renderFactorySlot("conversation.content", {
		variant: "embedded",
		phase,
		hero,
		onWorkspaceSelected: openWorkspace,
	});
}

/** Occupant of `sessionTabs.overlay`: renders whichever overlay covers the host pane. */
export function TabOverlayContent({
	hostSessionId,
	sessionId,
	useSession,
	useConversation,
	useSessions,
	renderFactorySlot,
	readFile,
	readBytes,
	statFile,
	openInSidebar,
	openWorkspace,
	inputActions,
}: PropsRuntime<"sessionTabs.overlay"> &
	PropsRenderFactories &
	TabOverlayServices) {
	const state = useSyncExternalStore(
		sessionTabsStore.subscribe,
		sessionTabsStore.getSnapshot,
	);
	const overlay = state.overlays.get(hostSessionId);

	if (overlay === undefined) return null;
	if (overlay.kind === "session") {
		return (
			<SessionOverlay
				sessionId={sessionId}
				useSession={useSession}
				useConversation={useConversation}
				useSessions={useSessions}
				renderFactorySlot={renderFactorySlot}
				openWorkspace={openWorkspace}
			/>
		);
	}
	if (overlay.kind === "slot") {
		return renderFactorySlot(overlay.slotName, overlay.props);
	}
	if (overlay.kind === "file") {
		return (
			<FileOverlay
				key={overlay.address}
				hostSessionId={hostSessionId}
				overlay={overlay}
				readFile={readFile}
				readBytes={readBytes}
				statFile={statFile}
				openInSidebar={openInSidebar}
				inputActions={inputActions}
				useSessions={useSessions}
			/>
		);
	}
	return null;
}

/** Where the open window stack renders: inside the pane or beside the frame. */
export type OverlayPlacement = "stacked" | "side";

/** @internal */
export interface TabOverlayHostContextValue {
	sessionId: SessionId;
	placement: OverlayPlacement;
	SessionProvider: PropsRenderSlots<"sessionTabs.pane">["SessionProvider"];
	renderOverlay: (hostSessionId: SessionId) => ReactNode;
	setRefocusOnClose: (refocus: boolean) => void;
}

/** @internal */
export const TabOverlayHostContext =
	createContext<TabOverlayHostContextValue | null>(null);

/** @internal */
/**
 * View id that matches no `conversation.view` registration: mounts the session
 * body with its draft binder but without a transcript to own the pane scrollport.
 */
const DRAFT_ONLY_VIEW = "session-tabs:draft-only";

/** @internal */
export function TabOverlayConversationView({
	renderSlot,
}: Pick<ConversationViewsProps, "renderSlot">) {
	const host = useContext(TabOverlayHostContext);
	if (host === null) return null;
	if (host.placement === "side") {
		return renderSlot("conversation.session", {});
	}
	return (
		<>
			{/*
			 * The session body owns the only input-draft persistence binding
			 * (bindDraftPersistence), so a window that replaces it stops persisting
			 * every keystroke. Keep the body mounted underneath, hidden, so the
			 * draft keeps reaching storage while the window covers the transcript.
			 * The view id renders no view: a mounted chat attaches to this pane's
			 * shared scrollport and drives its scroll position.
			 */}
			<div hidden>
				{renderSlot("conversation.session", { view: DRAFT_ONLY_VIEW })}
			</div>
			<div className={OVERLAY_VIEW_CLASS}>
				{host.renderOverlay(host.sessionId)}
			</div>
		</>
	);
}

const OVERLAY_CONVERSATION_OPTIONS = {
	slots: {
		views: TabOverlayConversationView,
	},
} as const;

/**
 * Purpose: Session-scoped occupant of one column; the selected column also renders the toolbar.
 * Contract:
 * - Inputs: Standard session props, renderSlot/renderFactorySlot, and SessionProvider.
 * - Outputs: Embedded conversation content or the pane overlay with its title rows.
 */
type OverlayTargetKind = "subagent" | "session" | undefined;

function resolveOverlayChrome(
	overlay: TabOverlay,
	targetKind: OverlayTargetKind,
): {
	kind: "subagent" | "session" | "file" | "slot";
	badgeLabel: string;
	badgeTone: TagTone;
	title: string;
} {
	if (overlay.kind === "session") {
		const isSubagent = targetKind === "subagent";
		return {
			kind: isSubagent ? "subagent" : "session",
			badgeLabel: isSubagent ? "Subagent" : "Session",
			// warning for both: any window holding another session can be prompted by mistake
			badgeTone: "warning",
			title: overlay.title,
		};
	}
	if (overlay.kind === "file") {
		return {
			kind: "file",
			badgeLabel: "File",
			// the classification blue: a content window, same chip as a review's custom badge
			badgeTone: "info",
			title: overlay.title,
		};
	}
	const badgeLabel = overlay.badge !== undefined ? overlay.badge.trim() : "";
	const hasCustomBadge = badgeLabel.length > 0;
	return {
		kind: "slot",
		badgeLabel: hasCustomBadge ? badgeLabel : "Overlay",
		badgeTone: hasCustomBadge ? "info" : "neutral",
		title: overlay.title,
	};
}

const NO_WINDOWS: TabOverlay[] = [];

function isSameItems<T>(a: T[], b: T[]): boolean {
	return a.length === b.length && a.every((item, index) => item === b[index]);
}

interface OverlayWindow {
	entry: TabOverlay;
	chrome: ReturnType<typeof resolveOverlayChrome>;
	cwd: string | undefined;
	canOpenStandalone: boolean;
}

/** Derive the title-row metadata for one host's window stack. */
function useOverlayWindows(
	stack: TabOverlay[],
	useSessions: PropsRuntime<"sessionTabs.pane">["useSessions"],
): OverlayWindow[] {
	// one entry per window, so a chat window's badge can tell a subagent from a session;
	// select a stable kind instead of summary objects, which the session list rebuilds on every publish
	const windowTargets = useSessions(
		(s) =>
			stack.map((entry): OverlayTargetKind => {
				if (entry.kind !== "session") return undefined;
				const summary =
					s.byId[
						typeof entry.target === "string"
							? entry.target
							: entry.target.childSessionId
					];
				if (summary === undefined) return undefined;
				return summary.origin === "subagent" ? "subagent" : "session";
			}),
		isSameItems,
	);
	// the working directory of each file window's session, to shorten its header path
	const windowCwds = useSessions(
		(s) =>
			stack.map((entry) =>
				entry.kind === "file" ? s.byId[entry.ownerSessionId]?.cwd : undefined,
			),
		isSameItems,
	);
	return stack.map((entry, index) => {
		const target = windowTargets[index];
		const chrome = resolveOverlayChrome(entry, target);
		return {
			entry,
			chrome,
			cwd: windowCwds[index],
			canOpenStandalone: entry.kind === "session" && target === "session",
		};
	});
}

/** Title rows of the open window stack, shared by the in-pane and side placements. */
function overlayTitleRows({
	hostSessionId,
	windows,
	renderFactorySlot,
	SessionProvider,
	setRefocusOnClose,
}: {
	hostSessionId: SessionId;
	windows: OverlayWindow[];
	renderFactorySlot: PropsRenderFactories["renderFactorySlot"];
	SessionProvider: TabOverlayHostContextValue["SessionProvider"];
	setRefocusOnClose: (refocus: boolean) => void;
}): ReactNode {
	return (
		<>
			{windows.map(({ entry, chrome, cwd, canOpenStandalone }, index) => {
				const isTop = index === windows.length - 1;
				const closeHint = isTop ? "Close" : "Close with the windows above";
				return (
					<div
						// biome-ignore lint/suspicious/noArrayIndexKey: a stack position is the window's identity
						key={index}
						className="dsh-tabs-overlay-tab"
						data-kind={chrome.kind}
					>
						<Tag tone={chrome.badgeTone} className="dsh-tabs-overlay-badge">
							{chrome.badgeLabel}
						</Tag>
						{entry.kind === "file" && (
							<CopyPathButton path={entry.fullPath ?? entry.path} />
						)}
						{entry.kind === "file" ? (
							<PathLabel
								path={relativizeToCwd(entry.fullPath ?? entry.path, cwd)}
								className="dsh-tabs-overlay-tab-path dsh-pin"
							/>
						) : entry.kind === "session" ? (
							<SessionProvider session={entry.reference}>
								{renderFactorySlot("sessionTabs.title", {
									hostSessionId,
									depth: index + 1,
								})}
							</SessionProvider>
						) : (
							<span className="dsh-tabs-overlay-tab-title" title={chrome.title}>
								{chrome.title}
							</span>
						)}
						{isTop &&
							entry.kind === "file" &&
							previewKindOf(entry.path) === "markdown" && (
								<button
									type="button"
									className="dsh-tabs-overlay-mode"
									onClick={(event) => {
										event.stopPropagation();
										sessionTabsStore.toggleFileSource(hostSessionId);
									}}
								>
									{entry.source === true ? "Rendered" : "Source"}
								</button>
							)}
						{isTop &&
							entry.kind === "file" &&
							previewKindOf(entry.path) !== "image" && (
								<CopyContentsButton contents={entry.contents} />
							)}
						{canOpenStandalone && entry.kind === "session" && (
							<Tooltip label="Open as standalone session" portal>
								<button
									type="button"
									className="dsh-tabs-overlay-icon-btn"
									data-standalone-session
									aria-label="Open as standalone session"
									onClick={(event) => {
										event.stopPropagation();
										sessionTabsStore.openStandalone(
											typeof entry.target === "string"
												? entry.target
												: entry.target.childSessionId,
										);
									}}
								>
									<IconFullscreenOutlineRegular size={14} />
								</button>
							</Tooltip>
						)}
						<Tooltip label={closeHint} portal>
							<button
								type="button"
								className="dsh-tabs-overlay-close"
								aria-label={`Close ${chrome.title}`}
								onClick={(event) => {
									event.stopPropagation();
									// detail 0: activated from the keyboard
									setRefocusOnClose(event.detail === 0);
									sessionTabsStore.closeOverlay(hostSessionId, index);
								}}
							>
								<IconCloseOutlineRegular size={14} />
							</button>
						</Tooltip>
					</div>
				);
			})}
		</>
	);
}

export function SessionPaneContent({
	sessionId,
	useSession,
	useInput,
	useConversation,
	useSessions,
	renderFactorySlot,
	openWorkspace,
}: PropsRuntime<"sessionTabs.pane"> &
	SessionPaneServices &
	PropsRenderFactories) {
	const host = useContext(TabOverlayHostContext);
	const placement: OverlayPlacement =
		host === null ? "stacked" : host.placement;
	const state = useSyncExternalStore(
		sessionTabsStore.subscribe,
		sessionTabsStore.getSnapshot,
	);
	const overlay = state.overlays.get(sessionId);
	const rawStack = state.overlayStacks.get(sessionId);
	const stack = rawStack !== undefined ? rawStack : NO_WINDOWS;
	const windows = useOverlayWindows(stack, useSessions);

	const inputPhase = useInput((s) => s.phase);
	const prevPhaseRef = useRef(inputPhase);
	const pendingCount = useSession((s) => s.pendingSubmissions.length);
	const prevPendingRef = useRef(pendingCount);

	useEffect(() => {
		const isSubmitting =
			(prevPhaseRef.current === "plain" ||
				prevPhaseRef.current === "claimed") &&
			(inputPhase === "sending" ||
				inputPhase === "submitting" ||
				inputPhase === "adjudicating");
		const pendingIncreased = pendingCount > prevPendingRef.current;
		const isReviewOverlay =
			placement === "stacked" &&
			overlay !== undefined &&
			(overlay.kind === "slot" || overlay.kind === "file");

		if ((isSubmitting || pendingIncreased) && isReviewOverlay) {
			sessionTabsStore.closeOverlay(sessionId, 0);
		}
		prevPhaseRef.current = inputPhase;
		prevPendingRef.current = pendingCount;
	}, [inputPhase, pendingCount, overlay, placement, sessionId]);

	const { phase, hero } = usePanePhase(sessionId, {
		useSession,
		useConversation,
		useSessions,
	});

	const overlayChrome = windows.at(-1)?.chrome;
	const stackedOverlay = placement === "stacked" && overlay !== undefined;
	const isSubagentPane = useSessions(
		(s) => s.byId[sessionId]?.origin === "subagent",
	);
	const isWarnPane =
		isSubagentPane ||
		(stackedOverlay &&
			overlayChrome !== undefined &&
			overlayChrome.badgeTone === "warning");

	if (host === null) return null;
	const keepOverlayConversation =
		overlay !== undefined &&
		(overlay.kind === "file" || overlay.kind === "slot");
	const conversationProps = {
		variant: "embedded" as const,
		phase,
		hero,
		onWorkspaceSelected: openWorkspace,
	};
	return (
		<div
			className={`dsh-tabs-pane-wrapper ${isWarnPane ? "is-warn" : ""} ${stackedOverlay ? "has-overlay" : ""}`}
			data-overlay-kind={
				stackedOverlay && overlayChrome !== undefined
					? overlayChrome.kind
					: undefined
			}
		>
			{stackedOverlay &&
				overlayTitleRows({
					hostSessionId: sessionId,
					windows,
					renderFactorySlot,
					SessionProvider: host.SessionProvider,
					setRefocusOnClose: host.setRefocusOnClose,
				})}
			<div className="dsh-tabs-pane-body" data-phase={phase}>
				{overlay !== undefined &&
				overlay.kind === "session" &&
				placement === "stacked"
					? host.renderOverlay(sessionId)
					: keepOverlayConversation
						? renderFactorySlot(
								"conversation.content",
								conversationProps,
								OVERLAY_CONVERSATION_OPTIONS,
							)
						: renderFactorySlot("conversation.content", conversationProps)}
			</div>
		</div>
	);
}

/**
 * Purpose: The workspace's only chrome: the session title and the action group.
 * Contract:
 * - Inputs: the shown session, global session hooks and the slot renderers.
 * - Outputs: A draggable toolbar row; actions act on the shown session.
 */
export function SessionToolbar({
	sessionId,
	renderSlot,
	renderFactorySlot,
}: Pick<PropsRenderSlots<"sessionTabs.toolbar.actions">, "renderSlot"> &
	PropsRenderFactories & { sessionId: SessionId }) {
	return (
		<div
			className="dsh-tabs-toolbar-row"
			role="toolbar"
			aria-label="Session actions"
			data-window-drag
		>
			{renderFactorySlot(
				"sessionTabs.title",
				{ hostSessionId: sessionId, depth: 0 },
				{ slots: { status: ToolbarStatus } },
			)}
			<div className="dsh-tabs-toolbar-actions">
				{renderSlot("sessionTabs.toolbar.actions", {})}
			</div>
		</div>
	);
}

/**
 * Purpose: Root-scoped main panel: the toolbar row above the one shown session.
 * Contract:
 * - Inputs: SessionProvider and the slot renderers.
 * - Outputs: Nothing while no session is shown or the native view is open.
 */
export function SessionTabsView({
	SessionProvider,
	renderSlot,
	renderFactorySlot,
	useSessions,
}: PropsRuntime<"main", "session-tabs"> &
	PropsRenderFactories &
	PropsRenderSlots<
		| "sessionTabs.pane"
		| "sessionTabs.overlay"
		| "sessionTabs.toolbar.actions"
		| "sessionTabs.panel.section"
		| "sessionTabs.panel.section.actions"
	>) {
	const { selectedId, native, overlays, overlayStacks } = useSyncExternalStore(
		sessionTabsStore.subscribe,
		sessionTabsStore.getSnapshot,
	);
	// The workspace's direction and the card read one measured presentation.
	const { docked } = useSyncExternalStore(
		sessionPanelStore.subscribe,
		sessionPanelStore.getSnapshot,
	);
	const rootRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const workspaceRef = useRef<HTMLDivElement>(null);
	/** Set by a keyboard close, which removes the element that had focus. */
	const refocusRef = useRef(false);
	const [sideWindowFits, setSideWindowFits] = useState<boolean | undefined>(
		undefined,
	);
	const measuredSideWindowFitsRef = useRef<boolean | undefined>(undefined);
	const ref =
		selectedId === undefined
			? undefined
			: sessionTabsStore.getReference(selectedId);
	const active = ref !== undefined && !native;
	const overlayOpen = selectedId !== undefined && overlays.has(selectedId);
	const selectedStack =
		selectedId === undefined
			? NO_WINDOWS
			: (overlayStacks.get(selectedId) ?? NO_WINDOWS);
	const windows = useOverlayWindows(selectedStack, useSessions);

	useLayoutEffect(() => {
		const update = (next: boolean | undefined): void => {
			if (measuredSideWindowFitsRef.current === next) return;
			measuredSideWindowFitsRef.current = next;
			setSideWindowFits(next);
		};
		if (!active) {
			update(undefined);
			return;
		}
		const root = rootRef.current;
		const frame = frameRef.current;
		if (root === null || frame === null) return;
		const measure = (): void => {
			// offsetWidth includes the frame's right hairline, so the result is the
			// free space actually right of the border. Only threshold changes can
			// affect placement, so pixel resizes do not re-render the workspace.
			update(root.clientWidth - frame.offsetWidth >= SIDE_WINDOW_MIN_AVAILABLE);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		observer.observe(frame);
		return () => {
			observer.disconnect();
		};
	}, [active]);

	useEffect(() => {
		if (!active || selectedId === undefined || !overlayOpen) return;
		const composition = observeComposition(document);
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (composition.guards(event) || event.repeat) return;
			if (sessionTabsStore.getSnapshot().selectedId !== selectedId) return;
			// the dialog in front owns this Escape
			if (isBehindModal(rootRef.current)) return;
			// keeps the host from counting this press towards its "Esc Esc" stop
			event.preventDefault();
			refocusRef.current = true;
			sessionTabsStore.closeOverlay(selectedId);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			composition.dispose();
		};
	}, [active, overlayOpen, selectedId]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: runs after a window leaves the stack
	useEffect(() => {
		const root = rootRef.current;
		if (!refocusRef.current || root === null) return;
		refocusRef.current = false;
		// leave focus alone unless the close took its element away
		const focused = document.activeElement;
		if (focused !== document.body && focused?.isConnected) return;
		const next =
			[...root.querySelectorAll<HTMLElement>(".dsh-tabs-overlay-close")].at(
				-1,
			) ?? root.querySelector<HTMLElement>(COMPOSER_INPUT_SELECTOR);
		next?.focus();
	}, [selectedStack]);

	if (!active || selectedId === undefined || ref === undefined) return null;
	const sideOpen = overlayOpen && sideWindowFits === true;
	const placement: OverlayPlacement = sideOpen ? "side" : "stacked";
	const sideChrome = windows.at(-1)?.chrome;
	const sideIsWarn =
		sideChrome !== undefined && sideChrome.badgeTone === "warning";
	const renderOverlay = (hostSessionId: SessionId): ReactNode => {
		const current = overlays.get(hostSessionId);
		if (current === undefined) return null;
		const content = renderSlot("sessionTabs.overlay", { hostSessionId });
		return current.kind === "session" ? (
			<SessionProvider session={current.reference}>{content}</SessionProvider>
		) : (
			content
		);
	};
	const setRefocusOnClose = (refocus: boolean): void => {
		refocusRef.current = refocus;
	};
	const overlayHostValue: TabOverlayHostContextValue = {
		sessionId: selectedId,
		placement,
		SessionProvider,
		renderOverlay,
		setRefocusOnClose,
	};
	return (
		<TabOverlayHostContext.Provider value={overlayHostValue}>
			<div
				className="dsh-tabs-root"
				ref={rootRef}
				data-overlay-placement={placement}
			>
				<SessionProvider session={ref}>
					<div className="dsh-tabs-frame" ref={frameRef}>
						<SessionToolbar
							sessionId={selectedId}
							renderSlot={renderSlot}
							renderFactorySlot={renderFactorySlot}
						/>
						<div
							className="dsh-tabs-workspace"
							data-presentation={docked ? "docked" : "overlay"}
							ref={workspaceRef}
						>
							<div className="dsh-tabs-pane" data-session-pane={selectedId}>
								{renderSlot("sessionTabs.pane", {})}
							</div>
							{(!overlayOpen || sideOpen) && (
								<SessionSidePanel
									container={workspaceRef}
									renderSlot={renderSlot}
								/>
							)}
						</div>
					</div>
					{sideOpen && (
						<div
							className={`${SIDE_WINDOW_CLASS} ${sideIsWarn ? "is-warn" : ""}`}
							data-overlay-kind={
								sideChrome !== undefined ? sideChrome.kind : undefined
							}
						>
							{overlayTitleRows({
								hostSessionId: selectedId,
								windows,
								renderFactorySlot,
								SessionProvider,
								setRefocusOnClose,
							})}
							<div className="dsh-tabs-side-window-body">
								{renderOverlay(selectedId)}
							</div>
						</div>
					)}
				</SessionProvider>
			</div>
		</TabOverlayHostContext.Provider>
	);
}

/** Header utility that returns from the native view to the workspace. */
export function BackToSessionsHeaderAction() {
	const { native } = useSyncExternalStore(
		sessionTabsStore.subscribe,
		sessionTabsStore.getSnapshot,
	);
	if (!native) return null;
	return (
		<Button
			variant="primary"
			size="sm"
			className="dsh-tabs-restore-btn dsh-pin"
			icon={<IconChevronLeftOutlineRegular size={16} />}
			title="Back to sessions"
			aria-label="Back to sessions"
			onClick={() => sessionTabsStore.closeNative()}
		>
			Back to sessions
		</Button>
	);
}
