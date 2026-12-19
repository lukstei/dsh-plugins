import { Context } from "@deepseek-ai/cordis";
import type {
	ConfigureCall,
	GenerateOptions,
	LlmCallConfig,
	LlmResolvedModelInfo,
	ReasoningEffortId,
	StreamChunk,
	ToolCallId,
	UserMessage,
} from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
	Exchange,
	SidecarCard,
	SidecarPatch,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { describe, expect, it, vi } from "vitest";
import {
	INSTRUCTION_PROMPT,
	OUTCOME_PROMPT,
	requestPatch,
	type UpdateMode,
} from "../src/update.ts";

const ROUTE = { provider: "p", model: "m" };
const SESSION = "s1" as SessionId;
const MODEL_INFO: LlmResolvedModelInfo = { provider: "p", id: "m", name: "M" };

interface FakeLlm {
	readonly requests: GenerateOptions[];
	readonly prepareCall: ReturnType<typeof vi.fn>;
}

/** The tool as the request carries it, narrowed for assertions. */
interface ToolRequest {
	readonly name: string;
	readonly parameters: {
		readonly properties: Record<string, Record<string, unknown>>;
		readonly required: string[];
	};
}

function installLlm(
	ctx: Context,
	chunks: readonly StreamChunk[],
	modelInfo: LlmResolvedModelInfo = MODEL_INFO,
): FakeLlm {
	const requests: GenerateOptions[] = [];
	const prepareCall = vi.fn(
		async (
			config: LlmCallConfig,
			_signal?: AbortSignal,
			configure?: ConfigureCall,
		) => {
			const controls =
				configure === undefined
					? config
					: {
							...configure(config, modelInfo),
							provider: config.provider,
							model: config.model,
						};
			return {
				config: controls,
				stream: (options: GenerateOptions) => {
					requests.push(options);
					return (async function* () {
						yield* chunks;
					})();
				},
			};
		},
	);
	ctx.provide("llm", { prepareCall });
	return { requests, prepareCall };
}

function toolCallChunks(
	value: unknown,
	name = "capture_instruction",
): StreamChunk[] {
	return [
		{
			type: "tool-call-delta",
			index: 0,
			id: "call-1" as ToolCallId,
			name,
			argumentsDelta: typeof value === "string" ? value : JSON.stringify(value),
		},
		{ type: "finish", reason: { kind: "tool-calls" } },
	];
}

function textChunks(text: string): StreamChunk[] {
	return [
		{ type: "text-delta", index: 0, text },
		{ type: "finish", reason: { kind: "stop" } },
	];
}

const CARD: SidecarCard = {
	timeline: [
		{ kind: "goal", turn: 1, text: "First goal" },
		{ kind: "goal", turn: 3, text: "Current goal" },
	],
	language: "en",
	problems: [
		{ id: "problem-1", text: "Check failed", turn: 3, goalTurn: 3 },
		{
			id: "problem-2",
			text: "Old issue",
			turn: 1,
			goalTurn: 1,
			resolvedTurn: 2,
		},
	],
	current: {
		turn: 4,
		instruction: { text: "Earlier request" },
		outcome: null,
	},
	error: null,
	updatedAt: 1,
};

/** One goal and no language: the state of the second instruction call. */
const GOAL_CARD: SidecarCard = {
	timeline: [{ kind: "goal", turn: 1, text: "Current goal" }],
	language: null,
	problems: [],
	current: null,
	error: null,
	updatedAt: 1,
};

/** A card that never got a goal but already has a language, written by a hand-made record. */
const NO_GOAL_CARD: SidecarCard = {
	...GOAL_CARD,
	timeline: [],
	language: "en",
};

const TARGET: Exchange = { turn: 4, user: ["do the thing"], agent: "done" };
const EXCHANGES: readonly Exchange[] = [
	{ turn: 1, user: ["hello"], agent: "hi" },
	TARGET,
];

function input(
	card: SidecarCard | null = CARD,
	mode: UpdateMode = "instruction",
) {
	return {
		route: ROUTE,
		mode,
		card,
		exchanges: EXCHANGES,
		target: TARGET,
		sessionId: SESSION,
		signal: new AbortController().signal,
	};
}

