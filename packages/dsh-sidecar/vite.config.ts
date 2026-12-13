import { fileURLToPath } from "node:url";

export default {
	resolve: {
		alias: {
			// edge case: aliases match by prefix, so the `/client` subpath must come before the root.
			react: fileURLToPath(new URL("./node_modules/react", import.meta.url)),
			"react-dom": fileURLToPath(
				new URL("./node_modules/react-dom", import.meta.url),
			),
		},
		dedupe: ["react", "react-dom"],
	},
};
