import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { formatLaunchResult } from "../launch.ts";

interface VNode {
	readonly type: unknown;
	readonly props: Record<string, unknown>;
}

mock.module("react", {
	namedExports: {
		createElement: (
			type: unknown,
			props: Record<string, unknown> | null,
			...children: unknown[]
		): VNode => ({
			type,
			props: {
				...(props ?? {}),
				children: children.length <= 1 ? children[0] : children,
			},
		}),
	},
});
mock.module("@deepseek-ai/dsh-client-ui-primitives", {
	namedExports: {
		DisclosureRow: "DisclosureRow",
		IconNewChatOutlineRegular: "IconNewChatOutlineRegular",
		IconRightUpOutlineRegular: "IconRightUpOutlineRegular",
	},
});

const { HandoffCommand } = await import("./handoff-command.ts");

const SOURCE = "source-session" as SessionId;
const TARGET = "session-12345678-aaaa-bbbb-cccc-dddddddddddd" as SessionId;

const node = (outcome: unknown) => ({ name: "handoff", outcome }) as never;

function find(
	node: unknown,
	predicate: (value: VNode) => boolean,
): VNode | null {
	if (typeof node !== "object" || node === null || !("props" in node))
		return null;
	const value = node as VNode;
	if (predicate(value)) return value;
	const children = value.props.children;
	for (const child of Array.isArray(children) ? children : [children]) {
		const found = find(child, predicate);
		if (found !== null) return found;
	}
	return null;
}

function render(
	outcome: unknown,
	byId: Record<string, unknown> = {},
	openSessionWindow: (hostId: SessionId, target: SessionId) => void = () => {},
) {
	return HandoffCommand({
		sessionId: SOURCE,
		node: node(outcome),
		useSessions: ((select: (state: unknown) => unknown) =>
			select({ byId })) as never,
		openSessionWindow,
	} as never) as unknown as VNode;
}

test("renders a successful handoff as a card that opens the launched session", () => {
	const opened: unknown[] = [];
	const view = render(
		{ kind: "success", text: formatLaunchResult(TARGET) },
		{ [TARGET]: { displayTitle: "Continue here" } },
		(hostId, target) => {
			opened.push({ hostId, target });
		},
	);
	const card = find(view, (value) => value.props["data-handoff-card"] === true);
	assert.ok(card !== null);
	assert.equal(card.props["data-clickable"], "true");
	assert.match(JSON.stringify(view), /Continue here/);
	assert.match(JSON.stringify(view), /12345678/);
	(card.props.onClick as () => void)();
	assert.deepEqual(opened, [{ hostId: SOURCE, target: TARGET }]);
});

test("activates the card from the keyboard", () => {
	const opened: unknown[] = [];
	const view = render(
		{ kind: "success", text: formatLaunchResult(TARGET) },
		{ [TARGET]: { displayTitle: "Continue here" } },
		(hostId, target) => {
			opened.push({ hostId, target });
		},
	);
	const card = find(view, (value) => value.props["data-handoff-card"] === true);
	assert.ok(card !== null);
	let prevented = false;
	(card.props.onKeyDown as (event: unknown) => void)({
		key: "Enter",
		preventDefault: () => {
			prevented = true;
		},
	});
	assert.equal(prevented, true);
	assert.deepEqual(opened, [{ hostId: SOURCE, target: TARGET }]);
});

test("keeps a missing launched session visible but not clickable", () => {
	const view = render({ kind: "success", text: formatLaunchResult(TARGET) });
	const card = find(view, (value) => value.props["data-handoff-card"] === true);
	assert.ok(card !== null);
	assert.equal(card.props["data-clickable"], undefined);
	assert.equal(card.props.onClick, undefined);
	assert.match(JSON.stringify(view), /unavailable/);
});

test("does not render a card for running or failed handoffs", () => {
	const running = render(null);
	assert.equal(
		find(running, (value) => value.props["data-handoff-card"] === true),
		null,
	);
	const failed = render({ kind: "error", text: "No turns to hand off." });
	assert.equal(
		find(failed, (value) => value.props["data-handoff-card"] === true),
		null,
	);
	assert.match(JSON.stringify(failed), /No turns to hand off/);
});
