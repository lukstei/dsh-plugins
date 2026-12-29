import { describe, expect, it } from "vitest";
import {
	buildDecisionRequest,
	DecisionProviderError,
	type DecisionQuestion,
	parseDecisionResponse,
	parseDecisionUsage,
} from "./decisions.ts";

const choice = {
	type: "choice",
	instructions: "Pick one",
	criteria: { a: "first", b: "second" },
} as const;
const score = {
	type: "score",
	instructions: "Rate it",
	criteria: ["low", "high"],
} as const;
const booleanQuestion = {
	type: "boolean",
	instructions: "Is it true?",
} as const;

describe("buildDecisionRequest", () => {
	it("serializes all question types and keeps string state as-is", () => {
		const questions: Record<string, DecisionQuestion> = {
			pick: choice,
			rate: score,
			flag: booleanQuestion,
		};
		expect(buildDecisionRequest("model/x", "plain state", questions)).toEqual({
			model: "model/x",
			state: "plain state",
			questions: {
				pick: {
					type: "choice",
					instructions: "Pick one",
					criteria: { a: "first", b: "second" },
				},
				rate: {
					type: "score",
					instructions: "Rate it",
					criteria: ["low", "high"],
				},
				flag: { type: "noul", instructions: "Is it true?" },
			},
		});
	});

	it("JSON-encodes non-string state and rejects unserializable state", () => {
		expect(
			buildDecisionRequest("model/x", { ticket: 7 }, { pick: choice }),
		).toMatchObject({ state: '{"ticket":7}' });
		expect(
			buildDecisionRequest("model/x", null, { pick: choice }),
		).toMatchObject({ state: "null" });
		expect(() =>
			buildDecisionRequest("model/x", undefined, { pick: choice }),
		).toThrow(DecisionProviderError);
		expect(() =>
			buildDecisionRequest("model/x", undefined, { pick: choice }),
		).toThrow(/JSON-serializable/);
	});
});

describe("DecisionProviderError", () => {
	it("carries kind, status and cause", () => {
		const cause = new Error("root");
		const error = new DecisionProviderError("http", "failed", {
			status: 500,
			cause,
		});
		expect(error.name).toBe("DecisionProviderError");
		expect(error.kind).toBe("http");
		expect(error.status).toBe(500);
		expect(error.cause).toBe(cause);
		expect(
			new DecisionProviderError("network", "failed").status,
		).toBeUndefined();
	});
});

