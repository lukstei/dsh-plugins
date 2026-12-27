import assert from "node:assert/strict";
import { test } from "node:test";
import {
	PARENT_MESSAGE_COMMAND_ID,
	PARENT_MESSAGE_RECORD,
	parentMessageArgs,
} from "../parent-message.ts";
import {
	ParentMessageCard,
	parentMessageDefinition,
} from "./parent-message.ts";

const TIME = 1700000000000;
const LOCATION = { kind: "session" } as const;

function run(args: string, commandId: unknown = PARENT_MESSAGE_COMMAND_ID) {
	return {
		type: "command/run",
		seq: 5,
		time: TIME,
		data: {
			commandId,
			name: PARENT_MESSAGE_RECORD,
			args,
			source: { kind: "user" },
		},
	} as never;
}

function done(commandId: unknown = PARENT_MESSAGE_COMMAND_ID) {
	return {
		type: "command/done",
		seq: 6,
		time: TIME,
		data: { commandId, kind: "success", text: "Parent message carried over" },
	} as never;
}

function startOf(event: unknown) {
	const runEvent = event as Parameters<typeof parentMessageDefinition.match>[0];
	return parentMessageDefinition.start(
		{} as never,
		{
			event: runEvent,
			role: "start",
			location: LOCATION,
		} as never,
		{} as never,
	);
}

function viewOf(state: ReturnType<typeof startOf>, event: unknown) {
	return parentMessageDefinition.buildViewNode?.({
		key: "parent-message-key",
		kind: "parent-message",
		id: String(PARENT_MESSAGE_COMMAND_ID),
		matches: [],
		start: {
			event: event as never,
			role: "start",
			location: LOCATION,
		},
		state,
		current: new Map(),
	} as never);
}

test("claims the parent message run and done exclusively for the chat target", () => {
	assert.deepEqual(parentMessageDefinition.match(run("{}")), {
		id: String(PARENT_MESSAGE_COMMAND_ID),
		role: "start",
		exclusive: true,
	});
	assert.deepEqual(parentMessageDefinition.match(done()), {
		id: String(PARENT_MESSAGE_COMMAND_ID),
		role: "update",
		exclusive: true,
	});
	assert.equal(parentMessageDefinition.match(done("another-record")), null);
	assert.equal(
		parentMessageDefinition.match({
			type: "command/run",
			seq: 4,
			time: TIME,
			data: { commandId: "other", name: "other", args: "{}" },
		} as never),
		null,
	);
	assert.equal(
		parentMessageDefinition.match({
			type: "user/message",
			seq: 7,
			time: TIME,
			data: {},
		} as never),
		null,
	);
});

test("builds a chat node with the exact parent message text", () => {
	const text = `First line\n\n${"x".repeat(20_000)}`;
	const event = run(parentMessageArgs(text));
	const state = startOf(event);
	assert.deepEqual(state, { text });
	const node = viewOf(state, event);
	assert.ok(node !== null && node !== undefined);
	assert.equal(node.kind, "parent-message");
	assert.equal(node.target, "chat");
	assert.equal(node.key, "parent-message-key");
	assert.equal(node.id, String(PARENT_MESSAGE_COMMAND_ID));
	assert.equal((node as unknown as { anchorSeq: number }).anchorSeq, 5);
	assert.deepEqual(
		(node as unknown as { location: unknown }).location,
		LOCATION,
	);
	assert.deepEqual(node.data, { text });
});

test("ignores malformed or whitespace-only parent message payloads", () => {
	for (const args of [
		"",
		"{",
		"{}",
		JSON.stringify({ text: 1 }),
		JSON.stringify({ text: "  \n" }),
	]) {
		const event = run(args);
		const state = startOf(event);
		assert.deepEqual(state, { text: undefined });
		assert.equal(viewOf(state, event), null);
	}
});

test("renders a labeled card whose body is the Markdown factory's output", () => {
	const calls: { name: string; input: unknown }[] = [];
	const tree = ParentMessageCard({
		node: {
			data: { text: "Parent **reply**" },
		},
		renderFactorySlot: (name: string, input: unknown) => {
			calls.push({ name, input });
			return "MARKDOWN";
		},
	} as never) as unknown as {
		props: {
			"data-handoff-parent-message": boolean;
			role: string;
			children: {
				props: {
					children: unknown;
					"data-quote"?: string;
					"data-text-interaction-source"?: string;
				};
			}[];
		};
	};

	assert.equal(tree.props["data-handoff-parent-message"], true);
	assert.equal(tree.props.role, "note");
	const [label, body] = tree.props.children;
	assert.equal(label.props.children, "Last message from parent session");
	assert.equal(body.props.children, "MARKDOWN");
	assert.equal(body.props["data-quote"], "markdown");
	assert.equal(body.props["data-text-interaction-source"], "");
	assert.deepEqual(calls, [
		{
			name: "conversation.chat.reasoning.content",
			input: { text: "Parent **reply**", running: false },
		},
	]);
});
