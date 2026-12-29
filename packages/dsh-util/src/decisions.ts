/**
 * Typed decision-model questions, answer mapping, the provider interface, and
 * the pure wire request builder and response validator. Transport,
 * credentials, timeouts, retries and threshold decisions stay with the
 * provider and its callers.
 */

/** A named-key choice question; the model picks one criterion key. */
export type ChoiceQuestion<K extends string = string> = {
	type: "choice";
	instructions: string;
	criteria: Record<K, string>;
};

/** An ordered-level score question; the answer is a continuous score in `[0, N-1]`. */
export type ScoreQuestion = {
	type: "score";
	instructions: string;
	criteria: readonly string[];
};

/** A yes/no question serialized as Jev's `noul` wire type. */
export type BooleanQuestion = {
	type: "boolean";
	instructions: string;
};

/** Any question type a decision provider accepts. */
export type DecisionQuestion = ChoiceQuestion | ScoreQuestion | BooleanQuestion;

/** Normalized answer of a {@link ChoiceQuestion}. */
export type ChoiceDecision<K extends string = string> = {
	type: "choice";
	choice: K;
	probabilities?: Partial<Record<K, number>>;
	confidence?: number;
};

/** Normalized answer of a {@link ScoreQuestion}. */
export type ScoreDecision = {
	type: "score";
	score: number;
	legend?: Record<string, string>;
	probabilities?: Record<string, number>;
	confidence?: number;
};

/** Normalized answer of a {@link BooleanQuestion}. */
export type BooleanDecision = {
	type: "boolean";
	probability: number;
};

/** Optional token and cost metadata reported by a decision API response. */
export interface DecisionUsage {
	promptTokens?: number;
	completionTokens?: number;
	totalTokens?: number;
	cost?: number;
}

/** The answer type produced by one question type. */
export type DecisionResult<Q extends DecisionQuestion> =
	Q extends ChoiceQuestion<infer K>
		? ChoiceDecision<K>
		: Q extends ScoreQuestion
			? ScoreDecision
			: Q extends BooleanQuestion
				? BooleanDecision
				: never;

/** A typed decision model that evaluates named questions over shared state. */
export interface DecisionProvider {
	/**
	 * Ask the model every named question about `state` and return the complete
	 * typed answer set. Any missing or malformed answer rejects the call.
	 */
	evaluate<Q extends Record<string, DecisionQuestion>>(
		state: unknown,
		questions: Q,
		options?: { signal?: AbortSignal },
	): Promise<{ [K in keyof Q]: DecisionResult<Q[K]> }>;
}

/** Stable failure categories reported by a {@link DecisionProvider}. */
export type DecisionProviderErrorKind =
	| "invalid-request"
	| "missing-credential"
	| "cancelled"
	| "http"
	| "invalid-response"
	| "network";

/** Structured failure raised by decision providers and the response validator. */
export class DecisionProviderError extends Error {
	kind: DecisionProviderErrorKind;
	status: number | undefined;

	constructor(
		kind: DecisionProviderErrorKind,
		message: string,
		options: { status?: number; cause?: unknown } = {},
	) {
		super(message, { cause: options.cause });
		this.name = "DecisionProviderError";
		this.kind = kind;
		this.status = options.status;
	}
}

type WireQuestion =
	| {
			type: "choice";
			instructions: string;
			criteria: Record<string, string>;
	  }
	| {
			type: "score";
			instructions: string;
			criteria: string[];
	  }
	| {
			type: "noul";
			instructions: string;
	  };

/** Wire body sent to a decision endpoint. */
export interface DecisionRequest {
	model: string;
	state: string;
	questions: Record<string, WireQuestion>;
}

function decisionStateText(state: unknown): string {
	if (typeof state === "string") return state;
	const text = JSON.stringify(state);
	if (text === undefined) {
		throw new DecisionProviderError(
			"invalid-request",
			"Decision state must be a string or JSON-serializable value",
		);
	}
	return text;
}

/**
 * Build the JSON body for a decisions request. Strings pass through as `state`;
 * other values are JSON-stringified. Boolean questions use Jev's `noul` wire
 * type.
 */
