import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionProviderError } from "./decisions.ts";
import {
	createJevDecisionProvider,
	JEV_DECISIONS_URL,
	JEV_MODEL,
	type JevDecisionProviderOptions,
} from "./jev-decisions.ts";

const question = {
	type: "choice" as const,
	instructions: "Pick one",
	criteria: { allow: "safe", ask: "risky" },
};
const questions = { decision: question };

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function provider(
	fetchImpl: typeof fetch,
	overrides: Partial<JevDecisionProviderOptions> = {},
) {
	return createJevDecisionProvider({
		apiKey: "sk-test",
		attribution: "@lukstei/test",
		fetch: fetchImpl,
		...overrides,
	});
}

describe("createJevDecisionProvider", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("rejects a missing or empty API key without sending a request", async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		for (const apiKey of [undefined, ""]) {
			const model = provider(fetchImpl, { apiKey });
			await expect(model.evaluate("state", questions)).rejects.toMatchObject({
				kind: "missing-credential",
			});
		}
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("rejects a pre-aborted signal before sending a request", async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		const controller = new AbortController();
		controller.abort();
		await expect(
			provider(fetchImpl).evaluate("state", questions, {
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ kind: "cancelled" });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("sends the default request and parses the typed answers", async () => {
		let capturedUrl = "";
		let capturedInit: RequestInit | undefined;
		const fetchImpl: typeof fetch = async (input, init) => {
			capturedUrl = String(input);
			capturedInit = init;
			return jsonResponse({
				answers: {
					decision: {
						type: "choice",
						choice: "allow",
						probabilities: { allow: 0.9, ask: 0.1 },
					},
				},
			});
		};
		const result = await provider(fetchImpl).evaluate(
			{ text: "hello" },
			questions,
		);
		expect(result).toEqual({
			decision: {
				type: "choice",
				choice: "allow",
				probabilities: { allow: 0.9, ask: 0.1 },
			},
		});
		expect(capturedUrl).toBe(JEV_DECISIONS_URL);
		expect(capturedInit?.method).toBe("POST");
		expect(new Headers(capturedInit?.headers).get("Authorization")).toBe(
			"Bearer sk-test",
		);
		expect(new Headers(capturedInit?.headers).get("X-OpenRouter-Title")).toBe(
			"@lukstei/test",
		);
		expect(JSON.parse(String(capturedInit?.body))).toEqual({
			model: JEV_MODEL,
			state: '{"text":"hello"}',
			questions: {
				decision: {
					type: "choice",
					instructions: "Pick one",
					criteria: { allow: "safe", ask: "risky" },
				},
			},
		});
	});

	it("uses the global fetch when no fetch is injected", async () => {
		const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			jsonResponse({
				answers: {
					decision: { type: "choice", choice: "ask" },
				},
			}),
		);
		const result = await createJevDecisionProvider({
			apiKey: "sk-test",
			attribution: "@lukstei/test",
		}).evaluate("state", questions);
		expect(result.decision.choice).toBe("ask");
		expect(spy).toHaveBeenCalledOnce();
	});

	it("passes model, endpoint, timeout and caller signal through", async () => {
		const controller = new AbortController();
		let capturedUrl = "";
		const fetchImpl: typeof fetch = async (input, init) => {
			capturedUrl = String(input);
			expect(init?.signal).toBeInstanceOf(AbortSignal);
			return jsonResponse({
				answers: {
					decision: { type: "choice", choice: "allow" },
				},
			});
		};
		await provider(fetchImpl, {
			model: "custom/model",
			endpoint: "https://example.test/decisions",
			timeoutMs: 1000,
		}).evaluate("state", questions, { signal: controller.signal });
		expect(capturedUrl).toBe("https://example.test/decisions");
	});

	it("retries transient HTTP failures and succeeds", async () => {
		let calls = 0;
		const controller = new AbortController();
		const fetchImpl: typeof fetch = async () => {
			calls += 1;
			if (calls === 1) return jsonResponse({}, 503);
			return jsonResponse({
				answers: {
					decision: { type: "choice", choice: "allow" },
				},
			});
		};
		const result = await provider(fetchImpl, {
			retry: { maxAttempts: 2, delayMs: 1 },
		}).evaluate("state", questions, { signal: controller.signal });
		expect(calls).toBe(2);
		expect(result.decision.choice).toBe("allow");
	});

	it("retries transient network failures and succeeds without a caller signal", async () => {
		let calls = 0;
		const fetchImpl: typeof fetch = async () => {
			calls += 1;
			if (calls === 1) throw new Error("temporary outage");
			return jsonResponse({
				answers: {
					decision: { type: "choice", choice: "allow" },
				},
			});
		};
		const result = await provider(fetchImpl, {
			retry: { maxAttempts: 2, delayMs: 1 },
		}).evaluate("state", questions);
		expect(calls).toBe(2);
		expect(result.decision.choice).toBe("allow");
	});

	it("retries 429 and fails with an http error when attempts run out", async () => {
		let calls = 0;
		const fetchImpl: typeof fetch = async () => {
			calls += 1;
			return jsonResponse({}, 429);
		};
		await expect(
			provider(fetchImpl, {
				retry: { maxAttempts: 2, delayMs: 1 },
			}).evaluate("state", questions),
		).rejects.toMatchObject({
			kind: "http",
			status: 429,
			message: "Jev API returned HTTP 429",
		});
		expect(calls).toBe(2);
	});

	it("does not retry a non-transient HTTP status", async () => {
		const fetchImpl = vi
			.fn<typeof fetch>()
			.mockResolvedValue(jsonResponse({}, 400));
		await expect(
			provider(fetchImpl).evaluate("state", questions),
		).rejects.toMatchObject({
			kind: "http",
			status: 400,
		});
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it("supports disabling retries", async () => {
		const fetchImpl = vi
			.fn<typeof fetch>()
			.mockResolvedValue(jsonResponse({}, 503));
		await expect(
			provider(fetchImpl, { retry: false }).evaluate("state", questions),
		).rejects.toMatchObject({ kind: "http", status: 503 });
		expect(fetchImpl).toHaveBeenCalledOnce();
	});

	it("fails without retrying on invalid JSON and malformed answers", async () => {
		const invalidJson = vi
			.fn<typeof fetch>()
			.mockResolvedValue(new Response("not json", { status: 200 }));
		await expect(
			provider(invalidJson).evaluate("state", questions),
		).rejects.toMatchObject({
			kind: "invalid-response",
			message: "Jev API returned invalid JSON",
		});
		expect(invalidJson).toHaveBeenCalledOnce();

		const invalidAnswer = vi
			.fn<typeof fetch>()
			.mockResolvedValue(
				jsonResponse({ answers: { decision: { choice: "unknown" } } }),
			);
		await expect(
			provider(invalidAnswer).evaluate("state", questions),
		).rejects.toMatchObject({ kind: "invalid-response" });
		expect(invalidAnswer).toHaveBeenCalledOnce();
	});

	it("wraps non-Error network failures and retries them", async () => {
		const fetchImpl = vi
			.fn<typeof fetch>()
			.mockRejectedValueOnce("offline")
			.mockResolvedValueOnce(
				jsonResponse({
					answers: {
						decision: { type: "choice", choice: "allow" },
					},
				}),
			);
		const result = await provider(fetchImpl, {
			retry: { maxAttempts: 2, delayMs: 1 },
		}).evaluate("state", questions);
		expect(result.decision.choice).toBe("allow");
		expect(fetchImpl).toHaveBeenCalledTimes(2);

		const failing = vi
			.fn<typeof fetch>()
			.mockRejectedValue(new Error("offline"));
		await expect(
			provider(failing, { retry: false }).evaluate("state", questions),
		).rejects.toMatchObject({
			kind: "network",
			message: "Jev decision API call failed (offline).",
		});
	});

	it("maps a caller abort during the request to cancelled", async () => {
		const controller = new AbortController();
		const fetchImpl: typeof fetch = async () => {
			controller.abort();
			throw new Error("aborted");
		};
		await expect(
			provider(fetchImpl).evaluate("state", questions, {
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ kind: "cancelled" });
	});

	it("cancels a pending retry when the caller aborts", async () => {
		const controller = new AbortController();
		let calls = 0;
		const fetchImpl: typeof fetch = async () => {
			calls += 1;
			setTimeout(() => controller.abort(), 2);
			return jsonResponse({}, 503);
		};
		await expect(
			provider(fetchImpl, {
				retry: { maxAttempts: 2, delayMs: 1000 },
			}).evaluate("state", questions, { signal: controller.signal }),
		).rejects.toMatchObject({ kind: "cancelled" });
		expect(calls).toBe(1);
	});

	it("cancels before waiting when the caller aborts during the failed request", async () => {
		const controller = new AbortController();
		const fetchImpl: typeof fetch = async () => {
			controller.abort();
			return jsonResponse({}, 503);
		};
		await expect(
			provider(fetchImpl, {
				retry: { maxAttempts: 2, delayMs: 1000 },
			}).evaluate("state", questions, { signal: controller.signal }),
		).rejects.toBeInstanceOf(DecisionProviderError);
	});

	it("times a request out and reports a network failure", async () => {
		const fetchImpl: typeof fetch = async (_input, init) => {
			await new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new Error("timed out")),
				);
			});
			return jsonResponse({});
		};
		await expect(
			provider(fetchImpl, { timeoutMs: 1, retry: false }).evaluate(
				"state",
				questions,
			),
		).rejects.toMatchObject({ kind: "network" });
	});

	it("reports parsed usage metadata to onUsage on success", async () => {
		const seen: unknown[] = [];
		const fetchImpl: typeof fetch = async () =>
			jsonResponse({
				answers: {
					decision: { type: "choice", choice: "allow" },
				},
				usage: {
					prompt_tokens: 95,
					completion_tokens: 0,
					total_tokens: 95,
					cost: 0.00004,
				},
			});
		await provider(fetchImpl, {
			onUsage: (usage) => seen.push(usage),
		}).evaluate("state", questions);
		expect(seen).toEqual([
			{
				promptTokens: 95,
				completionTokens: 0,
				totalTokens: 95,
				cost: 0.00004,
			},
		]);
	});
});
