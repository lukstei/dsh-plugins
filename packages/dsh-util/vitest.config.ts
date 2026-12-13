import { defineConfig } from "vitest/config";
import { definePackageTestConfig } from "../../vitest.base.ts";
import { paneCss } from "./src/hack/pane-css-inline.ts";

/**
 * Coverage globs are independent threshold groups, not overrides: Vitest builds one
 * coverage map per glob and checks each one, so a file matched by two globs must pass
 * both. Measured with an impossible threshold per group, in both key orders: only the
 * files matched by that group failed, and `!src/client/**` selected exactly the
 * non-client `src` modules (including `src/hack/` and its build plugin). Non-client code
 * is therefore expressed by negation instead of relying on glob order; `scripts/**`
 * overlaps the negated group and repeats the same 100% bar, so the overlap is harmless.
 */
export default defineConfig(
	definePackageTestConfig({
		plugins: [{ ...paneCss, enforce: "pre" }],
		test: {
			testTimeout: 15000,
			exclude: ["node_modules/**"],
			coverage: {
				provider: "v8",
				include: ["src/**/*.ts", "src/**/*.tsx", "scripts/**/*.ts"],
				// Reasons for every exclusion: packages/dsh-util/AGENTS.md → Coverage.
				exclude: [
					"src/**/*.spec.ts",
					"src/**/*.spec.tsx",
					"src/**/*.test.ts",
					"src/**/*.test.tsx",
					"scripts/**/*.spec.ts",
					"scripts/**/*.test.ts",
					"src/types.ts",
					"src/**/*.d.ts",
				],
				thresholds: {
					"!src/client/**": {
						lines: 100,
						statements: 100,
						functions: 100,
						branches: 100,
						perFile: true,
					},
					"scripts/**": {
						lines: 100,
						statements: 100,
						functions: 100,
						branches: 100,
						perFile: true,
					},
					"src/client/**": {
						lines: 90,
						statements: 90,
						functions: 90,
						branches: 85,
						perFile: true,
					},
				},
			},
		},
	}),
);
