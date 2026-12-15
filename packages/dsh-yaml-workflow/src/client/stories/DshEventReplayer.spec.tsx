import assert from "node:assert/strict";
// @ts-expect-error react-dom lacks bundled type declarations in devDependencies
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vitest";
import { RUN_RECORD_NAME } from "../../runner/records.ts";
import { AllVariants } from "../WorkflowIntegration.stories.tsx";
import { DshEventReplayer } from "./DshEventReplayer.tsx";

test("renders the existing success and failure integration stories", () => {
	const html = renderToStaticMarkup(<AllVariants />);
	assert.match(html, /deploy.yml --env=production/);
	assert.match(html, /test-and-publish.yml/);
});

test.each([
	{ args: "{", error: /Invalid wf-run fixture/ },
	{ args: "null", error: /Invalid wf-run fixture/ },
])("surfaces invalid fixture payload $args", ({ args, error }) => {
	assert.throws(
		() =>
			renderToStaticMarkup(
				<DshEventReplayer
					events={[
						{ type: "command/run", data: { name: RUN_RECORD_NAME, args } },
					]}
					autoPlay={false}
				/>,
			),
		error,
	);
});

test("ignores unrelated commands without parsing their arguments", () => {
	assert.doesNotThrow(() =>
		renderToStaticMarkup(
			<DshEventReplayer
				events={[
					{ type: "command/run", data: { name: "other-command", args: "{" } },
				]}
				autoPlay={false}
			/>,
		),
	);
});
