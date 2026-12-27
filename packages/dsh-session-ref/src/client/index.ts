/** Client plugin entrypoint for `dsh://ref` session reference links. */
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type { UiConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { ISessionTabs } from "@lukstei/dsh-client-session-tabs/client-contract";
import { clientSessionService } from "@lukstei/dsh-util/hack/client-sessions";
import { sessionRefRemote } from "../remote.ts";
import { SessionRefNavigator } from "./navigator.ts";
import { registerSessionRefStyles } from "./styles.ts";

export const name = "dsh-session-ref";
export const inject = ["sessions", "remote", "uiConversation"] as const;

declare module "@deepseek-ai/dsh-api-session-controller/client" {
	interface SessionReferenceSourceMap {
		"dsh-session-ref": unknown;
	}
}

/**
 * Mount the Remote contract, reference link interception, match bar and styles.
 * The optional Session Tabs service enables opening handoff parents in subwindows.
 */
export async function apply(ctx: ClientContext): Promise<void> {
	const disposeRemote = await ctx.remote.$mount(sessionRefRemote);
	ctx.effect(() => disposeRemote, "session-ref: remote");
	const sessions = clientSessionService<ISessions>(ctx.sessions, [
		"retain",
		"binding",
	]);
	const uiConversation: UiConversation = ctx.uiConversation;
	let sessionTabs: ISessionTabs | undefined;
	ctx.plugin({
		inject: ["sessionTabs"],
		apply(tabsCtx) {
			const tabs = tabsCtx.sessionTabs;
			sessionTabs = tabs;
			tabsCtx.effect(
				() => () => {
					if (sessionTabs === tabs) sessionTabs = undefined;
				},
				"session-ref: session tabs",
			);
		},
	});
	ctx.effect(
		() => registerSessionRefStyles("dsh-session-ref"),
		"session-ref: styles",
	);
	ctx.plugin({
		inject: ["remote", "remote:sessionRef"],
		apply(refCtx) {
			const remoteRef = refCtx.remote.sessionRef;
			const navigator = new SessionRefNavigator({
				sessions,
				uiConversation,
				tabs: () => sessionTabs,
				resolve: (request, signal) => remoteRef.resolve(request, signal),
			});
			refCtx.effect(() => navigator.install(), "session-ref: reference links");
		},
	});
}
