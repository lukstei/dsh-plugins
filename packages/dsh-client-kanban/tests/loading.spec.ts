// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { KanbanLoading } from "../src/client/KanbanLoading.tsx";

vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
	StateDot: () => null,
}));

test("adds the slow note only after the wait gets long", async () => {
	vi.useFakeTimers();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const container = document.createElement("div");
	const root = createRoot(container);
	act(() =>
		root.render(
			createElement(KanbanLoading, { label: "Searching…", slowNote: " Slow." }),
		),
	);
	await act(() => vi.advanceTimersByTimeAsync(1499));
	expect(container.textContent).toBe("Searching…");
	await act(() => vi.advanceTimersByTimeAsync(1));
	expect(container.textContent).toBe("Searching… Slow.");
	act(() => root.unmount());
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
