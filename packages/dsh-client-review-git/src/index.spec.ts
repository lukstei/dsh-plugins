import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "vitest";

test("plain Node imports the published host and Remote entries and activates the service", async () => {
	const { stdout } = await promisify(execFile)(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`
		import assert from "node:assert/strict";
		import { Context } from "@deepseek-ai/cordis";
		import { remoteMethods } from "@deepseek-ai/dsh-typert-protocol";
		import * as plugin from "@lukstei/dsh-client-review-git";
		import { TYPERT } from "@lukstei/dsh-client-review-git/typert";
		import remote from "@lukstei/dsh-client-review-git/remote";
		assert.equal(plugin.name, "dsh-client-git-diff");
		assert.equal(plugin.inject, undefined);
		const ctx = new Context();
		ctx.provide("tools", { register: () => () => {} });
		ctx.provide("agents", { turnBoundaryOf: () => ({ lastTurn: 1 }) });
		ctx.provide("workingDirectory", { ensure: async () => "/repo" });
		const fiber = ctx.plugin({ apply: plugin.apply });
		await fiber.await();
		assert.equal(ctx.workspaceReview.typertRemote.serviceKey, "workspaceReview");
		assert.deepEqual(remoteMethods(ctx.workspaceReview).map(method => method.method).sort(), ["file", "view"]);
		assert.equal(TYPERT.invocations.length, 2);
		assert.equal(remote.descriptors.length, 2);
		await fiber.dispose();
		console.log("host load passed");
	`,
		],
		{
			cwd: fileURLToPath(new URL("../", import.meta.url)),
			env: { ...process.env, NODE_OPTIONS: "" },
		},
	);
	assert.equal(stdout.trim(), "host load passed");
});
