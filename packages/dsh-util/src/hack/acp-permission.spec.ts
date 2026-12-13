import { describe, expect, it } from "vitest";
import { isAcpPermissionInteraction } from "./acp-permission.ts";

describe("isAcpPermissionInteraction", () => {
	it("recognizes the observed ACP permission request shape", () => {
		const questions = [
			{ id: "acp-permission:call-1", question: "Allow `write`?" },
		];
		const interaction = {
			kind: "question",
			key: "acp-permission:call-1",
			questions,
		};
		expect(isAcpPermissionInteraction(interaction)).toBe(true);
	});

	it("recognizes either marker on its own", () => {
		expect(isAcpPermissionInteraction({ key: "acp-permission:call-1" })).toBe(
			true,
		);
		expect(
			isAcpPermissionInteraction({
				questions: [{ id: "acp-permission:call-1" }],
			}),
		).toBe(true);
	});

	it("leaves structured approval intents to the call site", () => {
		const questions = [{ id: "question-1", intent: { kind: "approval" } }];
		expect(
			isAcpPermissionInteraction({
				key: "question-1",
				questions,
			}),
		).toBe(false);
	});

	it("rejects a renamed prefix instead of throwing", () => {
		expect(
			isAcpPermissionInteraction({
				key: "acp-perm:call-1",
				questions: [{ id: "acp-perm:call-1" }],
			}),
		).toBe(false);
		expect(isAcpPermissionInteraction({})).toBe(false);
		expect(isAcpPermissionInteraction({ questions: [] })).toBe(false);
		expect(isAcpPermissionInteraction({ questions: [{}] })).toBe(false);
	});

	it("skips a non-object question instead of throwing", () => {
		const questions = [
			null,
			"acp-permission:x",
			{ id: "acp-permission:y" },
		] as unknown as readonly { id?: string }[];
		expect(isAcpPermissionInteraction({ questions })).toBe(true);
		const malformed = [null] as unknown as readonly { id?: string }[];
		expect(isAcpPermissionInteraction({ questions: malformed })).toBe(false);
		const numericId = [{ id: 7 }] as unknown as readonly { id?: string }[];
		expect(isAcpPermissionInteraction({ questions: numericId })).toBe(false);
	});

	it("rejects a non-array questions container instead of throwing", () => {
		const questions = {
			id: "acp-permission:call-1",
		} as unknown as readonly { id?: string }[];
		expect(isAcpPermissionInteraction({ questions })).toBe(false);
	});
});