describe("parseDecisionResponse", () => {
	const questions = { pick: choice, rate: score, flag: booleanQuestion };

	it("normalizes complete choice, score and boolean answers", () => {
		const answers = parseDecisionResponse(questions, {
			answers: {
				pick: {
					type: "choice",
					choice: "b",
					probabilities: { a: 0.1, b: 0.9 },
					confidence: 0.9,
				},
				rate: {
					type: "score",
					score: 0.5,
					legend: { "0": "low", "1": "high" },
					probabilities: { "0": 0.5, "1": 0.5 },
					confidence: 0.8,
				},
				flag: { type: "noul", noul: 0.25 },
			},
		});
		expect(answers).toEqual({
			pick: {
				type: "choice",
				choice: "b",
				probabilities: { a: 0.1, b: 0.9 },
				confidence: 0.9,
			},
			rate: {
				type: "score",
				score: 0.5,
				legend: { "0": "low", "1": "high" },
				probabilities: { "0": 0.5, "1": 0.5 },
				confidence: 0.8,
			},
			flag: { type: "boolean", probability: 0.25 },
		});
	});

	it("accepts minimal choice, score and boolean answers", () => {
		expect(
			parseDecisionResponse(questions, {
				answers: {
					pick: { choice: "a" },
					rate: { score: 0 },
					flag: { type: "predicate", noul: 0 },
				},
			}),
		).toEqual({
			pick: { type: "choice", choice: "a" },
			rate: { type: "score", score: 0 },
			flag: { type: "boolean", probability: 0 },
		});
		expect(
			parseDecisionResponse(
				{ flag: booleanQuestion },
				{ answers: { flag: { type: "boolean", probability: 1 } } },
			),
		).toEqual({ flag: { type: "boolean", probability: 1 } });
	});

	it("rejects a missing answer container or answer set mismatch", () => {
		for (const raw of [
			null,
			[],
			"text",
			{},
			{ answers: null },
			{ answers: [] },
		]) {
			expect(() => parseDecisionResponse(questions, raw)).toThrow(
				/missing answers/,
			);
		}
		expect(() => parseDecisionResponse(questions, { answers: {} })).toThrow(
			/does not match/,
		);
		expect(() =>
			parseDecisionResponse(
				{ pick: choice },
				{
					answers: { other: { choice: "a" } },
				},
			),
		).toThrow(/missing answer "pick"/);
		expect(() =>
			parseDecisionResponse({ pick: choice }, { answers: { pick: "no" } }),
		).toThrow(/is not an object/);
	});

	it("rejects malformed choice answers", () => {
		const reject = (answer: unknown) => () =>
			parseDecisionResponse({ pick: choice }, { answers: { pick: answer } });
		expect(reject({ type: "score", choice: "a" })).toThrow(/unexpected type/);
		expect(reject({ choice: 1 })).toThrow(/unknown choice/);
		expect(reject({ choice: "c" })).toThrow(/unknown choice/);
		expect(reject({ choice: "a", probabilities: [] })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ choice: "a", probabilities: { c: 0.5 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ choice: "a", probabilities: { a: 2 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ choice: "a", confidence: -1 })).toThrow(
			/invalid confidence/,
		);
	});

	it("rejects malformed score answers", () => {
		const reject = (answer: unknown) => () =>
			parseDecisionResponse({ rate: score }, { answers: { rate: answer } });
		expect(reject({ type: "choice", score: 0 })).toThrow(/unexpected type/);
		expect(reject({ score: "1" })).toThrow(/invalid score/);
		expect(reject({ score: Number.NaN })).toThrow(/invalid score/);
		expect(reject({ score: -0.1 })).toThrow(/invalid score/);
		expect(reject({ score: 2 })).toThrow(/invalid score/);
		expect(reject({ score: 0, legend: null })).toThrow(/invalid legend/);
		expect(reject({ score: 0, legend: { "0": 1 } })).toThrow(/invalid legend/);
		expect(reject({ score: 0, probabilities: [] })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: [0.5] })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: [0.5, 1.5] })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: null })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: { x: 0.5 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: { "01": 0.5 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: { "-1": 0.5 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: { "2": 0.5 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, probabilities: { "0": -0.1 } })).toThrow(
			/invalid probabilities/,
		);
		expect(reject({ score: 0, confidence: 2 })).toThrow(/invalid confidence/);
	});

	it("normalizes array score probabilities into index-keyed records", () => {
		const parsed = parseDecisionResponse(
			{ rate: score },
			{
				answers: {
					rate: { type: "score", score: 0.7, probabilities: [0.3, 0.7] },
				},
			},
		);
		expect(parsed).toEqual({
			rate: {
				type: "score",
				score: 0.7,
				probabilities: { "0": 0.3, "1": 0.7 },
			},
		});
	});

	it("rejects malformed boolean answers", () => {
		const reject = (answer: unknown) => () =>
			parseDecisionResponse(
				{ flag: booleanQuestion },
				{ answers: { flag: answer } },
			);
		expect(reject({ type: "choice", noul: 0.5 })).toThrow(/unexpected type/);
		expect(reject({ type: "noul", noul: "0.5" })).toThrow(
			/invalid probability/,
		);
		expect(reject({ type: "boolean", probability: 2 })).toThrow(
			/invalid probability/,
		);
	});
});

describe("parseDecisionUsage", () => {
	it("extracts finite token and cost fields", () => {
		expect(
			parseDecisionUsage({
				usage: {
					prompt_tokens: 120,
					completion_tokens: 0,
					total_tokens: 120,
					cost: 0.00012,
				},
			}),
		).toEqual({
			promptTokens: 120,
			completionTokens: 0,
			totalTokens: 120,
			cost: 0.00012,
		});
	});

	it("omits non-finite or non-numeric fields and returns undefined when empty", () => {
		expect(parseDecisionUsage(null)).toBeUndefined();
		expect(parseDecisionUsage({})).toBeUndefined();
		expect(parseDecisionUsage({ usage: "bad" })).toBeUndefined();
		expect(
			parseDecisionUsage({
				usage: { prompt_tokens: "120", cost: Number.NaN },
			}),
		).toBeUndefined();
		expect(parseDecisionUsage({ usage: { cost: 0.0005 } })).toEqual({
			cost: 0.0005,
		});
	});
});
