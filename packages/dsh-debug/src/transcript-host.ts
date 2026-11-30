import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type {} from "@deepseek-ai/dsh-session-query";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "@deepseek-ai/dsh-typert-registry";
import { transcriptRemote } from "./transcript-remote.ts";

export function serializeEventsToJsonl(
	events: readonly SessionEvent[],
): string {
	return events.map((event) => `${JSON.stringify(event)}\n`).join("");
}

export class DebugTranscript extends TypertRemoteService {
	static inject = ["sessionQuery", "remoteAccess", "typert"] as const;

	constructor(ctx: Context) {
		super(ctx, "debugTranscript", { namespace: "debugTranscript" });
		ctx.effect(
			() =>
				ctx.typert.register({
					package: transcriptRemote.package,
					face: "host",
					schemas: [],
					model: { services: [], events: [], objects: [] },
					invocations: transcriptRemote.descriptors,
				}),
			"debug: transcript remote",
		);
	}

	@Remote({ resources: { session: (id: string) => SessionId(id) } })
	async read(id: string, signal: AbortSignal): Promise<string> {
		const resource = { kind: "session", id: SessionId(id) } as const;
		signal.throwIfAborted();
		if (!this.ctx.remoteAccess.allows(resource))
			throw new Error("Session access denied");
		const { events } = await this.ctx.sessionQuery.readSession(resource.id);
		signal.throwIfAborted();
		if (!this.ctx.remoteAccess.allows(resource))
			throw new Error("Session access denied");
		return serializeEventsToJsonl(events);
	}
}
