import type { Story } from "@ladle/react";
import { type ReactNode, useState } from "react";
import {
	ALL_ACTIONS,
	StoryStyles,
	StoryToolbar,
	StoryWorkspace,
} from "./fixtures.tsx";

export default { title: "Session header" };

function Toggle({
	label,
	checked,
	onChange,
}: {
	label: string;
	checked: boolean;
	onChange: (value: boolean) => void;
}) {
	return (
		<label className="story-caption">
			<input
				type="checkbox"
				checked={checked}
				onChange={(event) => onChange(event.currentTarget.checked)}
			/>
			{label}
		</label>
	);
}

/** Every element of the toolbar row with the plugin that owns it. */
function Legend() {
	const rows: readonly [string, string, string, ReactNode][] = [
		[
			"Status slot",
			"Left, 16px box",
			"Kanban",
			"Lane dot; the toolbar renders sessionTabs.tab.status, a window renders sessionTabs.title.status",
		],
		[
			"Workspace crumb",
			"Left",
			"session-tabs",
			"The workspace title, then /; a Default workspace fallback",
		],
		[
			"Parent crumb",
			"Left",
			"session-tabs",
			"Only in subagent windows: the chain up to the first user session",
		],
		[
			"↑ Parent button",
			"Left, before the title",
			"session-handoff",
			"sessionTabs.title.prefix (order: first); opens the handoff parent as a window",
		],
		[
			"Title copy",
			"Left",
			"session-tabs",
			"The whole title is the control; the glyph fades in on hover, focus or after a copy",
		],
		[
			"Short session id",
			"Left, after the title",
			"session-tabs",
			"8 characters of the id, revealed on hover or focus, hidden below a 480px row",
		],
		[
			"Session links",
			"Left, after the ↑ parent button",
			"Kanban",
			"sessionTabs.title.prefix, order 10 (after the parent button, order 0); only while the session carries links",
		],
		[
			"Jobs pill",
			"Right, order -10",
			"session-tabs",
			"Hidden while the session has no background jobs",
		],
		[
			"Subagent pill",
			"Right, order -5",
			"session-tabs",
			"Hidden while the session has no child subagents",
		],
		[
			"Scratch files",
			"Right, order 11",
			"Kanban",
			"Document icon; lists the session and handoff parents' scratch files",
		],
		[
			"Git review",
			"Right, order 12",
			"review-git",
			"Branch icon; pressed while the review window is open",
		],
		[
			"Handoff",
			"Right, order 20",
			"lukas-tweaks",
			"Share icon; disabled while the session runs or a handoff is in flight",
		],
		[
			"Native view",
			"Right, order 100",
			"session-tabs",
			"Arrow-up-right; opens the session in the native view",
		],
	];
	return (
		<table className="story-legend">
			<thead>
				<tr>
					<th>Element</th>
					<th>Position</th>
					<th>Owner</th>
					<th>Behavior</th>
				</tr>
			</thead>
			<tbody>
				{rows.map(([element, position, owner, behavior]) => (
					<tr key={element}>
						<td>{element}</td>
						<td>{position}</td>
						<td>{owner}</td>
						<td>{behavior}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

export const FullHeader: Story = () => {
	const [width, setWidth] = useState(900);
	const [jobs, setJobs] = useState(true);
	const [subagents, setSubagents] = useState(true);
	const [plugins, setPlugins] = useState(true);
	const [longTitle, setLongTitle] = useState(false);
	const [noWorkspace, setNoWorkspace] = useState(false);
	const [reveal, setReveal] = useState(false);
	const actions = ALL_ACTIONS.filter((action) => {
		if (action === "jobs") return jobs;
		if (action === "subagents") return subagents;
		if (action === "plugins") return plugins;
		return true;
	});
	return (
		<>
			<StoryStyles />
			<div className="story-stage">
				<div className="story-controls">
					<label className="story-caption">
						Row width {width}px
						<input
							type="range"
							min={360}
							max={960}
							step={20}
							value={width}
							onChange={(event) => setWidth(Number(event.currentTarget.value))}
						/>
					</label>
					<Toggle label="Jobs pill" checked={jobs} onChange={setJobs} />
					<Toggle
						label="Subagent pill"
						checked={subagents}
						onChange={setSubagents}
					/>
					<Toggle
						label="Plugin actions"
						checked={plugins}
						onChange={setPlugins}
					/>
					<Toggle
						label="Long title"
						checked={longTitle}
						onChange={setLongTitle}
					/>
					<Toggle
						label="No workspace"
						checked={noWorkspace}
						onChange={setNoWorkspace}
					/>
					<Toggle
						label="Reveal hover affordances"
						checked={reveal}
						onChange={setReveal}
					/>
				</div>
				<StoryWorkspace
					width={width}
					height={180}
					options={{
						actions,
						jobs: jobs ? "many" : false,
						subagents: subagents ? "running" : false,
						longTitle,
						workspaceTitle: noWorkspace ? null : undefined,
						parentLink: true,
						sessionLinks: true,
						reveal,
					}}
				/>
				<Legend />
			</div>
		</>
	);
};

const GALLERY: readonly {
	label: string;
	options: Parameters<typeof StoryToolbar>[0]["options"];
}[] = [
	{ label: "Status slot: live lane dot", options: { actions: [] } },
	{
		label: "Status slot: alert dot",
		options: { actions: [], status: "alert" },
	},
	{
		label: "Status slot: not-live close control",
		options: { actions: [], status: "close" },
	},
	{
		label: "Title copy: hover reveals the glyph",
		options: { actions: [], reveal: true },
	},
	{
		label: "Title prefix slot: handoff parent, then session links",
		options: { actions: [], parentLink: true, sessionLinks: true },
	},
	{ label: "Jobs pill: one job", options: { actions: ["jobs"], jobs: "one" } },
	{
		label: "Jobs pill: one of three active",
		options: { actions: ["jobs"], jobs: "many" },
	},
	{
		label: "Jobs pill: hidden while the roster is empty",
		options: { actions: ["jobs"], jobs: false },
	},
	{
		label: "Subagent pill: one running",
		options: { actions: ["subagents"], subagents: "running" },
	},
	{
		label: "Subagent pill: one finished",
		options: { actions: ["subagents"], subagents: "finished" },
	},
	{
		label: "Plugin actions: scratch files, handoff",
		options: { actions: ["plugins"] },
	},
	{
		label: "Handoff: disabled while the session runs",
		options: { actions: ["plugins"], handoffDisabled: true },
	},
	{
		label: "Native view: last entry of the list",
		options: { actions: ["native"] },
	},
];

export const ElementGallery: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			{GALLERY.map(({ label, options }) => (
				<div key={label}>
					<div className="story-caption">{label}</div>
					<StoryToolbar width={760} options={options} />
				</div>
			))}
		</div>
	</>
);

const VARIANTS: readonly {
	label: string;
	width: number;
	options: Parameters<typeof StoryToolbar>[0]["options"];
}[] = [
	{
		label: "Toolbar: workspace / title",
		width: 880,
		options: { actions: ALL_ACTIONS },
	},
	{
		label: "Hovered: the short session id and both copy glyphs appear",
		width: 880,
		options: { actions: ALL_ACTIONS, reveal: true },
	},
	{
		label: "Long title: the crumb truncates, the actions keep their width",
		width: 880,
		options: { actions: ALL_ACTIONS, longTitle: true },
	},
	{
		label: "Narrow row (430px): the short session id leaves the layout",
		width: 430,
		options: { actions: ALL_ACTIONS, reveal: true },
	},
	{
		label: "No workspace: the title alone",
		width: 880,
		options: { actions: ALL_ACTIONS, workspaceTitle: null },
	},
];

export const TitleVariants: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			{VARIANTS.map(({ label, width, options }) => (
				<div key={label}>
					<div className="story-caption">{label}</div>
					<StoryToolbar width={width} options={options} />
				</div>
			))}
		</div>
	</>
);

export const EveryFeatureHeader: Story = () => (
	<>
		<StoryStyles />
		<div className="story-stage">
			<p className="story-caption">
				Every header element enabled, with the hover-only affordances revealed:
				status dot, workspace, handoff parent, title copy, short session id,
				session links, jobs pill, subagent pill, the three plugin actions and
				the native-view button. The red crosshair marks each row's middle.
			</p>
			<StoryWorkspace
				width={880}
				height={160}
				options={{
					actions: ALL_ACTIONS,
					jobs: "many",
					subagents: "running",
					parentLink: true,
					sessionLinks: true,
					reveal: true,
					guide: true,
				}}
			/>
		</div>
	</>
);
