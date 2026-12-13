import { describe, expect, it } from "vitest";
import {
	type ConversationPaneFacts,
	conversationPanePhase,
} from "./conversation-pane-phase.ts";

const blank: ConversationPaneFacts = {
	activeTargets: 0,
	blank: true,
	awaitingFirstTurn: true,
	running: false,
	promptAttempted: false,
	openState: "open",
	summaryBlank: undefined,
};

describe("conversationPanePhase", () => {
	it("shows the hero for an opened blank session", () => {
		expect(conversationPanePhase(blank)).toEqual({ phase: "hero", hero: true });
		expect(
			conversationPanePhase({
				...blank,
				openState: "loading",
				summaryBlank: true,
			}),
		).toEqual({ phase: "hero", hero: true });
	});

	it("settles while a blank session is still loading", () => {
		expect(conversationPanePhase({ ...blank, openState: "loading" })).toEqual({
			phase: "settling",
			hero: false,
		});
	});

	it("is active once anything has happened", () => {
		for (const patch of [
			{ activeTargets: 1 },
			{ blank: false, awaitingFirstTurn: false },
			{ running: true },
			{ promptAttempted: true },
		]) {
			expect(conversationPanePhase({ ...blank, ...patch })).toEqual({
				phase: "active",
				hero: false,
			});
		}
	});
});
