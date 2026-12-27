// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { alternateSlots } from "../src/client/colors.ts";
import { advance, isHotkey } from "../src/client/keys.ts";
import { labeledTargets } from "../src/client/labels.ts";
import type { HintTarget } from "../src/client/targets.ts";
import {
	collectTargets,
	isStepSelection,
	lineBoxes,
	lineOffsets,
	sentenceOffsets,
} from "../src/client/targets.ts";

function target(key: string, text = key): HintTarget {
	return {
		text,
		range: null as unknown as Range,
		source: null as unknown as Element,
		key,
	};
}

function labelsFor(
	keys: string[],
	previous = new Map<string, string>(),
	seed = 1,
) {
	return labeledTargets(
		keys.map((k) => target(k)),
		previous,
		seed,
	);
}

function prefixFree(labels: Iterable<string>) {
	const list = [...labels];
	expect(new Set(list).size).toBe(list.length);
	for (const a of list)
		for (const b of list) if (a !== b) expect(b.startsWith(a)).toBe(false);
}

test("labels are prefix-free and unique", () => {
	for (const n of [1, 5, 26, 27, 100, 150]) {
		const labels = labelsFor(Array.from({ length: n }, (_, i) => `k${i}`));
		expect(labels.size).toBe(n);
		prefixFree(labels.values());
	}
});

test("same seed gives the same labels, another seed a different order", () => {
	const keys = Array.from({ length: 100 }, (_, i) => `k${i}`);
	expect(labelsFor(keys, new Map(), 42)).toEqual(
		labelsFor(keys, new Map(), 42),
	);
	expect(labelsFor(keys, new Map(), 42)).not.toEqual(
		labelsFor(keys, new Map(), 43),
	);
});

test("a key labelled before keeps its label when the scan changes", () => {
	const first = labelsFor(["a", "b", "c"]);
	// Scrolled one sentence up: the leading target drops out, a new one appears at the end.
	const second = labelsFor(["b", "c", "d"], first);
	expect(second.get("b")).toBe(first.get("b"));
	expect(second.get("c")).toBe(first.get("c"));
	prefixFree(second.values());
});

test("the same sentence in another step gets its own label", () => {
	// Same text, different flow keys: the context differs, so the labels must too.
	const labels = labelsFor(["n1\u00000", "n2\u00000"]);
	expect(labels.size).toBe(2);
	expect(new Set(labels.values()).size).toBe(2);
});

test("labels stay unique and prefix-free as the scan grows and shrinks", () => {
	let previous = new Map<string, string>();
	for (const n of [10, 30, 12, 60, 5, 27]) {
		previous = labelsFor(
			Array.from({ length: n }, (_, i) => `k${i}`),
			previous,
		);
		expect(previous.size).toBe(n);
		prefixFree(previous.values());
	}
});

test("colours alternate, anchored on a target that is still on screen", () => {
	expect(alternateSlots(["a", "b", "c"], new Map())).toEqual([0, 1, 0]);
	// Scrolled one target up: the survivors keep their slots, the new tail flips on.
	expect(
		alternateSlots(
			["b", "c", "d"],
			new Map([
				["a", 0],
				["b", 1],
				["c", 0],
			]),
		),
	).toEqual([1, 0, 1]);
	// A target that appears above the anchor re-anchors, so the one below it flips.
	expect(
		alternateSlots(
			["a", "x", "b"],
			new Map([
				["a", 0],
				["b", 1],
			]),
		),
	).toEqual([0, 1, 0]);
});

test("sentence offsets trim whitespace", () => {
	const text = "First one.  Second one! Third?";
	expect(sentenceOffsets(text).map(([s, e]) => text.slice(s, e))).toEqual([
		"First one.",
		"Second one!",
		"Third?",
	]);
});

test("code lines are trimmed and empty ones dropped", () => {
	const text = "\n  const a = 1;\n\n\treturn a;  \n";
	expect(lineOffsets(text).map(([s, e]) => text.slice(s, e))).toEqual([
		"const a = 1;",
		"return a;",
	]);
});

function sentences(text: string) {
	return sentenceOffsets(text).map(([start, end]) => text.slice(start, end));
}

