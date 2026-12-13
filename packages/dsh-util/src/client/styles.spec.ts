// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { installStyles } from "./styles.ts";

const sheet = ".x { color: red; }";

afterEach(() => {
	for (const element of document.head.querySelectorAll("style[data-plugin]")) {
		element.remove();
	}
});

describe("installStyles", () => {
	it("appends one tagged style element and removes it again", () => {
		const remove = installStyles(sheet, "test-plugin");
		const element = document.head.querySelector(
			"style[data-plugin='test-plugin']",
		);
		expect(element?.textContent).toBe(sheet);
		remove();
		expect(
			document.head.querySelector("style[data-plugin='test-plugin']"),
		).toBeNull();
	});

	it("keeps two plugins' sheets apart", () => {
		const removeA = installStyles(sheet, "a");
		const removeB = installStyles("", "b");
		expect(document.head.querySelectorAll("style[data-plugin]").length).toBe(2);
		removeA();
		removeB();
		expect(document.head.querySelectorAll("style[data-plugin]").length).toBe(0);
	});

	it("is a no-op without a document", () => {
		const saved = globalThis.document;
		delete (globalThis as { document?: Document }).document;
		try {
			const remove = installStyles(sheet, "test-plugin");
			expect(typeof remove).toBe("function");
			expect(() => remove()).not.toThrow();
		} finally {
			Object.defineProperty(globalThis, "document", {
				value: saved,
				configurable: true,
			});
		}
	});
});
