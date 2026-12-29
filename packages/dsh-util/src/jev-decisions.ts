/**
 * Jev decisions provider over the OpenRouter decisions HTTP endpoint. Owns the
 * API key passed in by the caller, request transport, timeout, and bounded
 * retry; prompt policy, credential discovery, logging and thresholds stay
 * with the calling plugin.
 */
import {
	buildDecisionRequest,
	type DecisionProvider,
	DecisionProviderError,
	type DecisionQuestion,
	type DecisionResult,
	type DecisionUsage,
	parseDecisionResponse,
	parseDecisionUsage,
} from "./decisions.ts";

/** OpenRouter's Jev decisions endpoint. */
export const JEV_DECISIONS_URL = "https://openrouter.ai/api/v1/decisions";
/** Default decision model. */
export const JEV_MODEL = "liquid/d1.3";
/** Default per-attempt timeout. */
export const JEV_DEFAULT_TIMEOUT_MS = 15_000;
/** Default total attempt count, including the first request. */
export const JEV_DEFAULT_MAX_ATTEMPTS = 2;
/** Default delay between transient-failure attempts. */
export const JEV_DEFAULT_RETRY_DELAY_MS = 3_000;

/** Configuration for {@link createJevDecisionProvider}. */
export interface JevDecisionProviderOptions {
	/** Missing or empty means `missing-credential`; no request is sent. */
	apiKey: string | undefined;
	/** Sent as `X-OpenRouter-Title` to identify the calling plugin. */
	attribution: string;
	model?: string;
	endpoint?: string;
	timeoutMs?: number;
	retry?: false | { maxAttempts: number; delayMs: number };
	/** Defaults to global fetch. */
	fetch?: typeof fetch;
	/** Called with parsed token/cost metadata when a request returns a valid decision. */
	onUsage?: (usage: DecisionUsage | undefined) => void;
}

interface ResolvedProviderConfig {
	apiKey: string | undefined;
	attribution: string;
	model: string;
	endpoint: string;
	timeoutMs: number;
	maxAttempts: number;
	retryDelayMs: number;
	fetch: typeof fetch;
	onUsage: ((usage: DecisionUsage | undefined) => void) | undefined;
}

function cancelled(): DecisionProviderError {
	return new DecisionProviderError("cancelled", "Jev evaluation cancelled.");
}

function waitForRetry(
	delayMs: number,
	signal: AbortSignal | undefined,
): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			if (signal !== undefined) signal.removeEventListener("abort", onAbort);
			resolve(true);
		}, delayMs);
		const onAbort = () => {
			clearTimeout(timer);
			resolve(false);
		};
		if (signal !== undefined) {
			signal.addEventListener("abort", onAbort, { once: true });
		}
	});
}

type Attempt =
	| { kind: "success"; body: unknown }
	| {
			kind: "failure";
			error: DecisionProviderError;
			retryable: boolean;
	  };

async function requestOnce(
	config: ResolvedProviderConfig,
	apiKey: string,
	requestBody: string,
	signal: AbortSignal | undefined,
): Promise<Attempt> {
	const timeout = AbortSignal.timeout(config.timeoutMs);
	const requestSignal =
		signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
	let response: Response;
	try {
		response = await config.fetch(config.endpoint, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
				"X-OpenRouter-Title": config.attribution,
			},
			body: requestBody,
			signal: requestSignal,
		});
	} catch (cause) {
		if (signal?.aborted) {
			return { kind: "failure", error: cancelled(), retryable: false };
		}
		return {
			kind: "failure",
			retryable: true,
			error: new DecisionProviderError(
				"network",
				`Jev decision API call failed (${cause instanceof Error ? cause.message : String(cause)}).`,
				{ cause },
			),
		};
	}
	if (!response.ok) {
		const status = response.status;
		return {
			kind: "failure",
			retryable: status === 429 || status >= 500,
			error: new DecisionProviderError(
				"http",
				`Jev API returned HTTP ${status}`,
				{
					status,
				},
			),
		};
	}
	try {
		return { kind: "success", body: await response.json() };
	} catch (cause) {
		return {
			kind: "failure",
			retryable: false,
			error: new DecisionProviderError(
				"invalid-response",
				"Jev API returned invalid JSON",
				{ cause },
			),
		};
	}
}

async function evaluateJev<Q extends Record<string, DecisionQuestion>>(
	config: ResolvedProviderConfig,
	state: unknown,
	questions: Q,
	signal: AbortSignal | undefined,
): Promise<{ [K in keyof Q]: DecisionResult<Q[K]> }> {
	if (signal?.aborted) throw cancelled();
	const apiKey = config.apiKey;
	if (!apiKey) {
		throw new DecisionProviderError(
			"missing-credential",
			"OPENROUTER_API_KEY is not configured in credentials",
		);
	}
	const requestBody = JSON.stringify(
		buildDecisionRequest(config.model, state, questions),
	);
	for (let attempt = 1; ; attempt += 1) {
		const outcome = await requestOnce(config, apiKey, requestBody, signal);
		if (outcome.kind === "success") {
			const parsed = parseDecisionResponse(questions, outcome.body);
			if (config.onUsage !== undefined) {
				config.onUsage(parseDecisionUsage(outcome.body));
			}
			return parsed;
		}
		if (!outcome.retryable || attempt >= config.maxAttempts) {
			throw outcome.error;
		}
		if (!(await waitForRetry(config.retryDelayMs, signal))) {
			throw cancelled();
		}
	}
}

/**
 * Create a Jev decisions provider. Defaults match the approval plugin: model
 * `liquid/d1.3`, 15 s timeout, and two attempts with a 3 s retry delay.
 */
export function createJevDecisionProvider(
	options: JevDecisionProviderOptions,
): DecisionProvider {
	const retry =
		options.retry === undefined
			? {
					maxAttempts: JEV_DEFAULT_MAX_ATTEMPTS,
					delayMs: JEV_DEFAULT_RETRY_DELAY_MS,
				}
			: options.retry === false
				? { maxAttempts: 1, delayMs: 0 }
				: options.retry;
	const config: ResolvedProviderConfig = {
		apiKey: options.apiKey,
		attribution: options.attribution,
		model: options.model ?? JEV_MODEL,
		endpoint: options.endpoint ?? JEV_DECISIONS_URL,
		timeoutMs: options.timeoutMs ?? JEV_DEFAULT_TIMEOUT_MS,
		maxAttempts: retry.maxAttempts,
		retryDelayMs: retry.delayMs,
		fetch: options.fetch ?? fetch,
		onUsage: options.onUsage,
	};
	return {
		evaluate(state, questions, evaluateOptions) {
			return evaluateJev(config, state, questions, evaluateOptions?.signal);
		},
	};
}
