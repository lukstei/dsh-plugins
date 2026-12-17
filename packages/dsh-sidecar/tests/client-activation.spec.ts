import { Context } from "@deepseek-ai/cordis";
import type { ReactElement } from "react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	IconBranchOutlineRegular: () => null,
	IconCheckOutlineRegular: () => null,
	IconChevronDownOutlineRegular: () => null,
	IconChevronRightOutlineRegular: () => null,
	IconGoalOutlineRegular: () => null,
	IconQueueOutlineRegular: () => null,
	IconNewChatOutlineRegular: () => null,
	IconUserOutlineRegular: () => null,
	IconWarningTriangleOutlineRegular: () => null,
}));

import { apply, inject } from "../src/client/index.tsx";
import { SidecarOptionsButton } from "../src/client/RowOptionsMenu.tsx";
import { SidecarSection } from "../src/client/SidecarSection.tsx";
import { SIDECAR_CSS } from "../src/client/styles.ts";

interface Registration {
	readonly def: {
		name: string;
		id?: string;
		key?: string;
		order?: number;
		label?: string;
		inject?: (sessionId: string) => {
			canOpenForeign: boolean;
			revealTurn: unknown;
			dismissUserStep?: unknown;
		};
	};
	readonly component: unknown;
}

const styleElements: {
	textContent: string;
	remove: () => void;
}[] = [];

const removedStyles: string[] = [];

afterEach(() => {
	styleElements.length = 0;
	removedStyles.length = 0;
	vi.unstubAllGlobals();
});

test("registers both card surfaces and hides command records", async () => {
	vi.stubGlobal("document", {
		createElement: () => {
			const element = {
				textContent: "",
				setAttribute: () => {},
				remove: () => {
					removedStyles.push(element.textContent);
				},
			};
			styleElements.push(element);
			return element;
		},
		head: { appendChild: () => {} },
	});

	const registrations: Registration[] = [];
	const injections: string[] = [];
	const ctx = new Context();
	ctx.provide("slots", {
		register: (def: Registration["def"], component: unknown) => {
			registrations.push({ def, component });
			return () => {};
		},
		inject: (name: string, callback: () => undefined | Generator<unknown>) => {
			injections.push(name);
			const registration = callback();
			if (registration !== undefined) Array.from(registration);
			return () => {};
		},
	});
	ctx.provide("sessionTabs", {});
	ctx.provide("sessions", {
		retain: () => ({ release: () => {} }),
		refreshProjections: async () => {},
	});
	ctx.provide("remote", {});

	expect(inject).toEqual(["slots", "remote", "sessions"]);
	const fiber = ctx.plugin({ apply, inject }, undefined);
	await fiber.await();

	expect(fiber.state).toBe(2);
	expect(styleElements[0]?.textContent).toBe(SIDECAR_CSS);

	const section = (name: string) =>
		registrations.find(
			(entry) => entry.def.name === name && entry.def.id === "sidecar",
		);
	for (const name of [
		"conversation.session.panel.section",
		"sessionTabs.panel.section",
	]) {
		const entry = section(name);
		expect(entry?.def).toMatchObject({ order: 50, label: "Timeline" });
		expect(entry?.component).toBe(SidecarSection);
		expect(injections).toContain(name);
		const actions = entry?.def.inject?.(name);
		expect(actions).toBeDefined();
		// Only the tabs workspace can open another session's window.
		expect(actions?.canOpenForeign).toBe(name === "sessionTabs.panel.section");
		expect(typeof actions?.revealTurn).toBe("function");
		// The card has no manual write anymore: dismissal was the only one.
		expect(actions?.dismissUserStep).toBeUndefined();
	}

	// One control, drawn at the end of each panel's Timeline title row.
	for (const slot of [
		"conversation.session.panel.section.actions",
		"sessionTabs.panel.section.actions",
	]) {
		const titleControl = registrations.find(
			(entry) => entry.def.name === slot && entry.def.key === "sidecar",
		);
		expect(titleControl?.component).toBe(SidecarOptionsButton);
		expect(injections).toContain(slot);
	}

	expect(injections).toContain("conversation.chat.commandview");
	const commands = registrations.filter(
		(entry) => entry.def.name === "conversation.chat.commandview",
	);
	expect(commands.map(({ def }) => def.key)).toEqual([
		"sidecar",
		"sidecar-dismiss-action",
		"sidecar-handoff",
	]);
	// Hide the row around the command view as well as the view itself.
	for (const { component } of commands) {
		const view = component as () => ReactElement;
		expect(view().props).toMatchObject({
			"data-sidecar-record": "",
			hidden: true,
		});
	}
	expect(SIDECAR_CSS).toContain(
		'[data-chat-flow-kind="command"]:has([data-sidecar-record])',
	);
	expect(SIDECAR_CSS).toContain("[data-done]");
	expect(SIDECAR_CSS).toContain('[data-next-step="required"]');
	// Next-step rows use the panel's full-row hover instead of an inset body fill.
	expect(SIDECAR_CSS).not.toMatch(
		/\[data-next-step\][^{]*\[data-row-part="body"\][^{]*:hover/,
	);
	expect(SIDECAR_CSS).not.toContain("--dsw-alias-fill-hover");
	expect(SIDECAR_CSS).toContain(".dsh-sidecar-failure");
	// The card's own lines use the notice size, never the browser's 16px paragraph.
	expect(SIDECAR_CSS).toMatch(
		/\.dsh-sidecar-note \{[^}]*font: var\(--dsw-font-xxs-12\);/,
	);
	// A row that carries the card's own copy never looks like a written entry.
	expect(SIDECAR_CSS).toMatch(
		/\[data-row-part="content"\]\.dsh-sidecar-system \{[^}]*font: var\(--dsw-font-xxs-12\);/,
	);
	expect(SIDECAR_CSS).not.toContain(".dsh-sidecar-dismiss");
	// A plain-span body sizes its min-height border-box like a jumpable row's button
	// body, so a one-line Turn row is 28px and keeps the Timeline's row gap.
	expect(SIDECAR_CSS).toMatch(
		/\[data-row-part="body"\] \{[^}]*box-sizing: border-box;/,
	);
	// Rows keep the panel's 13px/20px token: vertical padding and the icon slot follow
	// that line height, with no fixed 18px line box or 1px optical icon nudge.
	expect(SIDECAR_CSS).not.toContain("line-height: 18px");
	expect(SIDECAR_CSS).not.toContain("padding-top: 1px");
	expect(SIDECAR_CSS).toContain(
		"padding: max(0px, calc((28px - var(--dsw-font-xs-13-line-height)) / 2)) 0;",
	);
	expect(SIDECAR_CSS).toMatch(
		/\[data-row-part="icon"\] \{[^}]*height: var\(--dsw-font-xs-13-line-height\);/,
	);
	expect(SIDECAR_CSS).toMatch(
		/\[data-row-part="content"\]\.dsh-sidecar-system \{[^}]*line-height: inherit;/,
	);
	// The trailing expand control centers on the first line, not on a wrapped row's middle.
	expect(SIDECAR_CSS).toMatch(
		/\.dsh-sidecar-expand \{[^}]*align-self: flex-start;[^}]*margin-block-start: max\(\s*1px,\s*calc\(var\(--dsw-font-xs-13-line-height\) \/ 2 - 13px\)\s*\);/,
	);

	await fiber.dispose();
	expect(removedStyles).toEqual([SIDECAR_CSS]);
});
