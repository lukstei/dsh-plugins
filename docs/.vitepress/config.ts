import { defineConfig } from "vitepress";

const guide = (slug: string, text: string) => ({
	text,
	link: `/guide/${slug}`,
});

export default defineConfig({
	// Theme components are .tsx with Vue's h() as the classic JSX factory (no extra plugin).
	vite: {
		oxc: { jsx: { runtime: "classic", pragma: "h", pragmaFrag: "Fragment" } },
	},
	title: "@lukstei/dsh-plugins",
	description:
		"User guide for the @lukstei/dsh-plugins workspace suite and utilities for DeepSeek Harness.",
	base: "/dsh-plugins/",
	cleanUrls: true,
	head: [["link", { rel: "icon", href: "/dsh-plugins/assets/favicon.svg" }]],
	themeConfig: {
		nav: [
			{ text: "Install", link: "/guide/install" },
			{ text: "Cheat sheet", link: "/guide/cheat-sheet" },
			{ text: "FAQ", link: "/guide/faq" },
		],
		sidebar: [
			{
				text: "Getting started",
				items: [
					guide("install", "Install and workflow"),
					guide("cheat-sheet", "Gesture cheat sheet"),
					guide("faq", "FAQ and safety"),
				],
			},
			{
				text: "Workspace suite",
				items: [
					guide("dsh-client-kanban", "Kanban board"),
					guide("dsh-client-session-tabs", "Session workspace"),
					guide("dsh-client-review-git", "Git review"),
					guide("dsh-client-hint-quote", "Keyboard quote hints"),
					guide("dsh-client-favicon-notify", "Tab icon and notifications"),
					guide("dsh-session-handoff", "Session handoff"),
					guide("dsh-session-ref", "Session references"),
				],
			},
			{
				text: "Utilities",
				items: [
					guide("dsh-yaml-workflow", "YAML workflows"),
					guide("dsh-schedule-script", "Scheduled scripts"),
					guide("dsh-scratch-dir", "Scratch folders"),
					guide("dsh-log", "File and stdout logger"),
				],
			},
		],
		socialLinks: [
			{ icon: "github", link: "https://github.com/lukstei/dsh-plugins" },
		],
		search: { provider: "local" },
		outline: { level: [2, 3] },
		editLink: undefined,
		footer: {
			message: "Released under the MIT License.",
		},
	},
});
