import { Button, Tooltip } from "@deepseek-ai/dsh-client-ui-primitives";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import type {} from "@lukstei/dsh-client-session-tabs/client-contract";
import { createElement } from "react";
import type {} from "../launch.ts";

const LABEL = "Open parent session in a window";

/** Up arrow as tall as a capital letter; DSH has no plain one. */
function ArrowUpIcon() {
	return createElement(
		"svg",
		{
			width: 14,
			height: 14,
			viewBox: "0 0 14 14",
			fill: "none",
			stroke: "currentColor",
			strokeLinecap: "round",
			strokeLinejoin: "round",
			"aria-hidden": true,
		},
		createElement("path", { d: "M7 11.5v-9M3.5 6 7 2.5 10.5 6" }),
	);
}

/**
 * Title button that opens this session's handoff parent in a window, so clicks in
 * the top window walk up the chain and closing walks back.
 */
export function ParentButton({
	sessionId,
	useSessions,
	openSession,
}: Pick<
	PropsRuntime<"sessionTabs.title.prefix">,
	"sessionId" | "useSessions" | "openSession"
>) {
	const parent = useSessions((state) => {
		const summary = state.byId[sessionId];
		if (summary === undefined || summary.projectionValues === undefined)
			return undefined;
		const id = summary.projectionValues.handoffParent;
		// edge case: a deleted parent cannot be opened
		if (id === undefined || id === null || state.byId[id] === undefined)
			return undefined;
		return id;
	});
	if (parent === undefined) return null;
	return createElement(Tooltip, {
		label: LABEL,
		portal: true,
		// biome-ignore lint/correctness/noChildrenProp: Tooltip types `children` as a required prop, which createElement's 3rd argument does not satisfy
		children: createElement(Button, {
			variant: "ghost",
			size: "sm",
			className: "dsh-tabs-icon-btn dsh-pin",
			"aria-label": LABEL,
			icon: createElement(ArrowUpIcon),
			onClick: () => openSession(parent),
		}),
	});
}
