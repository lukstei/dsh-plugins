import assert from "node:assert/strict";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import { Menu } from "@deepseek-ai/dsh-client-ui-primitives";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { ComponentProps, DragEvent } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KanbanCard } from "../src/client/KanbanCard.tsx";
import {
	SessionLinks,
	TitleSessionLinks,
} from "../src/client/SessionLinks.tsx";

const ui = vi.hoisted(() => ({
	open: false,
	setOpen: vi.fn(),
	jsx: vi.fn((_type: unknown, _props: unknown) => null),
}));
vi.mock("react", () => ({
	useState: () => [ui.open, ui.setOpen],
}));
vi.mock("react/jsx-dev-runtime", () => ({
	jsxDEV: ui.jsx,
	Fragment: Symbol.for("react.fragment"),
}));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	Menu: "Menu",
	IconCloseOutlineRegular: "IconCloseOutlineRegular",
	IconLinkOutlineRegular: "IconLinkOutlineRegular",
}));

const links = [
	{ label: "Issue", url: "https://jira.example/ABC-1", priority: 0 },
	{ label: "Review", url: "https://github.example/pull/2", priority: 0 },
];

function menuProps() {
	const call = ui.jsx.mock.calls.find(([type]) => type === Menu);
	assert(call);
	// edge case: JSX fixture props are erased at capture and recovered by component identity
	return call[1] as ComponentProps<typeof Menu>;
}

beforeEach(() => {
	ui.open = false;
	ui.jsx.mockClear();
	ui.setOpen.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

test.each([
	{ entries: [] },
	{ entries: links.slice(0, 1) },
	{ entries: links },
])("shows the collected URLs behind an icon for $entries", ({ entries }) => {
	const result = SessionLinks({
		links: entries,
		onOpenSession: vi.fn(),
		triggerClassName: "trigger",
	});
	if (entries.length === 0) {
		expect(result).toBe(false);
		expect(ui.jsx).not.toHaveBeenCalled();
		return;
	}
	const menu = menuProps();
	assert(menu.items !== undefined);
	expect(
		ui.jsx.mock.calls
			.filter(([type]) => type === "span")
			.map(([, props]) => props),
	).toEqual(
		entries.map((entry) => ({
			className: "dsh-session-link",
			children: entry.label,
		})),
	);
	expect({
		open: menu.open,
		portal: menu.portal,
		compact: menu.compact,
		align: menu.align,
		ids: menu.items.map((item) => item.id),
	}).toEqual({
		open: false,
		portal: true,
		compact: true,
		align: "end",
		ids: entries.map((entry) => entry.url),
	});
	const trigger = ui.jsx.mock.calls.find(([type]) => type === "button");
	assert(trigger);
	// edge case: JSX fixture props are recovered by component identity
	const props = trigger[1] as ComponentProps<"button">;
	expect(props.className).toBe("trigger dsh-session-links-trigger");
	const icon = ui.jsx.mock.calls.find(
		([type]) => type === "IconLinkOutlineRegular",
	);
	assert(icon);
	expect(icon[1]).toEqual({ size: 14 });
	expect(props["aria-label"]).toBe(`Session links (${entries.length})`);
	expect(props["aria-haspopup"]).toBe("menu");
	expect(props["aria-expanded"]).toBe(false);
	const stopPropagation = vi.fn();
	const preventDefault = vi.fn();
	// edge case: this event fixture supplies the methods consumed by the trigger
	const event = {
		stopPropagation,
		preventDefault,
	} as unknown as DragEvent<HTMLButtonElement>;
	assert(props.onClick);
	assert(props.onDragStart);
	props.onClick(event);
	expect(ui.setOpen).toHaveBeenCalledWith(true);
	props.onDragStart(event);
	expect(stopPropagation).toHaveBeenCalledTimes(2);
	expect(preventDefault).toHaveBeenCalledOnce();
});

test("opens selected URLs safely, closes, and renders updated projections", () => {
	const open = vi.fn();
	vi.stubGlobal("window", { open });
	ui.open = true;
	const onOpenSession = vi.fn();
	SessionLinks({ links, onOpenSession, triggerClassName: "trigger" });
	const menu = menuProps();
	assert(menu.onSelect);
	menu.onSelect(links[1].url);
	expect(open).toHaveBeenCalledWith(
		links[1].url,
		"_blank",
		"noopener,noreferrer",
	);
	expect(ui.setOpen).toHaveBeenCalledWith(false);
	expect(onOpenSession).not.toHaveBeenCalled();
	menu.onSelect("dsh://sessions/abc-123");
	expect(onOpenSession).toHaveBeenCalledWith("abc-123");
	expect(open).toHaveBeenCalledTimes(1);
	menu.onClose();
	expect(ui.setOpen).toHaveBeenCalledTimes(3);
	ui.jsx.mockClear();
	SessionLinks({
		links: [{ ...links[0], label: "Updated issue" }],
		onOpenSession: vi.fn(),
		triggerClassName: "trigger",
	});
	expect(menuProps().items).toHaveLength(1);
	expect(
		ui.jsx.mock.calls.some(
			([, props]) =>
				typeof props === "object" &&
				props !== null &&
				"children" in props &&
				props.children === "Updated issue",
		),
	).toBe(true);
});

// edge case: fixture ID uses DSH's branded session identity
const id = "linked" as SessionId;
const session: SessionSummary = {
	id,
	displayTitle: "Linked task",
	running: false,
	blank: false,
	updatedAt: 1000,
	retainedBy: {},
	projectionValues: { kanban: { sessionId: id, createdAt: 1000, links } },
};

function openFirstLink(open: (...args: unknown[]) => void, ...args: unknown[]) {
	const call = ui.jsx.mock.calls.find(([type]) => type === SessionLinks);
	assert(call);
	// edge case: JSX fixture props are recovered by component identity
	const props = call[1] as ComponentProps<typeof SessionLinks>;
	expect(props.links).toEqual(links);
	// edge case: fixture ID uses DSH's branded session identity
	props.onOpenSession("other" as SessionId);
	expect(open).toHaveBeenLastCalledWith(...args);
}

test("board cards and titles use the same collected-link component", () => {
	const onOpenLink = vi.fn();
	KanbanCard({
		session,
		lane: "review",
		isSelected: false,
		onSelect: vi.fn(),
		onOpenLink,
	});
	openFirstLink(onOpenLink, id, "other");
	ui.jsx.mockClear();
	const openSession = vi.fn();
	TitleSessionLinks({
		sessionId: id,
		openSession,
		useSessions: ((select: (state: unknown) => unknown) =>
			select({ byId: { [id]: session } })) as never,
		openLink: onOpenLink,
	});
	openFirstLink(onOpenLink, "other", openSession);
});
