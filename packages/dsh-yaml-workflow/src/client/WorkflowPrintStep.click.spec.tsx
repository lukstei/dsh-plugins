// @vitest-environment happy-dom
import assert from "node:assert/strict";
import type { PropsRenderFactories } from "@deepseek-ai/dsh-client-ui-slots";
import { act, type ReactNode } from "react";
// @ts-expect-error react-dom lacks bundled type declarations in devDependencies
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkflowPrintStepView } from "./WorkflowPrintStep.tsx";

vi.mock("./WorkflowStyles.tsx", () => ({ WorkflowStyles: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("WorkflowPrintStepView clicks and quoting", () => {
	let host: HTMLDivElement;
	let root: Root | null = null;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.append(host);
	});

	afterEach(async () => {
		if (root !== null) {
			await act(async () => {
				root?.unmount();
			});
			root = null;
		}
		document.body.innerHTML = "";
		vi.restoreAllMocks();
	});

	async function mount(options: {
		readonly expanded: boolean;
		readonly overflowing: boolean;
		readonly body?: ReactNode;
	}): Promise<{
		onToggle: ReturnType<typeof vi.fn>;
		step: HTMLDivElement;
		content: HTMLDivElement;
		toggle: HTMLButtonElement | null;
	}> {
		const onToggle = vi.fn();
		const renderFactorySlot = (() => (
			<div data-markdown="">{options.body}</div>
		)) as PropsRenderFactories["renderFactorySlot"];
		root = createRoot(host);
		await act(async () => {
			root?.render(
				<WorkflowPrintStepView
					text={"line\n".repeat(8)}
					expanded={options.expanded}
					overflowing={options.overflowing}
					contentRef={() => {}}
					onToggle={onToggle}
					renderFactorySlot={renderFactorySlot}
				/>,
			);
		});
		const step = host.querySelector<HTMLDivElement>(".dsh-wf-print-step");
		const content = host.querySelector<HTMLDivElement>(".dsh-wf-print-content");
		assert(step);
		assert(content);
		return {
			onToggle,
			step,
			content,
			toggle: host.querySelector<HTMLButtonElement>(".dsh-wf-print-toggle"),
		};
	}

	async function click(element: Element): Promise<void> {
		await act(async () => {
			element.dispatchEvent(
				new MouseEvent("click", { bubbles: true, cancelable: true }),
			);
		});
	}

	it("marks only the content as a pathless Markdown quote source", async () => {
		const { step, content } = await mount({
			expanded: false,
			overflowing: true,
		});
		expect(content.getAttribute("data-quote")).toBe("markdown");
		expect(content.getAttribute("data-text-interaction-source")).toBe("");
		expect(step.getAttribute("data-quote")).toBeNull();
		expect(step.getAttribute("data-text-interaction-source")).toBeNull();
	});

	it("expands a collapsed overflowing output on a body click", async () => {
		const { content, onToggle } = await mount({
			expanded: false,
			overflowing: true,
		});
		await click(content);
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("ignores body clicks on a short output", async () => {
		const { content, onToggle } = await mount({
			expanded: false,
			overflowing: false,
		});
		await click(content);
		expect(onToggle).not.toHaveBeenCalled();
	});

	it("collapses an expanded output only through the toggle button", async () => {
		const { content, toggle, onToggle } = await mount({
			expanded: true,
			overflowing: true,
		});
		assert(toggle);
		expect(toggle.textContent).toBe("Show less");
		await click(content);
		expect(onToggle).not.toHaveBeenCalled();
		await click(toggle);
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("expands a collapsed output through the Show more button", async () => {
		const { toggle, onToggle } = await mount({
			expanded: false,
			overflowing: true,
		});
		assert(toggle);
		expect(toggle.textContent).toBe("Show more");
		await click(toggle);
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("ignores clicks on links inside a collapsed output", async () => {
		const { content, onToggle } = await mount({
			expanded: false,
			overflowing: true,
			body: <a href="#reference">reference</a>,
		});
		const link = content.querySelector("a");
		assert(link);
		await click(link);
		expect(onToggle).not.toHaveBeenCalled();
		await click(content);
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("ignores a click that ends a selection inside the output", async () => {
		const { step, content, onToggle } = await mount({
			expanded: false,
			overflowing: true,
			body: "Selectable output",
		});
		// happy-dom's Selection.containsNode misreports containment, so stub only the browser API.
		const containsNode = vi.fn(() => true);
		vi.spyOn(document, "getSelection").mockReturnValue({
			isCollapsed: false,
			containsNode,
		} as unknown as Selection);
		await click(content);
		expect(containsNode).toHaveBeenCalledWith(step, true);
		expect(onToggle).not.toHaveBeenCalled();
	});
});