/** The one offered tool of the last request. */
function toolOf(llm: FakeLlm): ToolRequest {
	const [tool] = llm.requests[0].tools ?? [];
	if (tool === undefined) throw new Error("expected one tool");
	return tool as unknown as ToolRequest;
}

/** The JSON payload the model reads. */
function payloadOf(llm: FakeLlm): unknown {
	const message = llm.requests[0].messages[0] as UserMessage;
	const [block] = message.content;
	if (block.type !== "text") throw new Error("expected a text block");
	return JSON.parse(block.text);
}

/** Collect warning texts through the logger's exporter, the one path the plugin logs on. */
function captureWarnings(ctx: Context): string[] {
	const warnings: string[] = [];
	ctx.logger.exporter({
		export(message) {
			if (message.type === "warn") warnings.push(String(message.args[0]));
		},
	});
	return warnings;
}

describe("instruction call", () => {
	it.each([
		"Should resumed turns count?",
		"Count resumed turns when inputs change.",
	])("anchors the goal refinement %s to the target turn", async (text) => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({ task: "Refine live turn rules", questions: [{ text }] }),
		);

		expect(await requestPatch(ctx, input())).toMatchObject({
			questions: [{ turn: 4, text }],
		});
	});

	it("sends the instruction tool and maps every field", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks({
				task: "Add the panel",
				goal: { action: "rename", text: "Ship the sidecar" },
				questions: [{ text: "Which branch?" }],
				problem: "Ignored here",
				resolve_problems: ["problem-1"],
			}),
		);

		const patch = await requestPatch(ctx, input());

		expect(patch).toEqual({
			turn: 4,
			setInstruction: {
				text: "Add the panel",
			},
			goalChange: { action: "rename", text: "Ship the sidecar" },
			questions: [{ turn: 4, text: "Which branch?" }],
			language: undefined,
			resolveProblems: ["problem-1"],
		});
		expect(llm.prepareCall).toHaveBeenCalledWith(
			{ provider: "p", model: "m", maxTokens: 4_000 },
			expect.any(AbortSignal),
			expect.any(Function),
		);
		const [request] = llm.requests;
		expect(request.purpose).toBe("sidecar");
		expect(request.system).toBe(INSTRUCTION_PROMPT);
		expect(request.sessionId).toBe(SESSION);
		expect(request.tools?.map((tool) => tool.name)).toEqual([
			"capture_instruction",
		]);
		const message = request.messages[0] as UserMessage;
		expect(message.source).toEqual({ kind: "dsh-sidecar" });
		expect(payloadOf(llm)).toEqual({
			targetTurn: 4,
			currentGoal: { text: "Current goal", turn: 3 },
			earlierGoals: [{ text: "First goal", turn: 1 }],
			language: "en",
			current: CARD.current,
			problems: [CARD.problems[0]],
			resolvedProblems: [CARD.problems[1]],
			exchanges: EXCHANGES,
		});
	});

	it("offers set only while the card has no goal", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks({
				task: "Ship it",
				goal: { action: "set", text: "Ship the sidecar" },
				language: "de",
			}),
		);

		await requestPatch(ctx, input(null));

		const tool = toolOf(llm);
		const goal = tool.parameters.properties.goal;
		expect(goal.description).toContain("goal");
		expect(goal.oneOf).toBeUndefined();
		expect(
			(goal.properties as { action: { enum: string[] } }).action.enum,
		).toEqual(["set"]);
		expect(tool.parameters.properties.language).toBeDefined();
		expect(tool.parameters.properties.resolve_problems).toBeUndefined();
		expect(tool.parameters.properties.problem).toBeUndefined();
		expect(tool.parameters.properties.questions.maxItems).toBe(1);
		expect(tool.parameters.required).toEqual(["task", "goal", "language"]);
		expect(llm.requests[0].system).toBe(INSTRUCTION_PROMPT);
	});

	it("rejects a reply that attempts to store more than one question", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Add the panel",
				questions: [{ text: "Which branch?" }, { text: "Which file?" }],
			}),
		);

		const patch = await requestPatch(ctx, input());

		expect(patch).toEqual({ noUpdate: "rejected" });
	});

	it("stamps the question on the target turn and ignores a stray source", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Record the question",
				questions: [
					{
						text: "When is a detail useful?",
						turn: 1,
						source: "When does a sub-item add enough value to keep?",
					},
				],
			}),
		);

		expect(await requestPatch(ctx, input())).toMatchObject({
			questions: [{ turn: TARGET.turn, text: "When is a detail useful?" }],
		});
	});

	it("offers rename, replace and an exact earlier-goal resume once goals exist", async () => {
		const ctx = new Context();
		const llm = installLlm(ctx, textChunks("nothing"));

		await requestPatch(ctx, input());

		const goal = toolOf(llm).parameters.properties.goal;
		const variants = goal.oneOf as {
			properties: {
				action: { enum: string[] };
				goal?: { enum: string[] };
			};
		}[];
		// The has-goal branch cannot express `set`, so its text must not invite it.
		expect(goal.description).toContain("omit it to keep the goal");
		expect(goal.description).not.toContain("Set it at the broadest level");
		expect(
			variants.map((variant) => variant.properties.action.enum[0]),
		).toEqual(["rename", "replace", "resume"]);
		expect(variants[2].properties.goal?.enum).toEqual(["First goal"]);
		const tool = toolOf(llm);
		expect(tool.parameters.properties.language).toBeUndefined();
		expect(tool.parameters.required).toEqual(["task"]);
		expect(
			(tool.parameters.properties.resolve_problems.items as { enum: string[] })
				.enum,
		).toEqual(["problem-1"]);
	});

	it("offers no resume while only one goal exists", async () => {
		const ctx = new Context();
		const llm = installLlm(ctx, textChunks("nothing"));

		await requestPatch(ctx, input(GOAL_CARD));

		const goal = toolOf(llm).parameters.properties.goal;
		expect(
			(goal.oneOf as { properties: { action: { enum: string[] } } }[]).map(
				(variant) => variant.properties.action.enum[0],
			),
		).toEqual(["rename", "replace"]);
	});

	it("offers only the goals a resume can still reach", async () => {
		const ctx = new Context();
		const llm = installLlm(ctx, textChunks("nothing"));
		const resumed: SidecarCard = {
			...CARD,
			timeline: [
				{ kind: "goal", turn: 1, text: "First goal" },
				{ kind: "goal", turn: 3, text: "Current goal" },
				{ kind: "goal", turn: 4, text: "First goal" },
			],
		};

		await requestPatch(ctx, input(resumed));

		const goal = toolOf(llm).parameters.properties.goal;
		const variants = goal.oneOf as {
			properties: { action: { enum: string[] }; goal?: { enum: string[] } };
		}[];
		expect(variants[2].properties.goal?.enum).toEqual(["Current goal"]);
	});

	it("drops a resume of the newest goal instead of rejecting the update", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Add the panel",
				goal: { action: "resume", goal: "First goal" },
			}),
		);
		const resumed: SidecarCard = {
			...CARD,
			timeline: [
				{ kind: "goal", turn: 1, text: "First goal" },
				{ kind: "goal", turn: 3, text: "Current goal" },
				{ kind: "goal", turn: 4, text: "First goal" },
			],
		};

		const patch = await requestPatch(ctx, input(resumed));

		expect(patch?.goalChange).toBeUndefined();
		expect(patch?.setInstruction?.text).toBe("Add the panel");
	});

	it("sends the first goal and language, then drops a repeated goal", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Ship it",
				goal: { action: "set", text: "Ship the sidecar" },
				language: " de ",
			}),
		);

		const patch = await requestPatch(ctx, input(null));

		expect(patch).toMatchObject({
			turn: 4,
			goalChange: { action: "set", text: "Ship the sidecar" },
			language: "de",
		});
	});

	it("drops a rename to the current goal text instead of rejecting the update", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Add the panel",
				goal: { action: "rename", text: "Current goal" },
			}),
		);

		const patch = await requestPatch(ctx, input());

		expect(patch?.goalChange).toBeUndefined();
		expect(patch?.setInstruction).toEqual({
			text: "Add the panel",
		});
	});

	it("sends a resume of the exact earlier text", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "Go back",
				goal: { action: "resume", goal: "First goal" },
			}),
		);

		expect((await requestPatch(ctx, input()))?.goalChange).toEqual({
			action: "resume",
			goal: "First goal",
		});
	});

	it("reduces a prose answer to one plain line", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks({
				task: "**  Ship   the sidecar. **\nIt blocks the release.",
			}),
		);

		const patch = await requestPatch(ctx, input());

		expect(patch?.setInstruction).toEqual({
			text: "Ship the sidecar.",
		});
	});
});

