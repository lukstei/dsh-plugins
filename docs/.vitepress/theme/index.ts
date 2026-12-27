import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import DemoFrame from "./DemoFrame";
import "./style.css";

// Old single-page links (`/#dsh-client-kanban`) keep working: the home page forwards known hashes to the guide pages.
const HASH_TARGETS: Record<string, string> = {
	"dsh-client-favicon": "dsh-client-favicon-notify",
	"dsh-client-notify": "dsh-client-favicon-notify",
};
const GUIDE_PAGES = new Set([
	"dsh-client-kanban",
	"dsh-client-session-tabs",
	"dsh-client-review-git",
	"dsh-client-favicon-notify",
	"dsh-session-handoff",
	"dsh-session-ref",
	"dsh-yaml-workflow",
	"dsh-schedule-script",
	"dsh-client-hint-quote",
	"dsh-scratch-dir",
	"dsh-log",
	"cheat-sheet",
	"faq",
]);

export default {
	extends: DefaultTheme,
	enhanceApp({ app, router }) {
		app.component("DemoFrame", DemoFrame);
		if (typeof window === "undefined") {
			return;
		}
		const hash = window.location.hash.slice(1);
		const slug = HASH_TARGETS[hash] ?? hash;
		if (GUIDE_PAGES.has(slug) && router.route.path === "/dsh-plugins/") {
			router.go(`/dsh-plugins/guide/${slug}`);
		}
	},
} satisfies Theme;
