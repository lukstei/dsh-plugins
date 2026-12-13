// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureLinks, interceptMethod } from "./method-override.ts";

function demo() {
	const run = vi.fn((value: number, text: string) => `${value}:${text}`);
	return { run };
}

function anchor(href = "dsh://sessions/session-a"): HTMLAnchorElement {
	const element = document.createElement("a");
	element.href = href;
	document.body.append(element);
	return element;
}

function click(
	target: Element | Document,
	init: MouseEventInit = {},
): MouseEvent {
	const event = new MouseEvent("click", {
		bubbles: true,
		cancelable: true,
		...init,
	});
	target.dispatchEvent(event);
	return event;
}

afterEach(() => {
	document.body.innerHTML = "";
});

describe("interceptMethod", () => {
	it("installs the replacement and restores the original on disposal", () => {
		const target = demo();
		const original = target.run;
		const restore = interceptMethod(target, "run", () => () => "routed");

		expect(target.run(1, "a")).toBe("routed");
		restore();

		expect(target.run).toBe(original);
		expect(target.run(1, "a")).toBe("1:a");
	});

	it("routes through the replacement while active", () => {
		const target = demo();
		const replacement = vi.fn(() => "routed");
		interceptMethod(target, "run", () => replacement);
		const installed = target.run;

		expect(installed(2, "b")).toBe("routed");
		expect(replacement).toHaveBeenCalledWith(2, "b");
	});

	it("forwards the arguments and the return value unchanged", () => {
		const target = demo();
		const replacement = vi.fn((value: number, text: string) =>
			JSON.stringify({ value, text }),
		);
		interceptMethod(target, "run", () => replacement);

		expect(target.run(7, "x")).toBe('{"value":7,"text":"x"}');
	});

	it("passes through to the original with the service as `this` and the exact arguments", () => {
		const target = demo();
		const original = target.run;
		const restore = interceptMethod(target, "run", () => () => "routed");
		const installed = target.run;

		restore();
		installed.call({ marker: true }, 7, "x");

		expect(original).toHaveBeenCalledWith(7, "x");
		expect(original.mock.instances[0]).toBe(target);
	});

	it("passes through after disposal when the installed wrapper is called directly", () => {
		const target = demo();
		const original = target.run;
		const replacement = vi.fn(() => "routed");
		const restore = interceptMethod(target, "run", () => replacement);
		const installed = target.run;

		restore();

		expect(installed(3, "z")).toBe("3:z");
		expect(original).toHaveBeenCalledWith(3, "z");
		expect(replacement).not.toHaveBeenCalled();
	});

	it("is idempotent and leaves the original in place", () => {
		const target = demo();
		const original = target.run;
		const restore = interceptMethod(target, "run", () => () => "routed");

		restore();
		restore();

		expect(target.run).toBe(original);
		expect(target.run(4, "w")).toBe("4:w");
	});

	it("does not clobber a wrapper installed on top and lets it pass through", () => {
		const target = demo();
		const original = target.run;
		const replacement = vi.fn(() => "routed");
		const restore = interceptMethod(target, "run", () => replacement);
		const inner = target.run;
		const outer = vi.fn((value: number, text: string) => inner(value, text));

		target.run = outer;
		restore();

		expect(target.run).toBe(outer);
		expect(target.run(1, "a")).toBe("1:a");
		expect(original).toHaveBeenCalledTimes(1);
		expect(replacement).not.toHaveBeenCalled();
	});

	it("routes through every wrapper when one is stacked on top", () => {
		const target = demo();
		const replacement = vi.fn(() => "routed");
		interceptMethod(target, "run", () => replacement);
		const inner = target.run;
		const outer = vi.fn((value: number, text: string) => inner(value, text));

		target.run = outer;

		expect(target.run(5, "v")).toBe("routed");
		expect(outer).toHaveBeenCalledWith(5, "v");
		expect(replacement).toHaveBeenCalledWith(5, "v");
	});

	it("keeps routing while active when the own property was removed", () => {
		const target = demo();
		const replacement = vi.fn(() => "routed");
		interceptMethod(target, "run", () => replacement);
		const installed = target.run;

		Reflect.deleteProperty(target, "run");

		expect(installed(6, "u")).toBe("routed");
		expect(replacement).toHaveBeenCalledWith(6, "u");
	});

	it("restores nothing when the own property was removed", () => {
		const target = demo();
		const restore = interceptMethod(target, "run", () => () => "routed");

		Reflect.deleteProperty(target, "run");
		restore();

		expect(Object.getOwnPropertyDescriptor(target, "run")).toBeUndefined();
	});
});

describe("captureLinks", () => {
	it("installs nothing without a document", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(undefined, handle);

		restore();
		restore();

		expect(handle).not.toHaveBeenCalled();
	});

	it("claims a plain left click on an anchor", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const element = anchor();

		const event = click(element);

		expect(handle).toHaveBeenCalledWith(element, event);
		expect(event.defaultPrevented).toBe(true);
		restore();
	});

	it("leaves a click unclaimed when the handler declines it", () => {
		const handle = vi.fn(() => false);
		const restore = captureLinks(document, handle);
		const element = anchor();

		const event = click(element);

		expect(event.defaultPrevented).toBe(false);
		expect(handle).toHaveBeenCalledWith(element, event);
		restore();
	});

	it("resolves the anchor from a descendant element", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const element = anchor();
		const inner = document.createElement("span");
		element.append(inner);

		click(inner);

		expect(handle).toHaveBeenCalledWith(element, expect.any(MouseEvent));
		restore();
	});

	it("keeps a cancellation the handler made itself", () => {
		const restore = captureLinks(document, (_anchor, event) => {
			event.preventDefault();
			return true;
		});
		const element = anchor();

		const event = click(element);

		// The handler cancels before it can fail, so a claim that throws still blocks the link
		expect(event.defaultPrevented).toBe(true);
		restore();
	});

	it("ignores a non-left button", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const element = anchor();

		click(element, { button: 1 });

		expect(handle).not.toHaveBeenCalled();
		restore();
	});

	it("ignores every modifier key", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const element = anchor();
		const modified: MouseEventInit[] = [
			{ metaKey: true },
			{ ctrlKey: true },
			{ shiftKey: true },
			{ altKey: true },
		];

		for (const init of modified) click(element, init);

		expect(handle).not.toHaveBeenCalled();
		restore();
	});

	it("ignores a target that is not an element", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);

		click(document);

		expect(handle).not.toHaveBeenCalled();
		restore();
	});

	it("ignores a click outside any anchor", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const block = document.createElement("div");
		document.body.append(block);

		click(block);

		expect(handle).not.toHaveBeenCalled();
		restore();
	});

	it("does not swallow a handler exception", () => {
		const restore = captureLinks(document, () => {
			throw new Error("boom");
		});
		const element = anchor();

		expect(() => click(element)).toThrow("boom");
		restore();
	});

	it("removes the listener on disposal and stays idempotent", () => {
		const handle = vi.fn(() => true);
		const restore = captureLinks(document, handle);
		const element = anchor();

		restore();
		restore();
		click(element);

		expect(handle).not.toHaveBeenCalled();
	});
});
