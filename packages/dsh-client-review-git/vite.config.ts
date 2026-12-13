import { paneCss } from "@lukstei/dsh-util/hack/pane-css-inline";

export default {
	plugins: [{ ...paneCss, enforce: "pre" as const }],
};