test("a leading list marker stays with the sentence it numbers", () => {
	expect(sentences("1. First item. Second sentence.")).toEqual([
		"1. First item.",
		"Second sentence.",
	]);
	expect(sentences("I. Introduction. Body.")).toEqual([
		"I. Introduction.",
		"Body.",
	]);
	expect(sentences("2024. A year.")).toEqual(["2024. A year."]);
	// edge case: a sentence that merely ends with a number is not a marker
	expect(sentences("The answer is 42. Then stop.")).toEqual([
		"The answer is 42.",
		"Then stop.",
	]);
	// a marker after the first fragment of a block keeps its sentence too
	expect(sentences("Do this first. 2. Do that. Then done.")).toEqual([
		"Do this first.",
		"2. Do that.",
		"Then done.",
	]);
	expect(sentences("Two steps: 1. Do this. 2. Do that.")).toEqual([
		"Two steps: 1.",
		"Do this.",
		"2. Do that.",
	]);
});

test("key transitions", () => {
	const labels = ["a", "sa", "sb"];
	expect(advance("", "a", labels)).toEqual({ kind: "picked", index: 0 });
	expect(advance("", "s", labels)).toEqual({ kind: "typed", typed: "s" });
	expect(advance("s", "b", labels)).toEqual({ kind: "picked", index: 2 });
	expect(advance("s", "Backspace", labels)).toEqual({
		kind: "typed",
		typed: "",
	});
	expect(advance("", "z", labels)).toEqual({ kind: "exit" });
	expect(advance("", "ArrowDown", labels)).toEqual({ kind: "exit" });
	expect(advance("", "Escape", labels)).toEqual({ kind: "exit" });
	expect(advance("", "Tab", labels)).toEqual({ kind: "toggle" });
});

test("hotkey is F4", () => {
	expect(isHotkey({ key: "F4" })).toBe(true);
	expect(isHotkey({ key: "F3" })).toBe(false);
	expect(isHotkey({ key: "<" })).toBe(false);
});

// Bounding boxes are stubbed: happy-dom has no layout.
function rect(top: number): DOMRect {
	return {
		left: 40,
		top,
		width: 100,
		height: 16,
		right: 140,
		bottom: top + 16,
	} as DOMRect;
}

function fixture(html: string) {
	document.body.innerHTML = html;
	for (const el of document.querySelectorAll("*")) {
		el.getBoundingClientRect = () => rect(10);
	}
	Range.prototype.getClientRects = () => [rect(10)] as unknown as DOMRectList;
	// Everything is "on top" at the stubbed point: the last paragraph wins.
	document.elementFromPoint = () =>
		[...document.querySelectorAll("p")].at(-1) ?? null;
}

const STEP = 'data-chat-flow-kind="assistant-step"';

test("only agent text is quotable, reasoning inside a step is skipped", () => {
	fixture(`
		<div data-chat-flow-kind="user"><p>User says hi.</p></div>
		<div ${STEP}>
			<div data-variant="think"><p>Thinking.</p></div>
			<p>Agent answer.<button>Copy</button></p>
		</div>`);
	const texts = collectTargets(document, "sentence", 800).map((t) => t.text);
	expect(texts).toEqual(["Agent answer."]);
});

test("only the scope root's conversation is scanned", () => {
	fixture(`
		<section id="left"><div ${STEP}><p>Left text.</p></div></section>
		<section id="right"><div ${STEP}><p>Right text.</p></div></section>`);
	const right = document.querySelector("#right") as Element;
	const texts = collectTargets(right, "sentence", 800).map((t) => t.text);
	expect(texts).toEqual(["Right text."]);
});

test("bare reasoning text inside a step is skipped", () => {
	fixture(
		`<div ${STEP}><div data-variant="think">Thinking.</div>Answer.</div>`,
	);
	document.elementFromPoint = () => document.querySelector("div");
	const texts = collectTargets(document, "sentence", 800).map((t) => t.text);
	expect(texts).toEqual(["Answer."]);
});

test("a session window's steps belong to its own conversation only", () => {
	fixture(
		`<div data-conversation-content id="outer"><div data-conversation-content id="inner"><div ${STEP}><p>Inside.</p></div></div></div>`,
	);
	const range = document.createRange();
	range.selectNodeContents(document.querySelector("p") as Element);
	expect(isStepSelection(range, document.querySelector("#inner"))).toBe(true);
	expect(isStepSelection(range, document.querySelector("#outer"))).toBe(false);
});

test("code and diff views give one verbatim target per row in both granularities", () => {
	fixture(
		`<div data-quote="diff" data-quote-path="a.ts"><pre><code><span class="line">@@ -1 +1 @@</span><span class="line"> </span><span class="line">+</span><span class="line">-  </span><span class="line">+  const a = 1. Two.</span></code></pre></div>`,
	);
	for (const granularity of ["sentence", "block"] as const) {
		document.elementFromPoint = () => document.querySelector("[data-quote]");
		// hunk headers are not file content
		expect(targetTexts(granularity)).toEqual(["+  const a = 1. Two."]);
	}
});