export function buildDecisionRequest(
	model: string,
	state: unknown,
	questions: Record<string, DecisionQuestion>,
): DecisionRequest {
	const wireQuestions: Record<string, WireQuestion> = {};
	for (const [name, question] of Object.entries(questions)) {
		switch (question.type) {
			case "choice":
				wireQuestions[name] = {
					type: "choice",
					instructions: question.instructions,
					criteria: { ...question.criteria },
				};
				break;
			case "score":
				wireQuestions[name] = {
					type: "score",
					instructions: question.instructions,
					criteria: [...question.criteria],
				};
				break;
			case "boolean":
				wireQuestions[name] = {
					type: "noul",
					instructions: question.instructions,
				};
				break;
		}
	}
	return { model, state: decisionStateText(state), questions: wireQuestions };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProbability(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= 0 &&
		value <= 1
	);
}

function invalidResponse(detail: string): DecisionProviderError {
	return new DecisionProviderError(
		"invalid-response",
		`Jev API returned an invalid decision: ${detail}`,
	);
}

function parseChoiceAnswer<K extends string>(
	name: string,
	question: ChoiceQuestion<K>,
	answer: Record<string, unknown>,
): ChoiceDecision<K> {
	if (answer.type !== undefined && answer.type !== "choice") {
		throw invalidResponse(`answer "${name}" has an unexpected type`);
	}
	const choice = answer.choice;
	if (typeof choice !== "string" || !Object.hasOwn(question.criteria, choice)) {
		throw invalidResponse(`answer "${name}" has an unknown choice`);
	}
	const parsed: {
		type: "choice";
		choice: K;
		probabilities?: Partial<Record<K, number>>;
		confidence?: number;
	} = { type: "choice", choice: choice as K };
	if (answer.probabilities !== undefined) {
		if (!isRecord(answer.probabilities)) {
			throw invalidResponse(`answer "${name}" has invalid probabilities`);
		}
		for (const [key, value] of Object.entries(answer.probabilities)) {
			if (!Object.hasOwn(question.criteria, key) || !isProbability(value)) {
				throw invalidResponse(`answer "${name}" has invalid probabilities`);
			}
		}
		parsed.probabilities = answer.probabilities as Partial<Record<K, number>>;
	}
	if (answer.confidence !== undefined) {
		if (!isProbability(answer.confidence)) {
			throw invalidResponse(`answer "${name}" has invalid confidence`);
		}
		parsed.confidence = answer.confidence;
	}
	return parsed;
}

function parseScoreAnswer(
	name: string,
	question: ScoreQuestion,
	answer: Record<string, unknown>,
): ScoreDecision {
	if (answer.type !== undefined && answer.type !== "score") {
		throw invalidResponse(`answer "${name}" has an unexpected type`);
	}
	const score = answer.score;
	if (
		typeof score !== "number" ||
		!Number.isFinite(score) ||
		score < 0 ||
		score > question.criteria.length - 1
	) {
		throw invalidResponse(`answer "${name}" has an invalid score`);
	}
	const parsed: {
		type: "score";
		score: number;
		legend?: Record<string, string>;
		probabilities?: Record<string, number>;
		confidence?: number;
	} = { type: "score", score };
	if (answer.legend !== undefined) {
		if (
			!isRecord(answer.legend) ||
			Object.values(answer.legend).some((value) => typeof value !== "string")
		) {
			throw invalidResponse(`answer "${name}" has an invalid legend`);
		}
		parsed.legend = answer.legend as Record<string, string>;
	}
	if (answer.probabilities !== undefined) {
		if (Array.isArray(answer.probabilities)) {
			if (
				answer.probabilities.length !== question.criteria.length ||
				answer.probabilities.some((value) => !isProbability(value))
			) {
				throw invalidResponse(`answer "${name}" has invalid probabilities`);
			}
			const normalized: Record<string, number> = {};
			for (const [index, value] of answer.probabilities.entries()) {
				normalized[String(index)] = value as number;
			}
			parsed.probabilities = normalized;
		} else if (isRecord(answer.probabilities)) {
			for (const [key, value] of Object.entries(answer.probabilities)) {
				const index = Number(key);
				if (
					!Number.isInteger(index) ||
					String(index) !== key ||
					index < 0 ||
					index >= question.criteria.length ||
					!isProbability(value)
				) {
					throw invalidResponse(`answer "${name}" has invalid probabilities`);
				}
			}
			parsed.probabilities = answer.probabilities as Record<string, number>;
		} else {
			throw invalidResponse(`answer "${name}" has invalid probabilities`);
		}
	}
	if (answer.confidence !== undefined) {
		if (!isProbability(answer.confidence)) {
			throw invalidResponse(`answer "${name}" has invalid confidence`);
		}
		parsed.confidence = answer.confidence;
	}
	return parsed;
}

