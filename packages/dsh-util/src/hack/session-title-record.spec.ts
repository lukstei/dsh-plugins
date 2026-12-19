import type { Session } from "@deepseek-ai/dsh-session";
import { normalizeSessionTitle } from "@deepseek-ai/dsh-session-title";
import { describe, expect, it } from "vitest";
import { appendProviderSessionTitle } from "./session-title-record.ts";

interface Append {
	readonly type: string;
	readonly data: unknown;
}

function recordingSession(): { session: Session; appends: Append[] } {
	const appends: Append[] = [];
	const session = {
		append(type: string, data: unknown): readonly [] {
			appends.push({ type, data });
			return [];
		},
	} as unknown as Session;
	return { session, appends };
}

const base = {
	title: "  Ship  **title**\ncleanup ",
	messageSeqs: [3, 8],
	provider: "title-goal",
	model: { provider: "opencode-go", model: "deepseek-v4.1-flash" },
	maxTitleBytes: 80,
} as const;

describe("appendProviderSessionTitle", () => {
	it("appends the observed upstream provider-sourced session/title shape", () => {
		const { session, appends } = recordingSession();
		appendProviderSessionTitle(session, base);

		expect(appends).toEqual([
			{
				type: "session/title",
				data: {
					title: normalizeSessionTitle(base.title, base.maxTitleBytes),
					messageSeqs: [3, 8],
					source: {
						kind: "provider",
						provider: "title-goal",
						model: { provider: "opencode-go", model: "deepseek-v4.1-flash" },
					},
				},
			},
		]);
		expect(appends[0].data).toEqual({
			title: "Ship **title** cleanup",
			messageSeqs: [3, 8],
			source: {
				kind: "provider",
				provider: "title-goal",
				model: { provider: "opencode-go", model: "deepseek-v4.1-flash" },
			},
		});
	});

	it("omits the model when the producer did not record one", () => {
		const { session, appends } = recordingSession();
		const { model: _model, ...withoutModel } = base;
		appendProviderSessionTitle(session, withoutModel);

		expect(appends[0].data).toEqual({
			title: "Ship **title** cleanup",
			messageSeqs: [3, 8],
			source: { kind: "provider", provider: "title-goal" },
		});
	});

	it("truncates to maxTitleBytes like the title service", () => {
		const { session, appends } = recordingSession();
		appendProviderSessionTitle(session, {
			...base,
			title: "Long goal title",
			maxTitleBytes: 4,
		});
		expect(appends[0].data).toMatchObject({ title: "Long" });
	});

	it("rejects malformed input without appending anything", () => {
		const cases: Array<[Record<string, unknown>, string]> = [
			[{ provider: "" }, "provider must be a non-empty string"],
			[{ title: " \n " }, "title must contain visible characters"],
			[{ messageSeqs: [] }, "at least one message seq is required"],
			[{ messageSeqs: [1.5] }, "unique, ordered non-negative integers"],
			[{ messageSeqs: [-1] }, "unique, ordered non-negative integers"],
			[{ messageSeqs: [4, 4] }, "unique, ordered non-negative integers"],
			[{ messageSeqs: [5, 4] }, "unique, ordered non-negative integers"],
			[
				{ model: { provider: "", model: "m" } },
				"model provider and model must be non-empty strings",
			],
			[
				{ model: { provider: "p", model: "" } },
				"model provider and model must be non-empty strings",
			],
			[{ maxTitleBytes: 0 }, "maxBytes must be a positive integer"],
		];
		for (const [override, message] of cases) {
			const { session, appends } = recordingSession();
			expect(() =>
				appendProviderSessionTitle(session, { ...base, ...override } as never),
			).toThrow(message);
			expect(appends).toEqual([]);
		}
	});

	it("fails loudly when the session rejects the private event shape", () => {
		const failing = {
			append(): never {
				throw new Error("unknown event type session/title");
			},
		} as unknown as Session;
		expect(() => appendProviderSessionTitle(failing, base)).toThrow(
			"unknown event type session/title",
		);
	});
});
