import type { Story } from "@ladle/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { sessionPanelStore } from "../panel-store.ts";
import {
	SessionPanelToggle,
	SessionSidePanel,
	type SessionSidePanelProps,
} from "../SidePanel.tsx";
import { DOCK_MIN_WIDTH } from "../styles.ts";
import { StoryStyles } from "./fixtures.tsx";

export default { title: "Session panel" };

/** One section body standing in for the sidecar card a plugin registers. */
function FakeSection() {
	return (
		<div>
			<div data-session-panel-row="">
				<span data-row-part="body">
					<span data-row-part="icon" aria-hidden="true">
						◎
					</span>
					<span data-row-part="content">Build the sidecar plugin</span>
				</span>
			</div>
			<div data-session-panel-row="">
				<button type="button" data-row-part="body" aria-expanded={false}>
					<span data-row-part="icon" aria-hidden="true">
						›
					</span>
					<span data-row-part="content">1 earlier goal</span>
				</button>
			</div>
			<div data-session-panel-row="">
				<span data-row-part="body">
					<span data-row-part="icon" aria-hidden="true">
						!
					</span>
					<span data-row-part="content">Decide: publish publicly?</span>
				</span>
			</div>
			<div data-session-panel-row="">
				<span data-row-part="body">
					<span data-row-part="icon" aria-hidden="true">
						·
					</span>
					<span data-row-part="content">Add the panel to session tabs</span>
				</span>
			</div>
			<div data-session-panel-row="">
				<span data-row-part="body">
					<span data-row-part="icon" aria-hidden="true">
						·
					</span>
					<span data-row-part="content">Hidden row leaves a gap</span>
				</span>
			</div>
		</div>
	);
}

/**
 * The slot wrapper the renderer emits around a section, so the panel's
 * empty-section rules see the same markup as in production; a section that
 * renders nothing leaves an empty item.
 */
function slotBody(children: ReactNode) {
	return (
		<div data-slot="sessionTabs.panel.section">
			<div data-slot-item="">{children}</div>
		</div>
	);
}

function fakeRenderSlot(empty: boolean): SessionSidePanelProps["renderSlot"] {
	// type-safe: the slot renderer supplies the rest of the derived share in production.
	return (() =>
		slotBody(
			empty ? null : <FakeSection />,
		)) as unknown as SessionSidePanelProps["renderSlot"];
}

/** One whole pane at a fixed width: a fake toolbar with the toggle and the pane beside the card. */
function PanelStage({
	width,
	caption,
	empty = false,
}: {
	width: number;
	caption: string;
	empty?: boolean;
}) {
	const workspace = useRef<HTMLDivElement>(null);
	return (
		<div>
			<div className="story-caption">{caption}</div>
			<div className="story-panel-frame" style={{ width }}>
				<div className="story-panel-toolbar">
					<span className="story-panel-title">
						Fix the toolbar copy controls
					</span>
					<SessionPanelToggle />
				</div>
				{/* The production root is the panel's inline-size container. */}
				<div className="dsh-tabs-root story-panel-root">
					<div
						className="dsh-tabs-workspace story-panel-workspace"
						data-presentation={width >= DOCK_MIN_WIDTH ? "docked" : "overlay"}
						ref={workspace}
					>
						<div className="dsh-tabs-pane story-panel-pane">
							<p className="story-caption">Transcript and composer</p>
						</div>
						<SessionSidePanel
							container={workspace as RefObject<HTMLDivElement | null>}
							renderSlot={fakeRenderSlot(empty)}
						/>
					</div>
				</div>
			</div>
		</div>
	);
}

const STORY_CSS = `
.story-panel-frame {
  display: flex;
  flex-direction: column;
  height: 320px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}
.story-panel-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  padding-inline: 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
}
.story-panel-root { flex: 1 1 0; height: auto; min-height: 0; }
.story-panel-title { font-size: 13px; color: var(--dsw-alias-label-primary); }
.story-panel-pane {
  flex: 1 1 auto;
  min-width: 0;
  padding: 16px;
  background:
    repeating-linear-gradient(
      135deg,
      transparent 0 8px,
      color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent) 8px 9px
    );
}
.story-panel-stage { overflow-x: auto; }
`;

/** One stage per story: the panel store is shared, so two widths on one page would fight over it. */
function Stage(props: Parameters<typeof PanelStage>[0]) {
	useLayoutEffect(() => {
		sessionPanelStore.clear();
		sessionPanelStore.setSections([{ id: "sidecar", label: "Sidecar" }]);
		return () => {
			sessionPanelStore.clear();
		};
	}, []);
	return (
		<>
			<StoryStyles />
			<style>{STORY_CSS}</style>
			<div className="story-stage story-panel-stage">
				<PanelStage {...props} />
			</div>
		</>
	);
}

export const Wide: Story = () => (
	<Stage
		width={1200}
		caption="Wide (1200px): the card docks in its own column, so the transcript and the composer keep their room."
	/>
);

export const Narrow: Story = () => (
	<Stage
		width={460}
		caption="Narrow (460px): the toolbar button opens the card over the pane; Escape or a click outside closes it."
	/>
);

export const Empty: Story = () => (
	<Stage
		width={1200}
		caption="All sections empty: no card, and the toolbar keeps the toggle because a section is registered."
		empty
	/>
);