describe("turn-end call", () => {
	it("does not add an open problem twice but re-adds a resolved one", async () => {
		for (const [problem, expected] of [
			["check FAILED", undefined],
			["Old issue", ["Old issue"]],
		] as const) {
			const ctx = new Context();
			installLlm(
				ctx,
				toolCallChunks({ outcome: "Added the panel", problem }, "update_card"),
			);

			expect(
				(await requestPatch(ctx, input(CARD, "turn-end")))?.addProblems,
			).toEqual(expected);
		}
	});

	it("keeps a problem re-added in the patch that resolves it, so the fold can reopen it", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks(
				{
					outcome: "Added the panel",
					resolve_problems: ["problem-1"],
					problem: "check FAILED",
				},
				"update_card",
			),
		);

		const patch = await requestPatch(ctx, input(CARD, "turn-end"));

		expect(patch?.resolveProblems).toEqual(["problem-1"]);
		expect(patch?.addProblems).toEqual(["check FAILED"]);
	});

	it("sends the update_card tool with only the outcome and problem moves", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks(
				{
					outcome: "Shipped the panel",
					problem: "Docs lag",
					resolve_problems: ["problem-1"],
				},
				"update_card",
			),
		);

		const patch = await requestPatch(ctx, input(CARD, "turn-end"));

		expect(patch).toEqual({
			turn: 4,
			setOutcome: {
				text: "Shipped the panel",
			},
			addProblems: ["Docs lag"],
			resolveProblems: ["problem-1"],
		});
		const tool = toolOf(llm);
		expect(tool.name).toBe("update_card");
		expect(tool.parameters.required).toEqual(["outcome"]);
		expect(tool.parameters.properties.goal).toBeUndefined();
		expect(tool.parameters.properties.language).toBeUndefined();
		expect(tool.parameters.properties.questions).toBeUndefined();
		expect(tool.parameters.properties.problem).toBeDefined();
		expect(tool.parameters.properties.next_steps).toBeDefined();
		expect(llm.requests[0].system).toBe(OUTCOME_PROMPT);
	});

	it("offers no problem field while the card has no goal", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks({ outcome: "Read the brief" }, "update_card"),
		);

		await requestPatch(ctx, input(NO_GOAL_CARD, "turn-end"));

		const tool = toolOf(llm);
		expect(tool.parameters.properties.problem).toBeUndefined();
		expect(tool.parameters.properties.resolve_problems).toBeUndefined();
	});

	it("omits next_steps and ignores any returned steps when target has no agent answer", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks(
				{
					outcome: "Stopped early",
					next_steps: [
						{
							kind: "required",
							text: "Pick branch",
							quote: "Which branch?",
						},
					],
				},
				"update_card",
			),
		);

		const patch = await requestPatch(ctx, {
			...input(CARD, "turn-end"),
			target: { turn: 4, user: ["do the thing"], agent: null },
		});

		expect(toolOf(llm).parameters.properties.next_steps).toBeUndefined();
		expect(patch?.setOutcome).toEqual({ text: "Stopped early" });
		expect(patch?.setNextSteps).toBeUndefined();
	});

	it("orders required next steps before optional ones, keeps quote line breaks, deduplicates, and caps long quotes", async () => {
		const ctx = new Context();
		const longQuote = `${"word ".repeat(90)}tail`;
		installLlm(
			ctx,
			toolCallChunks(
				{
					outcome: "Drafted deployment plan",
					next_steps: [
						{
							kind: "optional",
							text: "Run staging smoke tests",
							quote:
								"You can also:\n- run staging smoke tests\n\n\nright after.",
						},
						{
							kind: "required",
							text: "Confirm production region",
							quote: "Which AWS region should I target?",
						},
						{
							kind: "optional",
							text: "  confirm   production region ",
							quote: "Duplicate should be dropped.",
						},
						{
							kind: "optional",
							text: "   ",
							quote: "Empty text item skipped.",
						},
						{
							kind: "optional",
							text: "Read full details",
							quote: longQuote,
						},
					],
				},
				"update_card",
			),
		);

		const patch = await requestPatch(ctx, input(CARD, "turn-end"));
		expect(patch?.setNextSteps).toEqual([
			{
				kind: "required",
				text: "Confirm production region",
				quote: "Which AWS region should I target?",
			},
			{
				kind: "optional",
				text: "Run staging smoke tests",
				quote: "You can also:\n- run staging smoke tests\n\nright after.",
			},
			{
				kind: "optional",
				text: "Read full details",
				quote: expect.stringMatching(/…$/),
			},
		]);
		expect(patch?.setNextSteps?.[2]?.quote.length).toBeLessThanOrEqual(400);
	});

	it("keeps an optional decision as its own optional step beside a required approval", async () => {
		const ctx = new Context();
		installLlm(
			ctx,
			toolCallChunks(
				{
					outcome: "Drafted configuration plan",
					next_steps: [
						{
							kind: "required",
							text: "Approve plan to apply changes",
							quote: "Reply `go` to apply the preview above.",
						},
						{
							kind: "optional",
							text: "Choose whether to include mergetool settings",
							quote: "Include optional mergetool settings?",
						},
					],
				},
				"update_card",
			),
		);

		const patch = await requestPatch(ctx, input(CARD, "turn-end"));

		expect(patch?.setNextSteps).toEqual([
			{
				kind: "required",
				text: "Approve plan to apply changes",
				quote: "Reply `go` to apply the preview above.",
			},
			{
				kind: "optional",
				text: "Choose whether to include mergetool settings",
				quote: "Include optional mergetool settings?",
			},
		]);
	});
});