test("a rendered markdown file splits like agent text", () => {
	fixture(
		`<div data-quote="markdown" data-quote-path="README.md"><p>One. Two.</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["One.", "Two."]);
});

test("a pathless markdown quote source splits like agent text", () => {
	fixture(`<div data-quote="markdown"><p>One. Two.</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["One.", "Two."]);
});

test("a file mention inside the workspace is quoted relative", () => {
	fixture(
		`<div ${STEP}><p>See <button type="button" title="/w/src/a.ts">a.ts</button>.</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(
		collectTargets(document, "sentence", 800, "/w").map((t) => t.text),
	).toEqual(["See [a.ts](src/a.ts)."]);
});

test("text under another element is dropped", () => {
	fixture(`<div ${STEP}><p>Covered.</p></div>`);
	document.elementFromPoint = () => document.body;
	expect(collectTargets(document, "sentence", 800)).toEqual([]);
});

test("list items with nested lists keep their own sentences once", () => {
	fixture(
		`<div ${STEP}><ul><li>Blocked: first. Second.<ul><li>Nested one.</li></ul></li></ul></div>`,
	);
	document.elementFromPoint = () => document.querySelector("li");
	const texts = collectTargets(document, "sentence", 800).map((t) => t.text);
	expect(texts).toEqual(["Blocked: first.", "Second.", "Nested one."]);
});

test("line boxes merge chips on one line and keep wrapped lines apart", () => {
	const box = (left: number, top: number, right: number, bottom: number) => ({
		left,
		top,
		right,
		bottom,
	});
	expect(
		lineBoxes([
			box(10, 0, 50, 16),
			box(60, 1, 90, 15),
			box(52, 0, 58, 16),
			box(10, 20, 40, 36),
		]),
	).toEqual([box(10, 0, 90, 16), box(10, 20, 40, 36)]);
});

test("paragraphs of one step get distinct labels", () => {
	fixture(`<div ${STEP} data-chat-flow-key="n1">
		<p>First para. Second sentence.</p><p>Other para. More here.</p><ul><li>Item one.</li><li>Item two.</li></ul></div>`);
	document.elementFromPoint = () => document.querySelector("div");
	const targets = collectTargets(document, "sentence", 800);
	expect(targets.length).toBe(6);
	const labels = labeledTargets(targets, new Map(), 1);
	expect(labels.size).toBe(6);
	prefixFree(labels.values());
});

test("file rows keep their keys when text appears earlier on the page", () => {
	fixture(
		`<main><div data-quote="code" data-quote-path="a.ts"><span class="line">a</span></div><div data-quote="markdown" data-quote-path="b.md"><p>B.</p></div></main>`,
	);
	document.elementFromPoint = (() => {
		let call = 0;
		const sources = () => [...document.querySelectorAll("[data-quote]")];
		return () => sources()[call++ % 2];
	})();
	const keys = () =>
		collectTargets(
			document.querySelector("main") as Element,
			"sentence",
			800,
		).map((t) => t.key);
	const before = keys();
	const step = document.createElement("div");
	step.setAttribute("data-chat-flow-kind", "assistant-step");
	document.querySelector("main")?.prepend(step);
	step.getBoundingClientRect = () => rect(10);
	expect(before).toHaveLength(2);
	expect(keys()).toEqual(before);
});

test("two views of one file get distinct keys", () => {
	const view = `<div data-quote="markdown" data-quote-path="a.md"><p>Same.</p></div>`;
	fixture(view + view);
	let call = 0;
	document.elementFromPoint = () =>
		document.querySelectorAll("[data-quote]")[call++];
	const keys = collectTargets(document, "sentence", 800).map((t) => t.key);
	expect(new Set(keys).size).toBe(2);
});

function targetTexts(granularity: "sentence" | "block" = "sentence") {
	return collectTargets(document, granularity, 800).map((t) => t.text);
}

test("inline code stays whole, also when it contains a numbered example", () => {
	fixture(
		`<div ${STEP}><p><strong>Why <code>1. First item.</code> splits into <code>1.</code> + <code>First item.</code>:</strong> Unicode sentence breaking (UAX #29) treats a period after digits as an "ATerm" and allows a break when the next character is uppercase. Verified in Node (same ICU rules as the browser): <code>"1. First item."</code> → <code>["1. ", "First item."]</code>; a year or letter marker behaves the same (<code>"2024. A year."</code>, <code>"I. Introduction."</code>).</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual([
		'Why 1. First item. splits into 1. + First item.: Unicode sentence breaking (UAX #29) treats a period after digits as an "ATerm" and allows a break when the next character is uppercase.',
		'Verified in Node (same ICU rules as the browser): "1. First item." → ["1. ", "First item."]; a year or letter marker behaves the same ("2024. A year.", "I. Introduction.").',
	]);
});

