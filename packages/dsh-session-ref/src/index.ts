/** Host plugin entrypoint for session reference links. */
import type { Context } from "@deepseek-ai/cordis";
import { SessionRefService } from "./host-service.ts";

export const name = "dsh-session-ref";

/** Mount the session reference Remote service. */
export function apply(ctx: Context): void {
	ctx.plugin(SessionRefService);
}

export { SessionRefService } from "./host-service.ts";
