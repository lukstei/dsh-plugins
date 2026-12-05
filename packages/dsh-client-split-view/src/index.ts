/** Host plugin entrypoint for DSH Split View. */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-system-prompt";

export const name = "dsh-client-split-view";
export const inject = ["systemPrompt"];

export function apply(ctx: Context): void {
	ctx.systemPrompt.section({
		name: "lukstei-dsh-plugins:session-links",
		order: 10500,
		text: "When you refer to a DSH session, write it as a Markdown link, `[title](dsh://sessions/<session-id>)`, so the user can open it.",
		interpolate: false,
	});
}
