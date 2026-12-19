/**
 * Typed decision-model questions, answer mapping, the provider interface, and
 * the pure wire request builder and response validator. Transport,
 * credentials, timeouts, retries and threshold decisions stay with the
 * provider and its callers.
 */

/** A named-key choice question; the model picks one criterion key. */
export type ChoiceQuestion<K extends string = string> = {
	readonly type: "choice";
	readonly instructions: string;
	readonly criteria: Readonly<Record<K, string>>;
};

/** An ordered-level score question; the answer is a continuous score in `[0, N-1]`. */
export type ScoreQuestion = {
	readonly type: "score";
	readonly instructions: string;
	readonly criteria: readonly string[];
};

/** A yes/no question serialized as Jev's `noul` wire type. */
export type BooleanQuestion = {
	readonly type: "boolean";
	readonly instructions: string;
};

/** Any question type a decision provider accepts. */
export type DecisionQuestion = ChoiceQuestion | ScoreQuestion | BooleanQuestion;

/** Normalized answer of a {@link ChoiceQuestion}. */
export type ChoiceDecision<K extends string = string> = {
	readonly type: "choice";
	readonly choice: K;
	readonly probabilities?: Readonly<Partial<Record<K, number>>>;
	readonly confidence?: number;
};

/** Normalized answer of a {@link ScoreQuestion}. */
export type ScoreDecision = {
	readonly type: "score";
	readonly score: number;
	readonly legend?: Readonly<Record<string, string>>;
	readonly probabilities?: Readonly<Record<string, number>>;
	readonly confidence?: number;
};

/** Normalized answer of a {@link BooleanQuestion}. */
export type BooleanDecision = {
	readonly type: "boolean";
	readonly probability: number;
};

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
		options?: { readonly signal?: AbortSignal },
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
	readonly kind: DecisionProviderErrorKind;
	readonly status: number | undefined;

	constructor(
		kind: DecisionProviderErrorKind,
		message: string,
		options: { readonly status?: number; readonly cause?: unknown } = {},
	) {
		super(message, { cause: options.cause });
		this.name = "DecisionProviderError";
		this.kind = kind;
		this.status = options.status;
	}
}

type WireQuestion =
	| {
			readonly type: "choice";
			readonly instructions: string;
			readonly criteria: Record<string, string>;
	  }
	| {
			readonly type: "score";
			readonly instructions: string;
			readonly criteria: string[];
	  }
	| {
			readonly type: "noul";
			readonly instructions: string;
	  };

/** Wire body sent to a decision endpoint. */
export interface DecisionRequest {
	readonly model: string;
	readonly state: string;
	readonly questions: Record<string, WireQuestion>;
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
	questions: Readonly<Record<string, DecisionQuestion>>,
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
		probabilities?: Readonly<Partial<Record<K, number>>>;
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
		parsed.probabilities = answer.probabilities as Readonly<
			Partial<Record<K, number>>
		>;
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
		legend?: Readonly<Record<string, string>>;
		probabilities?: Readonly<Record<string, number>>;
		confidence?: number;
	} = { type: "score", score };
	if (answer.legend !== undefined) {
		if (
			!isRecord(answer.legend) ||
			Object.values(answer.legend).some((value) => typeof value !== "string")
		) {
			throw invalidResponse(`answer "${name}" has an invalid legend`);
		}
		parsed.legend = answer.legend as Readonly<Record<string, string>>;
	}
	if (answer.probabilities !== undefined) {
		if (!isRecord(answer.probabilities)) {
			throw invalidResponse(`answer "${name}" has invalid probabilities`);
		}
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
		parsed.probabilities = answer.probabilities as Readonly<
			Record<string, number>
		>;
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
