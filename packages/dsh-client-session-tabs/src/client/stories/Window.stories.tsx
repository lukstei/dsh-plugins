import type { Story } from "@ladle/react";
import {
	fileOverlay,
	RELATED_SESSION,
	type StoryOverlay,
	StoryStyles,
	StoryWorkspace,
	SUBAGENT_SESSION,
	sessionOverlay,
	slotOverlay,
} from "./fixtures.tsx";

export default { title: "Session window" };

const PLAN =
	"# Release plan\n\n1. Land the toolbar inventory.\n2. Record the window variants.\n";

export const FileWindow: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				File window: <code>File</code> badge, copy-path control, shortened path,
				the markdown <code>Source</code> toggle and the copy-contents control,
				then <code>×</code>. The copy-contents control enables once the window
				has the whole file.
			</p>
			<StoryWorkspace height={320} overlays={[fileOverlay(PLAN)]} />
		</div>
	</>
);

export const SessionWindow: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Session window: <code>Session</code> badge in the warning tone, then the
				same title component as the toolbar at depth 1 — workspace, title, no
				short id — then the standalone-session button and <code>×</code>. The
				pane tints its composer while another session is in front.
			</p>
			<StoryWorkspace
				height={320}
				overlays={[sessionOverlay(RELATED_SESSION)]}
			/>
		</div>
	</>
);

export const SubagentWindow: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Subagent window: <code>Subagent</code> badge, then the ancestry crumbs —
				workspace / parent / child — followed by <code>×</code>. The parent
				crumb is read-only; the title stays copyable. There is no
				standalone-session button.
			</p>
			<StoryWorkspace
				height={320}
				overlays={[sessionOverlay(SUBAGENT_SESSION)]}
			/>
		</div>
	</>
);

export const SlotWindow: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Plugin window: a custom badge in the info tone and the window title,
				then <code>×</code>. Git review and the other plugin windows share this
				row.
			</p>
			<StoryWorkspace
				height={320}
				overlays={[slotOverlay("gitdiff.review", "Git review", "Review")]}
			/>
		</div>
	</>
);

export const WindowStack: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Three windows stacked: every row stays visible, one per variant, and
				only the top window renders its body.
			</p>
			<StoryWorkspace
				height={380}
				overlays={[
					fileOverlay(PLAN),
					sessionOverlay(RELATED_SESSION),
					slotOverlay("gitdiff.review", "Git review", "Review"),
				]}
			/>
		</div>
	</>
);

/** One window variant under the alignment crosshair, so a control that sits high or low shows. */
function alignedWindow(overlays: readonly StoryOverlay[]) {
	return (
		<>
			<StoryStyles />
			<div className="story-stage">
				<p className="story-caption">
					The same window with the alignment guide: the red line marks the
					vertical middle of every title row, the toolbar row included.
				</p>
				<StoryWorkspace
					height={320}
					options={{ guide: true }}
					overlays={overlays}
				/>
			</div>
		</>
	);
}

export const FileWindowAligned: Story = () =>
	alignedWindow([fileOverlay(PLAN)]);

export const SessionWindowAligned: Story = () =>
	alignedWindow([sessionOverlay(RELATED_SESSION)]);

export const SubagentWindowAligned: Story = () =>
	alignedWindow([sessionOverlay(SUBAGENT_SESSION)]);

export const SlotWindowAligned: Story = () =>
	alignedWindow([slotOverlay("gitdiff.review", "Git review", "Review")]);

export const SideWindowFile: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Wide workspace (≥2085px): with 700px free right of the frame border, the
				open file window moves into its own column beside the frame while the
				host session keeps its transcript and composer on the left.
			</p>
			<StoryWorkspace
				width={2100}
				height={340}
				overlays={[fileOverlay(PLAN)]}
			/>
		</div>
	</>
);

export const SideWindowSessionStack: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Wide workspace: a stacked file and subagent window beside the frame.
				Both title rows stay in the side column; the warning tint, rail and
				orange send button belong to the side subagent window only.
			</p>
			<StoryWorkspace
				width={2100}
				height={360}
				overlays={[fileOverlay(PLAN), sessionOverlay(SUBAGENT_SESSION)]}
			/>
		</div>
	</>
);