function parseBooleanAnswer(
	name: string,
	answer: Record<string, unknown>,
): BooleanDecision {
	if (
		answer.type !== undefined &&
		answer.type !== "noul" &&
		answer.type !== "predicate" &&
		answer.type !== "boolean"
	) {
		throw invalidResponse(`answer "${name}" has an unexpected type`);
	}
	const probability =
		answer.type === "boolean" ? answer.probability : answer.noul;
	if (!isProbability(probability)) {
		throw invalidResponse(`answer "${name}" has an invalid probability`);
	}
	return { type: "boolean", probability };
}

function parseAnswer(
	name: string,
	question: DecisionQuestion,
	answer: Record<string, unknown>,
): ChoiceDecision | ScoreDecision | BooleanDecision {
	switch (question.type) {
		case "choice":
			return parseChoiceAnswer(name, question, answer);
		case "score":
			return parseScoreAnswer(name, question, answer);
		case "boolean":
			return parseBooleanAnswer(name, answer);
	}
}

/**
 * Validate a complete `{ answers }` response and normalize it into typed
 * results. Every requested question must have an answer, extra answers fail,
 * and answer fields are checked against the question's criteria.
 */
export function parseDecisionResponse<
	Q extends Record<string, DecisionQuestion>,
>(questions: Q, raw: unknown): { [K in keyof Q]: DecisionResult<Q[K]> } {
	if (!isRecord(raw) || !isRecord(raw.answers)) {
		throw invalidResponse("missing answers");
	}
	const answers = raw.answers;
	const names = Object.keys(questions);
	if (Object.keys(answers).length !== names.length) {
		throw invalidResponse("answer set does not match questions");
	}
	const parsed: Record<
		string,
		ChoiceDecision | ScoreDecision | BooleanDecision
	> = {};
	for (const name of names) {
		if (!Object.hasOwn(answers, name)) {
			throw invalidResponse(`missing answer "${name}"`);
		}
		const answer = answers[name];
		if (!isRecord(answer)) {
			throw invalidResponse(`answer "${name}" is not an object`);
		}
		parsed[name] = parseAnswer(name, questions[name], answer);
	}
	return parsed as { [K in keyof Q]: DecisionResult<Q[K]> };
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value)
		? value
		: undefined;
}

/**
 * Extract optional token and cost metadata from a raw decisions API response.
 * Returns `undefined` when `usage` is absent or contains no finite numeric fields.
 */
export function parseDecisionUsage(raw: unknown): DecisionUsage | undefined {
	if (!isRecord(raw) || !isRecord(raw.usage)) return undefined;
	const usage = raw.usage;
	const promptTokens = finiteNumber(usage.prompt_tokens);
	const completionTokens = finiteNumber(usage.completion_tokens);
	const totalTokens = finiteNumber(usage.total_tokens);
	const cost = finiteNumber(usage.cost);
	const parsed: {
		promptTokens?: number;
		completionTokens?: number;
		totalTokens?: number;
		cost?: number;
	} = {};
	if (promptTokens !== undefined) parsed.promptTokens = promptTokens;
	if (completionTokens !== undefined)
		parsed.completionTokens = completionTokens;
	if (totalTokens !== undefined) parsed.totalTokens = totalTokens;
	if (cost !== undefined) parsed.cost = cost;
	return Object.keys(parsed).length === 0 ? undefined : parsed;
}
