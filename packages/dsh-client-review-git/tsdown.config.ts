import { decoratorPlugin } from "@deepseek-ai/dsh-typert-generator/tsdown";
import { paneCss } from "@lukstei/dsh-util/hack/pane-css-inline";
import { defineConfig } from "tsdown";
import {
	defineClientBundleConfig,
	HOST_DEPS,
} from "../../scripts/tsdown-client.ts";

const pluginId = "@lukstei/dsh-client-review-git";

export default defineConfig(
	defineClientBundleConfig({
		pluginId,
		clientEntry: "src/client/index.tsx",
		codeSplitting: false,
		clientPlugins: [paneCss],
		serverEntry: {
			entry: { host: "src/index.ts" },
			outDir: "dist",
			format: "esm",
			platform: "node",
			target: "es2022",
			dts: false,
			clean: false,
			deps: HOST_DEPS,
			outputOptions: { entryFileNames: "host.js" },
			plugins: [decoratorPlugin()],
		},
	}),
);
