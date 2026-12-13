// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionActivityDot } from "./SessionActivityDot.tsx";
import type { SessionActivityState } from "./session-activity.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("SessionActivityDot", () => {
	let host: HTMLDivElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
	});

	afterEach(() => {
		document.body.innerHTML = "";
	});

	async function render(state: SessionActivityState): Promise<Element> {
		const root = createRoot(host);
		await act(async () => {
			root.render(<SessionActivityDot state={state} />);
		});
		const dot = host.querySelector(".dsh-activity-dot");
		if (dot === null) throw new Error("missing the activity dot");
		act(() => root.unmount());
		return dot;
	}

	it("paints the requested state and stays hidden from assistive technology", async () => {
		for (const state of [
			"todo",
			"active",
			"review",
			"done",
			"alert",
		] as const) {
			const dot = await render(state);
			expect(dot.className).toBe(`dsh-activity-dot is-${state}`);
			expect(dot.getAttribute("aria-hidden")).toBe("true");
		}
	});
});
