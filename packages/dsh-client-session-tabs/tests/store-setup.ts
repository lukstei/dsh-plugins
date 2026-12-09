import type {
	ISessions,
	SessionReference,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { vi } from "vitest";
import { sessionTabsStore } from "../src/client/session-tabs-store.ts";

/**
 * Purpose: Show `id` for tests that drive overlays through the store directly.
 * Contract:
 * - Inputs: the session id the rendered pane belongs to.
 * - Outputs: the store has that session selected with a stub controller behind it.
 */
export function showSessionForTest(id: SessionId): void {
	const sessions = {
		retain: vi.fn(() => ({ release: vi.fn() }) as unknown as SessionReference),
		list: {
			getSnapshot: () => ({
				phase: "ready",
				ids: [id],
				byId: { [id]: { id } },
			}),
		},
	} as unknown as ISessions;
	sessionTabsStore.setCallbacks(
		vi.fn(),
		vi.fn(),
		() => sessions,
		() => "session-tabs",
	);
	sessionTabsStore.select(id);
}
