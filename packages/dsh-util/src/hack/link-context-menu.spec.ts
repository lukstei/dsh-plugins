// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureLinkContextMenus } from "./link-context-menu.ts";

function anchor(href: string): HTMLAnchorElement {
	const element = document.createElement("a");
	element.href = href;
	document.body.append(element);
	return element;
}

function menu(target: EventTarget): MouseEvent {
	const event = new MouseEvent("contextmenu", {
		bubbles: true,
		cancelable: true,
	});
	target.dispatchEvent(event);
	return event;
}

afterEach(() => {
	document.body.innerHTML = "";
});

describe("captureLinkContextMenus", () => {
	it("keeps the native menu on HTTP(S) anchors when the caller claims it", () => {
		const triggered = vi.fn((event: Event) => event.preventDefault());
		for (const href of ["http://example.test/", "https://example.test/path"]) {
			const element = anchor(href);
			// Upstream's bubble-phase trigger cancels the native menu and opens the DSH menu.
			element.addEventListener("contextmenu", triggered);
			const keepNative = vi.fn(() => true);
			const restore = captureLinkContextMenus(document, keepNative);

			const event = menu(element);

			expect(keepNative).toHaveBeenCalledWith(element);
			expect(triggered).not.toHaveBeenCalled();
			expect(event.defaultPrevented).toBe(false);
			restore();
			triggered.mockClear();
		}
	});

	it("leaves the gesture to the upstream trigger when keepNative declines", () => {
		const triggered = vi.fn((event: Event) => event.preventDefault());
		const element = anchor("https://example.test/path");
		element.addEventListener("contextmenu", triggered);
		const keepNative = vi.fn(() => false);
		const restore = captureLinkContextMenus(document, keepNative);

		const event = menu(element);

		expect(keepNative).toHaveBeenCalledWith(element);
		expect(triggered).toHaveBeenCalledTimes(1);
		expect(event.defaultPrevented).toBe(true);
		restore();
	});

	it("resolves the anchor from a descendant element", () => {
		const element = anchor("https://example.test/path");
		const inner = document.createElement("span");
		element.append(inner);
		const keepNative = vi.fn(() => true);
		const restore = captureLinkContextMenus(document, keepNative);

		const event = menu(inner);

		expect(keepNative).toHaveBeenCalledWith(element);
		expect(event.defaultPrevented).toBe(false);
		restore();
	});

	it("ignores non-HTTP(S) anchors", () => {
		const triggered = vi.fn((event: Event) => event.preventDefault());
		const element = anchor("mailto:owner@example.test");
		element.addEventListener("contextmenu", triggered);
		const keepNative = vi.fn(() => true);
		const restore = captureLinkContextMenus(document, keepNative);

		const event = menu(element);

		expect(keepNative).not.toHaveBeenCalled();
		expect(triggered).toHaveBeenCalledTimes(1);
		expect(event.defaultPrevented).toBe(true);
		restore();
	});

	it("ignores targets outside anchors and non-element targets", () => {
		const keepNative = vi.fn(() => true);
		const restore = captureLinkContextMenus(document, keepNative);
		const bubbled = vi.fn();
		document.addEventListener("contextmenu", bubbled);

		menu(document.body);
		menu(document);

		expect(keepNative).not.toHaveBeenCalled();
		expect(bubbled).toHaveBeenCalledTimes(2);
		document.removeEventListener("contextmenu", bubbled);
		restore();
	});

	it("installs nothing without a document and restores idempotently", () => {
		const keepNative = vi.fn(() => true);
		captureLinkContextMenus(undefined, keepNative)();

		const restore = captureLinkContextMenus(document, keepNative);
		restore();
		restore();
		menu(anchor("https://example.test/path"));

		expect(keepNative).not.toHaveBeenCalled();
	});
});
