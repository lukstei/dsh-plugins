import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-commands";
import { DebugTranscript } from "./transcript-host.ts";

export { serializeEventsToJsonl } from "./transcript-host.ts";

export const name = "debug";
export const inject = ["commands"] as const;

export function apply(ctx: Context): void {
	ctx.plugin(DebugTranscript);

	ctx.commands.register({
		name: "copy-transcript",
		description: "Prepare current session transcript (JSONL) for browser copy",
		handler: ({ agent }) => ({ kind: "success", text: agent.session.id }),
	});

	ctx.commands.register({
		name: "copy-session-id",
		description: "Prepare current session ID for browser copy",
		handler: ({ agent }) => ({ kind: "success", text: agent.session.id }),
	});
}
