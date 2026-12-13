// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearConversationDraft,
	hasConversationDraft,
	readConversationDraft,
	writeConversationDraft,
} from "./conversation-draft.ts";

const SESSION = "session-demo";
const KEY = `dsh.conversation.${SESSION}`;

afterEach(() => {
	localStorage.clear();
	vi.restoreAllMocks();
});

describe("readConversationDraft", () => {
	it("reads the observed string draft shape", () => {
		localStorage.setItem(
			KEY,
			JSON.stringify({ draft: "prepared prompt", view: null }),
		);
		expect(readConversationDraft(localStorage, SESSION)).toBe(
			"prepared prompt",
		);
	});

	it("reads the observed `draft.text` shape", () => {
		localStorage.setItem(
			KEY,
			JSON.stringify({ draft: { text: "prepared prompt" } }),
		);
		expect(readConversationDraft(localStorage, SESSION)).toBe(
			"prepared prompt",
		);
	});

	it("treats every unreadable or unexpected value as no draft", () => {
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
		localStorage.setItem(KEY, "not json");
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
		localStorage.setItem(KEY, JSON.stringify(null));
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
		localStorage.setItem(KEY, JSON.stringify({ other: true }));
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
		localStorage.setItem(KEY, JSON.stringify({ draft: 7 }));
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
		localStorage.setItem(KEY, JSON.stringify({ draft: { text: 7 } }));
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
	});

	it("does not throw when the storage read fails", () => {
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("denied");
		});
		expect(readConversationDraft(localStorage, SESSION)).toBeUndefined();
	});
});

describe("hasConversationDraft", () => {
	it("reports a truthy stored draft and no draft for an empty or missing one", () => {
		expect(hasConversationDraft(localStorage, SESSION)).toBe(false);
		localStorage.setItem(KEY, JSON.stringify({ draft: "" }));
		expect(hasConversationDraft(localStorage, SESSION)).toBe(false);
		localStorage.setItem(KEY, JSON.stringify({ draft: "seed" }));
		expect(hasConversationDraft(localStorage, SESSION)).toBe(true);
		localStorage.setItem(KEY, JSON.stringify({ draft: { text: "seed" } }));
		expect(hasConversationDraft(localStorage, SESSION)).toBe(true);
		localStorage.setItem(KEY, "not json");
		expect(hasConversationDraft(localStorage, SESSION)).toBe(false);
	});
});

describe("writeConversationDraft", () => {
	it("writes the seed record the conversation store expects", () => {
		writeConversationDraft(localStorage, SESSION, "prepared prompt");
		expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({
			draft: "prepared prompt",
			view: null,
			viewRequest: null,
		});
	});

	it("does not throw when the storage write fails", () => {
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("quota");
		});
		expect(() =>
			writeConversationDraft(localStorage, SESSION, "seed"),
		).not.toThrow();
	});
});

describe("clearConversationDraft", () => {
	it("empties the draft and keeps the record's other fields", () => {
		localStorage.setItem(
			KEY,
			JSON.stringify({ draft: "sent", view: "v", viewRequest: "r" }),
		);
		clearConversationDraft(localStorage, SESSION);
		expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({
			draft: "",
			view: "v",
			viewRequest: "r",
		});
	});

	it("leaves a missing or unreadable record untouched", () => {
		clearConversationDraft(localStorage, SESSION);
		expect(localStorage.getItem(KEY)).toBeNull();
		localStorage.setItem(KEY, "not json");
		clearConversationDraft(localStorage, SESSION);
		expect(localStorage.getItem(KEY)).toBe("not json");
	});

	it("does not throw when the storage write fails", () => {
		localStorage.setItem(KEY, JSON.stringify({ draft: "sent" }));
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("quota");
		});
		expect(() => clearConversationDraft(localStorage, SESSION)).not.toThrow();
	});
});
