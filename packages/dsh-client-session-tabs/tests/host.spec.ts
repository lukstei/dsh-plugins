import type { Context } from "@deepseek-ai/cordis";
import { expect, test, vi } from "vitest";
import { apply, inject } from "../src/index.ts";

test("tells agents how to write session links", () => {
	const section = vi.fn();
	// edge case: the host entry only consumes the system prompt service.
	apply({ systemPrompt: { section } } as unknown as Context);
	expect(inject).toEqual(["systemPrompt"]);
	expect(section.mock.calls).toMatchInlineSnapshot(`
		[
		  [
		    {
		      "interpolate": false,
		      "name": "lukstei-dsh-plugins:session-links",
		      "order": 10500,
		      "text": "When you refer to a DSH session, write it as a Markdown link, \`[title](dsh://sessions/<session-id>)\`, so the user can open it.",
		    },
		  ],
		]
	`);
});
