/**
 * Purpose: Story fixtures for the session header and its window chrome.
 * Contract:
 * - Inputs: story options and the windows a story opens.
 * - Outputs: production components driven by static snapshots and stubbed slot renderers.
 * - Throws / Errors: Component errors stay visible in Ladle.
 */

import type {
	JobsSnapshot,
	JobView,
} from "@deepseek-ai/dsh-api-job-controller/client";
import type {
	ISessions,
	SessionListState,
	SessionReference,
	SessionSummary,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {
	WorkspaceId,
	WorkspaceSnapshot,
	WorkspaceView,
} from "@deepseek-ai/dsh-api-workspace-controller/client";
import {
	Button,
	IconCloseOutlineRegular,
	IconDeliverDocRegular,
	IconLinkOutlineRegular,
	IconShareOutlineRegular,
	Tooltip,
} from "@deepseek-ai/dsh-client-ui-primitives";
import type { SessionStatusSnapshot } from "@deepseek-ai/dsh-client-ui-session-status/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { OverlayTarget } from "../contract.ts";
import { SessionJobsPill } from "../JobsPill.tsx";
import { SessionNativeViewAction } from "../NativeViewAction.tsx";
import {
	SessionPaneContent,
	SessionTabsView,
	SessionToolbar,
} from "../SessionTabs.tsx";
import { SessionTitle } from "../SessionTitle.tsx";
import { SessionSubagentPill } from "../SubagentPill.tsx";
import { sessionTabsStore } from "../session-tabs-store.ts";

const HOST_SESSION =
	"session-4f3c9a1e-8b2d-4c5e-9a71-0d6b2c8e5f13" as SessionId;
export const RELATED_SESSION =
	"session-7c2e5b90-1a4d-4f86-b3c9-5e0a8d7f2b41" as SessionId;
export const SUBAGENT_SESSION =
	"session-9d8f4c21-6e3b-4a07-8f52-1c9b0e7a3d64" as SessionId;
const STORY_CWD = "/work/client-plugins";

const WORKSPACE_ID = "ws-client-plugins" as WorkspaceId;
const LONG_TITLE =
	"Audit the toolbar copy controls across every window variant before the release";

/** One window a story opens over the shown session. */
export interface StoryOverlay {
	readonly target: OverlayTarget;
	/** Text the file window publishes to its copy-contents control. */
	readonly contents?: string;
}

/** Which toolbar entries a story renders, in their registered order. */
export type StoryAction = "jobs" | "subagents" | "plugins" | "native";

export const ALL_ACTIONS: readonly StoryAction[] = [
	"jobs",
	"subagents",
	"plugins",
	"native",
];

export interface StoryOptions {
	/** `null` renders a title without the workspace crumb. */
	readonly workspaceTitle?: string | null;
	readonly actions?: readonly StoryAction[];
	readonly jobs?: "one" | "many" | false;
	readonly subagents?: "running" | "finished" | false;
	/** The title's status slot: a lane dot, an alert dot, or the not-live close control. */
	readonly status?: "dot" | "alert" | "close";
	readonly longTitle?: boolean;
	/** The handoff parent button in `sessionTabs.title.prefix`. */
	readonly parentLink?: boolean;
	/** The session links icon in `sessionTabs.title.prefix`, after the handoff parent button. */
	readonly sessionLinks?: boolean;
	readonly handoffDisabled?: boolean;
	/** Reveal the hover-only affordances (short id, copy glyphs) without a pointer. */
	readonly reveal?: boolean;
	/** Draw the alignment crosshair over every row (story-only). */
	readonly guide?: boolean;
}

interface StoryData {
	readonly sessions: SessionListState;
	readonly workspaces: WorkspaceSnapshot;
	readonly status: SessionStatusSnapshot;
	readonly jobs: JobsSnapshot;
}

type ViewProps = Parameters<typeof SessionTabsView>[0];
type PaneProps = Parameters<typeof SessionPaneContent>[0];
type ToolbarProps = Parameters<typeof SessionToolbar>[0];
type TitleProps = Parameters<typeof SessionTitle>[0];
type JobsProps = Parameters<typeof SessionJobsPill>[0];
type SubagentProps = Parameters<typeof SessionSubagentPill>[0];
type RenderSlotStub = (
	name: string,
	props?: Record<string, unknown>,
) => ReactNode;
type LocalComponent = ComponentType<{ renderSlot: RenderSlotStub }>;

const noop = (): void => {};

/** The renderer binds these hooks in production; stories project static snapshots through them. */
const selectorOf =
	<T,>(value: T) =>
	<Selected,>(
		selector: (value: T) => Selected,
		_equal?: (left: Selected, right: Selected) => boolean,
	): Selected =>
		selector(value);

function summary(
	id: SessionId,
	displayTitle: string,
	extra: Partial<SessionSummary> = {},
): SessionSummary {
	return {
		id,
		displayTitle,
		running: false,
		blank: false,
		updatedAt: Date.now() - 300_000,
		retainedBy: {},
		...extra,
	};
}

function workspace(
	title: string,
	sessionIds: readonly SessionId[],
): WorkspaceView {
	return {
		workspaceId: WORKSPACE_ID,
		defaultEnvironmentId: "env-local" as WorkspaceView["defaultEnvironmentId"],
		title,
		path: STORY_CWD,
		sessionIds: [...sessionIds],
		createdAt: "2026-12-01T09:00:00.000Z",
		updatedAt: "2026-12-10T09:00:00.000Z",
	};
}

function job(
	id: string,
	label: string,
	status: JobView["status"],
	startedAgoMs: number,
	progress?: string,
): JobView {
	const now = Date.now();
	const live = status === "running" || status === "stopping";
	return {
		id: id as JobView["id"],
		kind: "shell",
		label,
		status,
		progress: live ? progress : undefined,
		startedAt: now - startedAgoMs,
		finishedAt: live ? undefined : now - 1_000,
		output: { total: 4_812, earliest: 0 },
	};
}

// Module-level sources: `useSyncExternalStore` needs one stable snapshot per source.
const JOBS_ONE: JobsSnapshot = {
	rows: {
		[HOST_SESSION]: [job("job-1", "pnpm test", "running", 132_000, "412/620")],
	},
	observed: {},
};
const JOBS_MANY: JobsSnapshot = {
	rows: {
		[HOST_SESSION]: [
			job("job-1", "pnpm test", "running", 96_000, "412/620"),
			job("job-2", "pnpm run verify", "completed", 640_000),
			job("job-3", "node scripts/sync.ts", "failed", 320_000),
		],
	},
	observed: {},
};
const JOBS_NONE: JobsSnapshot = { rows: {}, observed: {} };
const JOB_SOURCES = new Map<JobsSnapshot, JobsProps["jobs"]>([
	[JOBS_ONE, { getSnapshot: () => JOBS_ONE, subscribe: () => () => {} }],
	[JOBS_MANY, { getSnapshot: () => JOBS_MANY, subscribe: () => () => {} }],
	[JOBS_NONE, { getSnapshot: () => JOBS_NONE, subscribe: () => () => {} }],
]);

/** The jobs pill reference-counts its watch; the fixture roster never changes. */
const WATCH_JOBS = (): (() => void) => () => {};

/** Every story snapshot has one stable source; a fresh snapshot gets a cached source of its own. */
function jobSource(snapshot: JobsSnapshot): JobsProps["jobs"] {
	const cached = JOB_SOURCES.get(snapshot);
	if (cached !== undefined) return cached;
	const source = {
		getSnapshot: () => snapshot,
		subscribe: () => () => {},
	};
	JOB_SOURCES.set(snapshot, source);
	return source;
}

function createStoryData(options: StoryOptions): StoryData {
	const title =
		options.longTitle === true ? LONG_TITLE : "Fix the toolbar copy controls";
	const sessions: readonly SessionSummary[] = [
		summary(HOST_SESSION, title, { cwd: STORY_CWD }),
		summary(RELATED_SESSION, "Review the header inventory", {
			cwd: STORY_CWD,
			running: true,
		}),
		summary(SUBAGENT_SESSION, "Inspect the toolbar pills", {
			cwd: STORY_CWD,
			parentId: HOST_SESSION,
			origin: "subagent",
			running: options.subagents === "running",
		}),
	];
	const byId = Object.fromEntries(
		sessions.map((entry) => [entry.id, entry]),
	) as Record<SessionId, SessionSummary>;
	const workspaceTitle =
		options.workspaceTitle === undefined
			? "Client plugins"
			: options.workspaceTitle;
	const statusBySession = new Map([
		[
			SUBAGENT_SESSION,
			{
				running: options.subagents === "running",
				pendingInteraction: undefined,
				completionUnread: false,
				completionFailed: false,
			},
		],
	]);
	return {
		sessions: {
			ids: sessions.map((entry) => entry.id),
			byId,
			phase: "ready",
			projectionsBySession: {},
		},
		workspaces: {
			items:
				workspaceTitle === null
					? []
					: [
							workspace(
								workspaceTitle,
								sessions.map((entry) => entry.id),
							),
						],
			archivedSessionIds: [],
			pinnedSessionIds: [],
			state: "idle",
			phase: "ready",
			error: null,
		},
		status: statusBySession,
		jobs:
			options.jobs === false
				? JOBS_NONE
				: options.jobs === "one"
					? JOBS_ONE
					: JOBS_MANY,
	};
}

/** Sessions controller stub: the store retains the ids and never reads them back. */
function fakeSessions(data: StoryData): ISessions {
	return {
		// type-safe: the store only calls retain and list.getSnapshot on this stub.
		retain: () => ({ release: noop }) as unknown as SessionReference,
		list: {
			getSnapshot: () => data.sessions,
		},
	} as unknown as ISessions;
}

/**
 * The plugin's apply installs the sessions controller in production. Toolbar-only stories
 * still mount menu entries that open windows, so the provider is configured at import.
 */
const DEFAULT_DATA = createStoryData({});
sessionTabsStore.setCallbacks(
	noop,
	noop,
	() => fakeSessions(DEFAULT_DATA),
	() => "session-tabs",
);

function seedStore(data: StoryData, overlays: readonly StoryOverlay[]): void {
	sessionTabsStore.dispose();
	sessionTabsStore.setCallbacks(
		noop,
		noop,
		() => fakeSessions(data),
		() => "session-tabs",
	);
	sessionTabsStore.select(HOST_SESSION);
	for (const overlay of overlays) {
		sessionTabsStore.open(HOST_SESSION, overlay.target);
		if (overlay.contents !== undefined && overlay.target.kind === "file") {
			sessionTabsStore.updateFileOverlayContents(
				HOST_SESSION,
				overlay.target.address,
				overlay.contents,
			);
		}
	}
}

function StatusDot({ alert = false }: { alert?: boolean }) {
	return (
		<span
			className={`story-status-dot${alert ? " is-alert" : ""}`}
			aria-hidden="true"
		/>
	);
}

/** Toolbar status slot stand-in: Kanban owns the real dot and its alert state. */
function StatusSlot({ state }: { state: "dot" | "alert" | "close" }) {
	if (state !== "close") return <StatusDot alert={state === "alert"} />;
	return (
		<Button
			variant="ghost"
			size="sm"
			className="dsh-tabs-icon-btn dsh-pin"
			aria-label="Close session"
			icon={<IconCloseOutlineRegular size={14} />}
		/>
	);
}

/** Kanban and lukas-tweaks own these toolbar entries; the story mirrors their triggers. */
function PluginAction({
	label,
	icon,
	pressed,
	disabled,
}: {
	label: string;
	icon: ReactNode;
	pressed?: boolean;
	disabled?: boolean;
}) {
	return (
		<Tooltip label={label} portal>
			<Button
				variant="ghost"
				size="sm"
				className={`dsh-tabs-icon-btn dsh-pin${pressed === true ? " is-pressed" : ""}`}
				aria-label={label}
				aria-pressed={pressed}
				disabled={disabled}
				icon={icon}
			/>
		</Tooltip>
	);
}

function StoryBody({ label }: { label: string }) {
	return (
		<div className="story-body">
			<span className="story-caption">{label}</span>
		</div>
	);
}

function ToolbarActions({
	data,
	options,
	renderSlot,
}: {
	data: StoryData;
	options: StoryOptions;
	renderSlot: RenderSlotStub;
}) {
	const actions = options.actions ?? ALL_ACTIONS;
	return (
		<>
			{actions.includes("jobs") && (
				// type-safe: the slot renderer supplies the rest of the derived share in production.
				<SessionJobsPill
					{...({
						sessionId: HOST_SESSION,
						jobs: jobSource(data.jobs),
						watchRows: WATCH_JOBS,
					} as unknown as JobsProps)}
				/>
			)}
			{actions.includes("subagents") && options.subagents !== false && (
				// type-safe: the slot renderer supplies the rest of the derived share in production.
				<SessionSubagentPill
					{...({
						sessionId: HOST_SESSION,
						useSessions: selectorOf(data.sessions),
						useSessionStatus: selectorOf(data.status),
						renderSlot,
					} as unknown as SubagentProps)}
				/>
			)}
			{actions.includes("plugins") && (
				<>
					<PluginAction
						label="Scratch files"
						icon={<IconDeliverDocRegular size={14} />}
					/>
					<PluginAction
						label="Hand off to a model"
						disabled={options.handoffDisabled === true}
						icon={<IconShareOutlineRegular size={14} />}
					/>
				</>
			)}
			{actions.includes("native") && <SessionNativeViewAction />}
		</>
	);
}

/**
 * Story slot runtime: dispatches every slot the pane and toolbar render to the
 * production component or a placeholder, so the chrome is the real one.
 */
function createRenderers(data: StoryData, options: StoryOptions) {
	function renderSlot(
		name: string,
		props: Record<string, unknown> = {},
	): ReactNode {
		switch (name) {
			case "sessionTabs.pane":
				return (
					// type-safe: the slot renderer supplies the rest of the derived share in production.
					<SessionPaneContent
						{...({
							sessionId: HOST_SESSION,
							useSession: selectorOf({
								blank: false,
								awaitingFirstTurn: false,
								running: false,
								promptAttempted: true,
								openState: "open",
								pendingSubmissions: [],
							}),
							useInput: selectorOf({ phase: "plain" }),
							useConversation: selectorOf({
								activeTargets: new Set([SUBAGENT_SESSION]),
							}),
							useSessions: selectorOf(data.sessions),
							renderSlot,
							renderFactorySlot,
							SessionProvider: ({ children }: { children: ReactNode }) => (
								<>{children}</>
							),
							openWorkspace: noop,
						} as unknown as PaneProps)}
					/>
				);
			case "sessionTabs.toolbar.actions":
				return (
					<ToolbarActions
						data={data}
						options={options}
						renderSlot={renderSlot}
					/>
				);
			case "sessionTabs.tab.status":
				return <StatusSlot state={options.status ?? "dot"} />;
			case "sessionTabs.title.status":
				return <StatusDot alert={options.status === "alert"} />;
			case "sessionTabs.subagent.status":
				return <StatusDot alert={props.state === "active"} />;
			case "sessionTabs.title.prefix":
				return (
					<>
						{options.parentLink === true ? (
							<PluginAction
								label="Open parent session in a window"
								icon={<span aria-hidden="true">↑</span>}
							/>
						) : null}
						{options.sessionLinks === true ? (
							<PluginAction
								label="Session links"
								icon={<IconLinkOutlineRegular size={14} />}
							/>
						) : null}
					</>
				);
			case "sessionTabs.title.suffix":
				return null;
			case "sessionTabs.overlay":
				return <StoryBody label="Window body: the plugin view renders here" />;
			default:
				return (
					<StoryBody label="Conversation body: the transcript renders here" />
				);
		}
	}

	function renderFactorySlot(
		name: string,
		props: { hostSessionId: SessionId; depth: number },
		localSlots?: { slots?: Record<string, LocalComponent> },
	): ReactNode {
		if (name !== "sessionTabs.title") {
			return (
				<StoryBody label="Conversation body: the transcript renders here" />
			);
		}
		const statusOverride = localSlots?.slots?.status;
		return (
			// type-safe: the slot renderer supplies the rest of the derived share in production.
			<SessionTitle
				{...({
					sessionId: props.hostSessionId,
					hostSessionId: props.hostSessionId,
					depth: props.depth,
					useSessions: selectorOf(data.sessions),
					useWorkspaces: selectorOf(data.workspaces),
					useFactorySlot: (_slot: string, fallback: LocalComponent) => {
						const Chosen = statusOverride ?? fallback;
						return () => <Chosen renderSlot={renderSlot} />;
					},
					renderSlot,
				} as unknown as TitleProps)}
			/>
		);
	}

	return { renderSlot, renderFactorySlot };
}

const STORY_CSS = `
.story-stage { display: flex; flex-direction: column; gap: 12px; }
.story-frame {
  display: flex;
  flex-direction: column;
  width: 100%;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}
.story-caption { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.story-controls { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; }
.story-controls label { display: inline-flex; gap: 6px; align-items: center; }
/* The production row hides the id below 480px; the reveal must not outrank that rule. */
@container tabs-toolbar (min-width: 481px) {
  .story-hover .dsh-tabs-session-id { display: inline-flex; }
}
.story-hover .dsh-tabs-copy-icon { opacity: 1; }
/* Alignment guide: the crosshair is drawn over each row so it crosses the elements, which a
 * container background would hide behind their opaque paint. */
.story-align .dsh-tabs-toolbar-row { position: relative; }
.story-align .dsh-tabs-toolbar-row::after,
.story-align .dsh-tabs-overlay-tab::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 30;
  pointer-events: none;
  background-image:
    linear-gradient(to bottom, transparent calc(50% - 0.5px), red calc(50% - 0.5px), red calc(50% + 0.5px), transparent calc(50% + 0.5px)),
    linear-gradient(to right, transparent calc(50% - 0.5px), red calc(50% - 0.5px), red calc(50% + 0.5px), transparent calc(50% + 0.5px));
}
.story-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-success-primary);
}
.story-status-dot.is-alert { background: var(--dsw-alias-state-warn-primary); }
.story-body {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 16px;
  background:
    repeating-linear-gradient(
      135deg,
      transparent 0 8px,
      color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent) 8px 9px
    );
}
.story-legend { width: 100%; border-collapse: collapse; font-size: 12px; }
.story-legend th,
.story-legend td {
  padding: 4px 8px;
  text-align: left;
  vertical-align: top;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.story-legend th { color: var(--dsw-alias-label-secondary); font-weight: 600; }
.story-legend code { font-family: var(--dsw-font-mono); font-size: 11px; }
`;

/** Story-scoped layout and the hover override; the plugin stylesheet comes from the provider. */
export function StoryStyles() {
	return <style>{STORY_CSS}</style>;
}

function frameClass(options: StoryOptions): string {
	return `story-frame${options.reveal === true ? " story-hover" : ""}${options.guide === true ? " story-align" : ""}`;
}

function StoryFrame({
	width,
	height,
	options,
	children,
}: {
	width: number;
	height: number;
	options: StoryOptions;
	children: ReactNode;
}) {
	return (
		<div style={{ width: "100%", maxWidth: width }}>
			<div className={frameClass(options)} style={{ height, width: "100%" }}>
				{children}
			</div>
		</div>
	);
}

/** The toolbar row alone, for galleries of title states and single actions. */
export function StoryToolbar({
	options = {},
	width = 880,
}: {
	options?: StoryOptions;
	width?: number;
}) {
	const data = createStoryData(options);
	const { renderSlot, renderFactorySlot } = createRenderers(data, options);
	return (
		<StoryFrame width={width} height={36} options={options}>
			{/* type-safe: the slot renderer supplies the rest of the derived share in production. */}
			<SessionToolbar
				{...({
					sessionId: HOST_SESSION,
					renderSlot,
					renderFactorySlot,
				} as unknown as ToolbarProps)}
			/>
		</StoryFrame>
	);
}

/** The real workspace root: toolbar, pane and every open window. */
export function StoryWorkspace({
	options = {},
	overlays = [],
	width = 880,
	height = 220,
}: {
	options?: StoryOptions;
	overlays?: readonly StoryOverlay[];
	width?: number;
	height?: number;
}) {
	const data = createStoryData(options);
	// edge case: SessionTabsView reads getReference during render, so the store is seeded in a
	// layout effect — after the view subscribes, before paint — not in a state initializer.
	const seed = useRef({ data, overlays });
	useLayoutEffect(() => {
		seedStore(seed.current.data, seed.current.overlays);
		return () => sessionTabsStore.dispose();
	}, []);
	// The native view has no host in a story; a click returns instead of blanking the harness.
	useEffect(
		() =>
			sessionTabsStore.subscribe(() => {
				if (sessionTabsStore.getSnapshot().native)
					sessionTabsStore.closeNative();
			}),
		[],
	);
	const { renderSlot, renderFactorySlot } = createRenderers(data, options);
	return (
		<StoryFrame width={width} height={height} options={options}>
			{/* type-safe: the slot renderer supplies the rest of the derived share in production. */}
			<SessionTabsView
				{...({
					renderSlot,
					renderFactorySlot,
					useSessions: selectorOf(data.sessions),
					SessionProvider: ({ children }: { children: ReactNode }) => (
						<>{children}</>
					),
				} as unknown as ViewProps)}
			/>
		</StoryFrame>
	);
}

/** One window variant per story; `contents` enables the markdown copy-contents control. */
export function fileOverlay(contents: string): StoryOverlay {
	return {
		target: {
			kind: "file",
			address: `dsh-resource://file/${HOST_SESSION}/docs/PLAN.md`,
			ownerSessionId: HOST_SESSION,
			path: "docs/PLAN.md",
			fullPath: `${STORY_CWD}/docs/PLAN.md`,
		},
		contents,
	};
}

export function sessionOverlay(target: SessionId): StoryOverlay {
	return { target: { kind: "session", target } };
}

export function slotOverlay(
	slotName: string,
	title: string,
	badge?: string,
): StoryOverlay {
	return {
		target: {
			kind: "slot",
			slotName,
			title,
			badge,
			props: {},
			// The story shows a plugin window whose factory this package does not depend on.
		} as unknown as OverlayTarget,
	};
}
