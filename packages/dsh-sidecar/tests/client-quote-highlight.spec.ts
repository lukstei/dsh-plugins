// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
	clearQuoteSource,
	SOURCE_ATTRIBUTE,
	SOURCE_EDGE_ATTRIBUTE,
	showQuoteSource,
} from "../src/client/quote-highlight.ts";

afterEach(() => {
	clearQuoteSource();
	document.body.innerHTML = "";
});

/** One rendered agent answer, as Chat marks it: its turn and its flow kind on the row. */
function answer(turn: number, html: string, attributes = ""): string {
	return `<div data-chat-turn="${turn}" data-chat-flow-kind="assistant-step"${attributes}>${html}</div>`;
}

/** A mounted transcript of `rows` for one session. */
function conversation(session: string, rows: string): void {
	const element = document.createElement("div");
	element.setAttribute("data-conversation-content", "");
	element.setAttribute("data-conversation-session", session);
	element.innerHTML = rows;
	document.body.append(element);
}

const spans = (): readonly HTMLElement[] => [
	...document.querySelectorAll<HTMLElement>(`[${SOURCE_ATTRIBUTE}]`),
];

/** The quoted words as painted, joined: the spans must add up to the passage. */
const painted = (): string =>
	spans()
		.map((span) => span.textContent)
		.join("");

const edges = (edge: "start" | "end"): readonly HTMLElement[] => [
	...document.querySelectorAll<HTMLElement>(
		`[${SOURCE_EDGE_ATTRIBUTE}~="${edge}"]`,
	),
];

describe("showQuoteSource", () => {
	it("wraps the passage the quote was taken from, across inline markup", () => {
		conversation(
			"s1",
			answer(
				4,
				"<p>You can also open <strong>Ladle</strong> to inspect the layout.</p>",
			),
		);

		showQuoteSource({
			session: "s1",
			turn: 4,
			quote: "open `Ladle` to inspect the layout",
		});

		expect(painted()).toBe("open Ladle to inspect the layout");
		// One span per text node the passage touches: plain text, the bold word, the tail.
		expect(spans().length).toBe(3);
	});

	it("rounds only the region's outer corners", () => {
		conversation(
			"s1",
			answer(4, "<p>Run the migration before the release, then tag it.</p>"),
		);

		showQuoteSource({
			session: "s1",
			turn: 4,
			quote: "run the migration",
		});

		expect(edges("start").length).toBe(1);
		expect(edges("end").length).toBe(1);
		expect(edges("start")[0]).toBe(spans()[0]);
		expect(edges("end")[0]).toBe(spans().at(-1));
	});

	it("keeps a region per block, so two paragraphs round separately", () => {
		conversation(
			"s1",
			answer(
				4,
				"<p>The migration runs first.</p><p>Then open the layout doc.</p>",
			),
		);

		showQuoteSource({
			session: "s1",
			turn: 4,
			quote: "the migration runs first. Then open the layout doc",
		});

		expect(spans().length).toBe(2);
		expect(edges("start").length).toBe(2);
		expect(edges("end").length).toBe(2);
	});

	it("leaves a control's own label unpainted", () => {
		conversation(
			"s1",
			answer(
				4,
				'<div>Run <button type="button">Copy</button> the migration.</div>',
			),
		);

		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });

		expect(document.querySelector("button [data-sidecar-source]")).toBeNull();
		expect(spans().length).toBe(2);
	});

	it("looks in the source session of a carried step", () => {
		conversation("s0", answer(2, "<p>Pick the target branch first.</p>"));
		conversation("s1", answer(4, "<p>Unrelated answer.</p>"));

		showQuoteSource({
			session: "s0",
			turn: 2,
			quote: "pick the target branch",
		});

		expect(painted()).toBe("Pick the target branch");
	});

	it("prefers the turn's last answer when two of its rows carry the passage", () => {
		conversation(
			"s1",
			answer(4, "<p>Run the migration.</p>") +
				answer(4, "<p>Run the migration.</p>"),
		);

		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });

		const rows = [
			...document.querySelectorAll<HTMLElement>('[data-chat-turn="4"]'),
		];
		expect(rows[1].contains(spans()[0])).toBe(true);
	});

	it("skips a folded answer and paints the visible row that still has the passage", () => {
		conversation(
			"s1",
			answer(4, "<p>Run the migration.</p>") +
				answer(4, "<p>Run the migration.</p>", " hidden"),
		);

		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });

		const rows = [
			...document.querySelectorAll<HTMLElement>('[data-chat-turn="4"]'),
		];
		expect(rows[0].contains(spans()[0])).toBe(true);
	});

	it("paints nothing for an unmounted transcript, an unknown turn or an unmatched quote", () => {
		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });
		expect(spans().length).toBe(0);

		conversation("s1", answer(4, "<p>Run the migration.</p>"));
		showQuoteSource({ session: "s1", turn: 5, quote: "run the migration" });
		expect(spans().length).toBe(0);

		showQuoteSource({ session: "s1", turn: 4, quote: "open the layout doc" });
		expect(spans().length).toBe(0);
	});

	it("replaces an earlier passage instead of wrapping twice", () => {
		conversation(
			"s1",
			answer(4, "<p>Run the migration.</p><p>Open the layout doc.</p>"),
		);

		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });
		showQuoteSource({ session: "s1", turn: 4, quote: "open the layout doc" });

		expect(painted()).toBe("Open the layout doc");
		expect(spans().length).toBe(1);
	});
});

