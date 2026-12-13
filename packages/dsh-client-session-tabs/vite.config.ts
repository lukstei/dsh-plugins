// Mirrors packages/dsh-client-kanban/vite.config.ts without the React aliases; keep the aliases in sync.
// edge case: aliases match by prefix, so the `/client` subpath must come before the root.
export default {
	resolve: {
		alias: {},
		dedupe: ["react", "react-dom"],
	},
};