test("a period inside inline code does not end the sentence", () => {
	fixture(`<div ${STEP}><p>Run <code>npm test.</code> Then commit.</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["Run npm test. Then commit."]);
});

test("a sentence that starts with inline code still gets its own target", () => {
	fixture(
		`<div ${STEP}><p>Done. <code>textSlices</code> and the walker stay pure.</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual([
		"Done.",
		"textSlices and the walker stay pure.",
	]);
});

test("a hard break separates lines the way the renderer emits it", () => {
	// DSH renders `break` as <br> plus a "\n" text node, so the newline is the separator
	fixture(`<div ${STEP}><p>line one<br>
line two</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["line one", "line two"]);
	expect(targetTexts("block")).toEqual(["line one\nline two"]);
});

test("a soft line break is a wrap, not a sentence break", () => {
	// DSH keeps the "\n" of a wrapped source line, and UAX #29 breaks sentences at every newline
	fixture(`<div ${STEP}><p>The lane comes from a projection,
because the cache row is stale. The host repairs it once. If that proves too heavy,
Fall back to a window.</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	const targets = collectTargets(document, "sentence", 800);
	expect(targets.map((target) => target.text)).toEqual([
		"The lane comes from a projection,\nbecause the cache row is stale.",
		"The host repairs it once.",
		"If that proves too heavy,\nFall back to a window.",
	]);
	// the normalization keeps the length, so each range still quotes its own text
	for (const target of targets)
		expect(target.range.toString()).toBe(target.text);
});

test("a period at a soft wrap follows the splitter, not the wrap", () => {
	// the wrap is whitespace in the rendered paragraph, so the abbreviation rule keeps this together
	fixture(`<div ${STEP}><p>It failed.
retry the command.</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["It failed.\nretry the command."]);
});

test("a code block is split into its lines, blank lines skipped", () => {
	fixture(`<div ${STEP}><p>Run:</p><pre><code><span class="line">  npm i -g dsh</span>
<span class="line"></span>
<span class="line">  dsh --version</span></code></pre><p>Then restart.</p></div>`);
	document.elementFromPoint = () =>
		document.querySelector("[data-chat-flow-kind]");
	expect(targetTexts()).toEqual([
		"Run:",
		"npm i -g dsh",
		"dsh --version",
		"Then restart.",
	]);
});

test("paragraph mode keeps a code block whole", () => {
	fixture(`<div ${STEP}><pre><code>npm test
npm run verify</code></pre></div>`);
	document.elementFromPoint = () => document.querySelector("pre");
	expect(targetTexts("block").map((text) => text.trim())).toEqual([
		"npm test\nnpm run verify",
	]);
});

test("code block chrome is not quoted", () => {
	fixture(
		`<div ${STEP}><div data-code-block-banner><span>ts</span><button>Copy</button></div><pre><code>npm test</code></pre></div>`,
	);
	document.elementFromPoint = () => document.querySelector("pre");
	expect(targetTexts()).toEqual(["npm test"]);
});

test("a file mention is part of the sentence", () => {
	fixture(
		`<div ${STEP}><p><code><button type="button" title="packages/app/src/a.ts">src/a.ts</button></code> · Level: high — Objection: something broke.</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual([
		"[src/a.ts](packages/app/src/a.ts) · Level: high — Objection: something broke.",
	]);
});

test("a settled file link keeps its label and path", () => {
	// `MarkdownFileLink` renders a local markdown link as a bare <button title> once the message settles
	fixture(
		`<div ${STEP}><p>See <button type="button" title="packages/app/src/a.ts">src/a.ts</button> for details.</p></div>`,
	);
	expect(targetTexts()).toEqual([
		"See [src/a.ts](packages/app/src/a.ts) for details.",
	]);
});

test("a hyperlink is quoted as a markdown link, a bare URL stays plain", () => {
	fixture(
		`<div ${STEP}><p>See <a href="https://example.com/docs">the docs</a>. Then stop.</p><p>Open <code><a href="https://example.com">https://example.com</a></code> now.</p></div>`,
	);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual([
		"See [the docs](https://example.com/docs).",
		"Then stop.",
		"Open https://example.com now.",
	]);
});

test("a stray symbol is not a target of its own", () => {
	fixture(`<div ${STEP}><p>Done. \`</p></div>`);
	document.elementFromPoint = () => document.querySelector("p");
	expect(targetTexts()).toEqual(["Done."]);
});
