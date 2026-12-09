import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { SessionId } from "@deepseek-ai/dsh-session/types";

interface VNode {
	readonly type: unknown;
	readonly props: Record<string, unknown>;
}

mock.module("react", {
	namedExports: {
		createElement: (type: unknown, props: Record<string, unknown>): VNode => ({
			type,
			props,
		}),
	},
});
mock.module("@deepseek-ai/dsh-client-ui-primitives", {
	namedExports: {
		Button: "Button",
		Tooltip: "Tooltip",
	},
});

const { ParentButton } = await import("./parent-button.ts");

const C = "cccc" as SessionId;
const B = "bbbb" as SessionId;
const row = (parent: SessionId | null) => ({
	projectionValues: { handoffParent: parent },
});

/** The session a click opens, or `null` when it renders nothing. */
function opens(byId: Record<string, unknown>): SessionId[] | null {
	const opened: SessionId[] = [];
	const node = ParentButton({
		sessionId: C,
		useSessions: ((select: (state: unknown) => unknown) =>
			select({ byId })) as never,
		openSession: (id) => {
			opened.push(id);
		},
	}) as unknown as VNode | null;
	if (node === null) return null;
	const button = node.props.children as VNode;
	(button.props.onClick as () => void)();
	return opened;
}

test("opens its own session's parent from its title", () => {
	assert.deepEqual(opens({ [C]: row(B), [B]: row(null) }), [B]);
});

test("hides without a parent or with a deleted one", () => {
	assert.equal(opens({ [C]: row(null) }), null);
	assert.equal(opens({ [C]: row(B) }), null);
	assert.equal(opens({}), null);
});