describe("rejected updates", () => {
	const cases: {
		readonly name: string;
		readonly card: SidecarCard | null;
		readonly mode?: UpdateMode;
		readonly args: unknown;
	}[] = [
		{
			name: "an empty goal",
			card: GOAL_CARD,
			args: { task: "x", goal: { action: "rename", text: "   " } },
		},
		{
			name: "an empty problem",
			card: GOAL_CARD,
			mode: "turn-end",
			args: { outcome: "x", problem: "  " },
		},
		{
			name: "an empty task",
			card: GOAL_CARD,
			args: { task: " \n ", language: "en" },
		},
		{
			name: "an empty question",
			card: GOAL_CARD,
			args: { task: "x", language: "en", questions: [{ text: "  " }] },
		},
		{
			name: "a malformed language tag",
			card: GOAL_CARD,
			args: { task: "x", language: "not a tag" },
		},
		{
			name: "a missing language on the first instruction",
			card: GOAL_CARD,
			args: { task: "x" },
		},
		{
			name: "an empty outcome",
			card: CARD,
			mode: "turn-end",
			args: { outcome: "  " },
		},
	];

	for (const testCase of cases) {
		it(`rejects ${testCase.name}`, async () => {
			const ctx = new Context();
			const warnings = captureWarnings(ctx);
			installLlm(
				ctx,
				toolCallChunks(
					testCase.args,
					testCase.mode === "turn-end" ? "update_card" : "capture_instruction",
				),
			);

			expect(
				await requestPatch(ctx, input(testCase.card, testCase.mode)),
			).toEqual({ noUpdate: "rejected" });
			expect(warnings).toHaveLength(1);
			expect(warnings[0]).toContain("ignored");
		});
	}

	it("rejects arguments that match no field of the trigger", async () => {
		const ctx = new Context();
		installLlm(ctx, toolCallChunks({ goal: { action: "set", text: "x" } }));

		expect(await requestPatch(ctx, input(null))).toEqual({
			noUpdate: "rejected",
		});
	});
});

