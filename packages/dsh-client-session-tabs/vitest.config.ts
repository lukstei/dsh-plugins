import { defineConfig } from "vitest/config";
import {
	definePackageTestConfig,
	dshJsxRuntimePlugin,
} from "../../vitest.base.ts";

export default defineConfig(
	definePackageTestConfig({
		plugins: [dshJsxRuntimePlugin],
		resolve: {
			alias: [
				{
					// edge case: the package root resolves to an empty Host entry and the built `/client` bundle needs `window` at import; the exported client source does neither.
					find: /^@deepseek-ai\/dsh-client-ui-slots$/,
					replacement: "@deepseek-ai/dsh-client-ui-slots/src/client/index.ts",
				},
			],
		},
	}),
);
