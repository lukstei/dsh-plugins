/**
 * @dsh-hack H-B2-9-pane-css-inline
 * @kind capability-gap
 * @env build
 * @layer core
 * @detect manual
 * @gap upstream's tsdown client preset is unpublished: its `.module.css` handling exists, but a third-party build cannot import it
 * @breaks if the CSS-module import convention or the `cssText` / class-map export names change
 * @removal-trigger upstream publishes the client preset together with its platform module list
 *
 * Build plugin that compiles `src/client/GitDiffPane.module.css` into the JavaScript a
 * client bundle can import: the scoped stylesheet text plus the local-to-scoped class
 * map. It exists because a DSH client loads one plugin script, so the CSS cannot travel
 * as a separate asset. It runs only inside a bundler: no host or client runtime imports
 * it, and the bundler owns the watch state it declares.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { transform } from "lightningcss";

const file = fileURLToPath(
	new URL("../client/GitDiffPane.module.css", import.meta.url),
);
const moduleId = "\0git-diff-pane-css";

// edge case: DSH loads one plugin script, so scoped CSS must travel inside that script.
/**
 * Vite plugin that inlines the pane stylesheet.
 *
 * `resolveId` only claims the `GitDiffPane.module.css` subpath and `load` only answers
 * its own virtual id, so the plugin cannot capture another CSS module. The generated
 * module exports `cssText` and the scoped class names as its default export; if
 * `lightningcss` stops returning `exports`, the assertion fails the build instead of
 * emitting a stylesheet whose class names do not match the components.
 */
export const paneCss = {
	name: "git-diff-pane-css",
	resolveId(source: string) {
		if (source.endsWith("/GitDiffPane.module.css")) return moduleId;
	},
	load(this: { addWatchFile(path: string): void }, id: string) {
		if (id !== moduleId) return;
		this.addWatchFile(file);
		const result = transform({
			filename: "GitDiffPane.module.css",
			code: readFileSync(file),
			cssModules: true,
		});
		assert(result.exports, "CSS Modules must export scoped class names");
		const classes = Object.fromEntries(
			Object.entries(result.exports).map(([key, value]) => [key, value.name]),
		);
		return `export const cssText = ${JSON.stringify(result.code.toString())}; export default ${JSON.stringify(classes)};`;
	},
};