describe("ignored fields the card cannot use", () => {
	const cases: {
		readonly name: string;
		readonly card: SidecarCard | null;
		readonly mode?: UpdateMode;
		readonly args: unknown;
		readonly field: keyof SidecarPatch;
	}[] = [
		{
			name: "a set while the card already has a goal",
			card: CARD,
			args: { task: "x", goal: { action: "set", text: "Another goal" } },
			field: "goalChange",
		},
		{
			name: "a rename without a goal",
			card: NO_GOAL_CARD,
			args: { task: "x", goal: { action: "rename", text: "A goal" } },
			field: "goalChange",
		},
		{
			name: "a resume of a text no earlier goal carries",
			card: CARD,
			args: { task: "x", goal: { action: "resume", goal: "Nope" } },
			field: "goalChange",
		},
		{
			name: "a resume of the current goal",
			card: CARD,
			args: { task: "x", goal: { action: "resume", goal: "Current goal" } },
			field: "goalChange",
		},
		{
			name: "an unknown problem id",
			card: CARD,
			args: { task: "x", resolve_problems: ["no-such-problem"] },
			field: "resolveProblems",
		},
		{
			name: "a language sent after the card has one",
			card: CARD,
			args: { task: "x", language: "de" },
			field: "language",
		},
		{
			name: "a problem without a goal at turn end",
			card: NO_GOAL_CARD,
			mode: "turn-end",
			args: { outcome: "x", problem: "Docs lag" },
			field: "addProblems",
		},
	];

	for (const testCase of cases) {
		it(`ignores ${testCase.name}`, async () => {
			const ctx = new Context();
			installLlm(
				ctx,
				toolCallChunks(
					testCase.args,
					testCase.mode === "turn-end" ? "update_card" : "capture_instruction",
				),
			);

			const patch = await requestPatch(
				ctx,
				input(testCase.card, testCase.mode),
			);

			expect(patch).not.toBeNull();
			expect(patch?.[testCase.field]).toBeUndefined();
		});
	}
});

