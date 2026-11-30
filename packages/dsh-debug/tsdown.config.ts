import { fileURLToPath } from "node:url";
import { defineConfig } from "tsdown";
import ts from "typescript-transpile";
import { defineClientBundleConfig } from "../../scripts/tsdown-client.ts";

const configs = defineClientBundleConfig({ pluginId: "@lukstei/dsh-debug" });
const [host] = configs;
const servicePath = fileURLToPath(
	new URL("./src/transcript-host.ts", import.meta.url),
);

host.plugins = [
	{
		name: "debug-host-decorators",
		transform: {
			order: "pre",
			handler(code: string, id: string) {
				if (id !== servicePath) return;
				return ts.transpileModule(code, {
					fileName: id,
					compilerOptions: {
						target: ts.ScriptTarget.ES2022,
						module: ts.ModuleKind.ESNext,
					},
				}).outputText;
			},
		},
	},
];

export default defineConfig(configs);
