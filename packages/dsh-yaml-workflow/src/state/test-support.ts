/**
 * PURPOSE: Single import point for state specs.
 * ALLOWED: sibling files of state/.
 * FORBIDDEN: Production use.
 */

import * as selectorsForTest from "./selectors.ts";

export * from "./events.ts";
export * from "./fold.ts";
export * from "./liveness.ts";
export * from "./reduce.ts";
export * from "./run-state.ts";
export { selectorsForTest };