describe("clearQuoteSource", () => {
	it("removes the painted passage", () => {
		conversation("s1", answer(4, "<p>Run the migration.</p>"));
		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });
		expect(spans().length).toBeGreaterThan(0);

		clearQuoteSource();

		expect(spans().length).toBe(0);
	});

	it("leaves the answer exactly as it was before the paint", () => {
		conversation(
			"s1",
			answer(
				4,
				"<p>You can also open <strong>Ladle</strong> to inspect the layout.</p>",
			),
		);
		const row = document.querySelector<HTMLElement>('[data-chat-turn="4"]');
		if (row === null) throw new Error("no answer row");
		const before = row.innerHTML;

		showQuoteSource({
			session: "s1",
			turn: 4,
			quote: "open `Ladle` to inspect the layout",
		});
		clearQuoteSource();

		expect(row.innerHTML).toBe(before);
	});

	it("is safe when nothing is painted or the answer is gone", () => {
		conversation("s1", answer(4, "<p>Run the migration.</p>"));
		showQuoteSource({ session: "s1", turn: 4, quote: "run the migration" });
		// A re-render replaces the answer while the pointer still rests on the row.
		document.body.innerHTML = "";

		expect(() => clearQuoteSource()).not.toThrow();
		expect(spans().length).toBe(0);
	});

	it("rejoins only the nodes it split, so React keeps its own text nodes", () => {
		const transcript = document.createElement("div");
		transcript.setAttribute("data-conversation-content", "");
		transcript.setAttribute("data-conversation-session", "s1");
		const row = document.createElement("div");
		row.setAttribute("data-chat-turn", "4");
		row.setAttribute("data-chat-flow-kind", "assistant-step");
		const paragraph = document.createElement("p");
		// Two adjacent text nodes, as a component with separate text children renders them.
		const first = document.createTextNode("Run the ");
		const second = document.createTextNode("migration now.");
		paragraph.append(first, second);
		row.append(paragraph);
		transcript.append(row);
		document.body.append(transcript);

		showQuoteSource({ session: "s1", turn: 4, quote: "the migration" });
		clearQuoteSource();

		// Merging the paragraph outright would detach the node React still writes to.
		expect(paragraph.childNodes.length).toBe(2);
		expect(paragraph.childNodes[0]).toBe(first);
		expect(paragraph.childNodes[1]).toBe(second);
		expect(first.data).toBe("Run the ");
		second.data = "migration there";
		expect(paragraph.textContent).toBe("Run the migration there");
	});
});