describe("unusable responses", () => {
	it("reports no-call when the model calls no tool", async () => {
		const ctx = new Context();
		installLlm(ctx, textChunks("nothing changed"));
		expect(await requestPatch(ctx, input())).toEqual({ noUpdate: "no-call" });
	});

	it("reports no-call for a tool call of the other trigger", async () => {
		const ctx = new Context();
		installLlm(ctx, toolCallChunks({ task: "x" }, "update_card"));
		expect(await requestPatch(ctx, input())).toEqual({ noUpdate: "no-call" });
	});

	it("reports no-call for a tool call with another name", async () => {
		const ctx = new Context();
		installLlm(ctx, toolCallChunks({ task: "x" }, "other_tool"));
		expect(await requestPatch(ctx, input())).toEqual({ noUpdate: "no-call" });
	});

	it("ignores arguments that are not JSON and warns", async () => {
		const ctx = new Context();
		const warnings = captureWarnings(ctx);
		installLlm(ctx, [
			{
				type: "tool-call-delta",
				index: 0,
				id: "call-1" as ToolCallId,
				name: "capture_instruction",
				argumentsDelta: "{not json",
			},
			{ type: "finish", reason: { kind: "tool-calls" } },
		]);
		expect(await requestPatch(ctx, input())).toEqual({ noUpdate: "not-json" });
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("capture_instruction");
	});

	it("uses the explicitly bound exchange", async () => {
		const ctx = new Context();
		const llm = installLlm(
			ctx,
			toolCallChunks({ outcome: "Added the panel" }, "update_card"),
		);
		const target = { turn: 1, user: ["hello"], agent: null };

		const patch = await requestPatch(ctx, {
			...input(CARD, "turn-end"),
			target,
		});

		expect(patch?.turn).toBe(1);
		expect(payloadOf(llm)).toMatchObject({ targetTurn: 1 });
	});

	it("picks the lowest reasoning effort", async () => {
		const ctx = new Context();
		const llm = installLlm(ctx, textChunks("ok"), {
			...MODEL_INFO,
			reasoning: {
				efforts: [
					{ id: "low" as ReasoningEffortId, name: "Low" },
					{ id: "high" as ReasoningEffortId, name: "High" },
				],
			},
		});
		await requestPatch(ctx, input());
		expect(llm.requests[0].reasoningEffort).toBe("low");
	});

	it("throws on an error finish", async () => {
		const ctx = new Context();
		installLlm(ctx, [
			{
				type: "finish",
				reason: { kind: "error", failure: { message: "boom", code: "X" } },
			},
		]);
		await expect(requestPatch(ctx, input())).rejects.toThrow("boom");
	});

	it("throws on an aborted finish", async () => {
		const ctx = new Context();
		installLlm(ctx, [
			{
				type: "finish",
				reason: { kind: "aborted", failure: { message: "stopped", code: "X" } },
			},
		]);
		await expect(requestPatch(ctx, input())).rejects.toThrow("stopped");
	});
});
