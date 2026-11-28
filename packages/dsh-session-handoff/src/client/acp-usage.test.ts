import assert from "node:assert/strict";
import { test } from "node:test";
import {
	currentAcpUsageSubscriber,
	setAcpUsageSubscriber,
	subscribeAcpUsageSubscriber,
} from "./acp-usage.ts";

test("without the ACP adapter there is no subscriber", () => {
	setAcpUsageSubscriber(undefined);
	assert.equal(currentAcpUsageSubscriber(), undefined);
});

test("a late-mounted subscriber notifies listeners, and clearing does too", () => {
	let calls = 0;
	const off = subscribeAcpUsageSubscriber(() => {
		calls += 1;
	});
	setAcpUsageSubscriber((id, onUsage) => {
		onUsage({ used: id.length, size: 1_000_000 });
		return () => {};
	});
	const subscribe = currentAcpUsageSubscriber();
	assert.ok(subscribe);
	const received: unknown[] = [];
	const stop = subscribe("abc", (usage) => received.push(usage));
	stop();
	assert.deepEqual(received, [{ used: 3, size: 1_000_000 }]);
	setAcpUsageSubscriber(undefined);
	off();
	setAcpUsageSubscriber(undefined);
	assert.equal(calls, 2);
});
