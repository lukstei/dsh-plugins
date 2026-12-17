import type { MessageId, ToolCallId } from "@deepseek-ai/dsh-llm";
import type { Session } from "@deepseek-ai/dsh-session";
import type {
	SessionEvent,
	SessionEventMap,
	SessionEventType,
	SessionHeader,
} from "@deepseek-ai/dsh-session/types";
import {
	SESSION_FORMAT_VERSION,
	type SessionId,
	type SessionSeq,
} from "@deepseek-ai/dsh-session/types";
import type {
	SessionTitleProviderId,
	SessionTitleSnapshot,
} from "@deepseek-ai/dsh-session-title";
import type {
	SidecarPatch,
	SidecarState,
} from "@lukstei/dsh-util/sidecar/types.ts";
import { describe, expect, it, vi } from "vitest";
import {
	appendPatch,
	SidecarRunner,
	type SidecarRunnerDeps,
	shouldTrigger,
} from "../src/index.ts";
import type { RequestPatchInput } from "../src/update.ts";

function session(origin?: "subagent" | "side"): Session {
	const header: SessionHeader = {
		version: SESSION_FORMAT_VERSION,
		id: "s1" as SessionId,
		createdAt: 1,
		isSeeded: false,
		cwd: "/work",
		...(origin === undefined ? {} : { origin }),
	};
	return { id: header.id, header } as Session;
}

const EMPTY_STATE: SidecarState = {
	card: null,
	exchanges: [{ turn: 1, revision: 1, user: ["Ask"], agent: null }],
	pendingRequest: { turn: 1, revision: 1 },
	routes: [],
	commits: [],
	cwd: "/work",
	handoff: false,
};

function event<T extends SessionEventType>(
	type: T,
	data: SessionEventMap[T],
	seq = 1,
): SessionEvent {
	return { type, seq: seq as SessionSeq, time: 10, data } as SessionEvent;
}

const instruction = (revision = 1) =>
	event(
		"user/message",
		{
			id: `m-${revision}` as MessageId,
			role: "user",
			content: [{ type: "text", text: "Ask" }],
			source: { kind: "user" },
		},
		revision,
	);

const turnEnd = (turn = 1) =>
	event("turn/end", { turn, reason: { kind: "completed" } });

function deps(overrides: Partial<SidecarRunnerDeps> = {}): SidecarRunnerDeps {
	return {
		route: { provider: "p", model: "m" },
		exclude: { providers: [], models: [], workspaces: [] },
		stateOf: () => EMPTY_STATE,
		cwdOf: () => "/work",
		update: async () => ({ noUpdate: "no-call" as const }),
		write: () => {},
		warn: () => {},
		...overrides,
	};
}

const patch: SidecarPatch = { setOutcome: { text: "Done" } };

describe("SidecarRunner", () => {
	it("calls the model in the trigger's mode and writes the returned patch", async () => {
		const resolved: SidecarPatch = {
			setInstruction: { text: "Ask" },
		};
		const update = vi.fn(async (_input: RequestPatchInput) => resolved);
		const write = vi.fn();
		const runner = new SidecarRunner(deps({ update, write }));

		runner.trigger(session(), instruction());

		await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
		expect(update).toHaveBeenCalledTimes(1);
		expect(update.mock.calls[0][0].mode).toBe("instruction");
		expect(write.mock.calls[0][1]).toEqual({
			...resolved,
			turn: 1,
			revision: 1,
			mode: "instruction",
		});
	});

	it("passes the turn-end mode through", async () => {
		const update = vi.fn(
			async (_input: RequestPatchInput): Promise<SidecarPatch> => ({
				noUpdate: "no-call",
			}),
		);
		const runner = new SidecarRunner(deps({ update }));

		runner.trigger(session(), turnEnd());

		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
		expect(update.mock.calls[0][0]).toMatchObject({
			mode: "turn-end",
			target: { turn: 1 },
		});
	});

	it("marks the outcome call of the finished turn before it runs", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const write = vi.fn();
		const runner = new SidecarRunner(deps({ update, write }));

		runner.trigger(session(), turnEnd());

		expect(write.mock.calls[0][1]).toEqual({
			turn: 1,
			revision: 1,
			outcomeStarted: true,
		});
		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
	});

	it("does not rewrite the outcome marker the state already holds", () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const write = vi.fn();
		const runner = new SidecarRunner(
			deps({
				update,
				write,
				stateOf: () => ({
					...EMPTY_STATE,
					pendingOutcome: { turn: 1, revision: 1 },
				}),
			}),
		);

		runner.trigger(session(), turnEnd());

		expect(write).not.toHaveBeenCalled();
	});

	it("lets a later instruction supersede a queued turn end", async () => {
		let resolve: (value: SidecarPatch) => void = () => {};
		const update = vi.fn(
			(_input: RequestPatchInput) =>
				new Promise<SidecarPatch>((resolveOnce) => {
					resolve = resolveOnce;
				}),
		);
		const write = vi.fn();
		let state = EMPTY_STATE;
		const runner = new SidecarRunner(
			deps({ update, write, stateOf: () => state }),
		);

		runner.trigger(session(), instruction());
		runner.trigger(session(), turnEnd());
		state = {
			...state,
			exchanges: [
				{ turn: 1, revision: 2, user: ["Ask", "New requirement"], agent: null },
			],
		};
		runner.trigger(session(), instruction(2));
		expect(update).toHaveBeenCalledTimes(1);
		expect(update.mock.calls[0][0].mode).toBe("instruction");

		resolve({ setInstruction: { text: "Stale request" } });
		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
		expect(update.mock.calls[1][0]).toMatchObject({
			mode: "instruction",
			target: { turn: 1, revision: 2, user: ["Ask", "New requirement"] },
		});
		expect(write.mock.calls.map(([, value]) => value)).toEqual([
			{ turn: 1, revision: 1, outcomeStarted: true },
			{ turn: 1, revision: 2, requestStarted: true },
		]);
		resolve({ noUpdate: "no-call" });
	});

	it("runs the turn end after an instruction call that was still in flight", async () => {
		let resolve: (value: SidecarPatch) => void = () => {};
		const update = vi.fn(
			(_input: RequestPatchInput) =>
				new Promise<SidecarPatch>((resolveOnce) => {
					resolve = resolveOnce;
				}),
		);
		const runner = new SidecarRunner(deps({ update }));

		runner.trigger(session(), instruction());
		runner.trigger(session(), turnEnd());
		expect(update).toHaveBeenCalledTimes(1);

		resolve({ noUpdate: "no-call" });
		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
		// The request block of the finished turn must not be lost to the turn-end call.
		expect(update.mock.calls[1][0].mode).toBe("turn-end");
		resolve({ noUpdate: "no-call" });
	});

	it("writes the outcome against the turn that ended after a newer turn begins", async () => {
		let state = EMPTY_STATE;
		let resolve: (value: SidecarPatch) => void = () => {};
		const update = vi.fn(
			(_input: RequestPatchInput) =>
				new Promise<SidecarPatch>((done) => {
					resolve = done;
				}),
		);
		const write = vi.fn();
		const runner = new SidecarRunner(
			deps({ stateOf: () => state, update, write }),
		);

		runner.trigger(session(), turnEnd(1));
		state = {
			...state,
			exchanges: [
				...state.exchanges,
				{ turn: 2, revision: 5, user: ["New turn"], agent: null },
			],
		};
		resolve(patch);

		await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
		// The target stays the turn that ended; the newer turn is never summarized in its place.
		expect(update.mock.calls[0][0].target.turn).toBe(1);
		expect(update.mock.calls[0][0].exchanges.map(({ turn }) => turn)).toEqual([
			1,
		]);
		expect(write.mock.calls.map(([, value]) => value)).toEqual([
			{ turn: 1, revision: 1, outcomeStarted: true },
			{ ...patch, turn: 1, revision: 1, mode: "turn-end" },
		]);
	});

	it("keeps the loading marker of a newer turn for a late outcome", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const write = vi.fn();
		const state: SidecarState = {
			...EMPTY_STATE,
			exchanges: [
				{ turn: 1, revision: 3, user: ["Ask"], agent: "Done" },
				{ turn: 2, revision: 5, user: ["New turn"], agent: null },
			],
			pendingRequest: { turn: 2, revision: 5 },
		};
		const runner = new SidecarRunner(
			deps({ stateOf: () => state, update, write }),
		);

		runner.trigger(session(), turnEnd(1));

		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
		expect(update.mock.calls[0][0]).toMatchObject({
			mode: "turn-end",
			target: { turn: 1, revision: 3 },
		});
		expect(write.mock.calls.map(([, value]) => value)).toEqual([
			{ ...patch, turn: 1, revision: 3, mode: "turn-end" },
		]);
	});

	it("discards an outcome whose revision a steer replaced", async () => {
		let state = EMPTY_STATE;
		let resolve: (value: SidecarPatch) => void = () => {};
		const update = vi.fn(
			(_input: RequestPatchInput) =>
				new Promise<SidecarPatch>((done) => {
					resolve = done;
				}),
		);
		const write = vi.fn();
		const runner = new SidecarRunner(
			deps({ stateOf: () => state, update, write }),
		);

		runner.trigger(session(), turnEnd(1));
		state = {
			...state,
			exchanges: [{ turn: 1, revision: 4, user: ["Ask", "More"], agent: null }],
		};
		resolve(patch);
		await new Promise((done) => setTimeout(done, 0));

		// Only the marker of the call that started; the steered revision drops its result.
		expect(write.mock.calls.map(([, value]) => value)).toEqual([
			{ turn: 1, revision: 1, outcomeStarted: true },
		]);
	});

	it("writes the failure notice when the call throws", async () => {
		const warn = vi.fn();
		const write = vi.fn();
		const runner = new SidecarRunner(
			deps({
				update: async () => {
					throw new Error("boom");
				},
				write,
				warn,
			}),
		);

		runner.trigger(session(), instruction());

		await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
		expect(write.mock.calls[0][1]).toEqual({
			updateError: "boom",
			turn: 1,
			revision: 1,
			mode: "instruction",
		});
		expect(warn).toHaveBeenCalledWith("update failed: boom");
	});

	it("settles a call that returns no patch without a failure", async () => {
		const write = vi.fn();
		const runner = new SidecarRunner(deps({ write }));

		runner.trigger(session(), turnEnd());

		await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
		expect(write.mock.calls.at(-1)?.[1]).toEqual({
			noUpdate: "no-call",
			turn: 1,
			revision: 1,
			mode: "turn-end",
		});
	});

	it("makes no call for an excluded session", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const runner = new SidecarRunner(
			deps({
				update,
				stateOf: () => ({ ...EMPTY_STATE, routes: ["acp-agent/opus"] }),
				exclude: { providers: ["acp-agent"], models: [], workspaces: [] },
			}),
		);

		runner.trigger(session(), instruction());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(update).not.toHaveBeenCalled();
	});

	it("makes no call when the session has no exchange to summarize", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const runner = new SidecarRunner(
			deps({
				update,
				stateOf: () => ({ ...EMPTY_STATE, exchanges: [] }),
			}),
		);

		runner.trigger(session(), instruction());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(update).not.toHaveBeenCalled();
	});

	it("makes no call for an excluded current cwd", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const runner = new SidecarRunner(
			deps({
				update,
				cwdOf: () => "/a/b/worktree",
				exclude: { providers: [], models: [], workspaces: ["/a/b"] },
			}),
		);

		runner.trigger(session(), instruction());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(update).not.toHaveBeenCalled();
	});

	it("survives a session removed during the call", async () => {
		const warn = vi.fn();
		const runner = new SidecarRunner(
			deps({
				update: async () => ({ setOutcome: { text: "Done" } }),
				// The in-flight marker lands; the patch write is the one that finds the session gone.
				write: (_session, written) => {
					if (written.outcomeStarted === true) return;
					throw new Error("session removed");
				},
				warn,
			}),
		);

		runner.trigger(session(), turnEnd());

		await vi.waitFor(() =>
			expect(warn).toHaveBeenCalledWith("update failed: session removed"),
		);
	});

	it("aborts an in-flight call on disposal without a failure notice", async () => {
		const update = vi.fn(
			(input: RequestPatchInput) =>
				new Promise<SidecarPatch>((_resolve, reject) => {
					input.signal.addEventListener("abort", () =>
						reject(new Error("aborted")),
					);
				}),
		);
		const warn = vi.fn();
		const write = vi.fn();
		const runner = new SidecarRunner(deps({ update, warn, write }));

		runner.trigger(session(), instruction());
		runner.dispose();

		await vi.waitFor(() =>
			expect(update.mock.calls[0][0].signal.aborted).toBe(true),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(warn).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
	});

	it("ignores triggers after disposal", async () => {
		const update = vi.fn(async (_input: RequestPatchInput) => patch);
		const runner = new SidecarRunner(deps({ update }));

		runner.dispose();
		runner.trigger(session(), instruction());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(update).not.toHaveBeenCalled();
	});

	describe("session title sync", () => {
		const titleSnap = (
			title: string,
			eventSeq: number,
			source: SessionTitleSnapshot["source"] = { kind: "user" },
		): SessionTitleSnapshot => ({
			title,
			messageSeqs: source.kind === "user" ? [] : [1 as SessionSeq],
			source,
			eventSeq: eventSeq as SessionSeq,
			updatedAt: 10,
		});

		const cardWithGoals = (...texts: string[]): SidecarState["card"] => ({
			timeline: texts.map((text, index) => ({
				kind: "goal" as const,
				turn: index + 1,
				text,
			})),
			language: "en",
			problems: [],
			current: null,
			error: null,
			updatedAt: 10,
		});

		it("sets the session title on first goal when none, fallback, or provider is present", async () => {
			const sources: Array<SessionTitleSnapshot | undefined> = [
				undefined,
				titleSnap("Fallback", 2, { kind: "fallback" }),
				titleSnap("Provider", 3, {
					kind: "provider",
					provider: "session-title-first-prompt-llm" as SessionTitleProviderId,
				}),
			];
			for (const current of sources) {
				const rename = vi.fn((_session: Session, text: string) =>
					titleSnap(text, 7),
				);
				const write = vi.fn();
				const runner = new SidecarRunner(
					deps({
						update: async () => ({
							setInstruction: { text: "Ship" },
							goalChange: { action: "set", text: "Ship the sidecar" },
						}),
						write,
						title: { get: () => current, rename },
					}),
				);
				runner.trigger(session(), instruction());
				await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
				expect(rename).toHaveBeenCalledWith(
					expect.anything(),
					"Ship the sidecar",
				);
				expect(write.mock.calls[0][1]).toMatchObject({
					sessionTitle: { title: "Ship the sidecar", eventSeq: 7 },
				});
			}
		});

		it("does not overwrite an existing user, handoff, or fork title on first goal", async () => {
			const rename = vi.fn();
			const write = vi.fn();
			const runner = new SidecarRunner(
				deps({
					update: async () => ({
						setInstruction: { text: "Ship" },
						goalChange: { action: "set", text: "Ship the sidecar" },
					}),
					write,
					title: { get: () => titleSnap("Handoff (1)", 2), rename },
				}),
			);
			runner.trigger(session(), instruction());
			await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
			expect(rename).not.toHaveBeenCalled();
			expect(write.mock.calls[0][1].sessionTitle).toBeUndefined();
		});

		it("updates the session title when the first goal is renamed and Sidecar owns it", async () => {
			const rename = vi.fn((_session: Session, text: string) =>
				titleSnap(text, 11),
			);
			const write = vi.fn();
			const runner = new SidecarRunner(
				deps({
					stateOf: () => ({
						...EMPTY_STATE,
						card: cardWithGoals("Ship the sidecar"),
						sessionTitle: { title: "Ship the sidecar", eventSeq: 7 },
					}),
					update: async () => ({
						setInstruction: { text: "Refine" },
						goalChange: { action: "rename", text: "Ship sidecar titles" },
					}),
					write,
					title: { get: () => titleSnap("Ship the sidecar", 7), rename },
				}),
			);
			runner.trigger(session(), instruction());
			await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
			expect(rename).toHaveBeenCalledWith(
				expect.anything(),
				"Ship sidecar titles",
			);
			expect(write.mock.calls[0][1]).toMatchObject({
				sessionTitle: { title: "Ship sidecar titles", eventSeq: 11 },
			});
		});

		it("writes a first-goal rename over a missing, fallback, or generated title", async () => {
			const snapshots: Array<SessionTitleSnapshot | undefined> = [
				undefined,
				titleSnap("Fallback", 2, { kind: "fallback" }),
				titleSnap("Generated", 3, {
					kind: "provider",
					provider: "session-title-first-prompt-llm" as SessionTitleProviderId,
				}),
			];
			for (const current of snapshots) {
				const rename = vi.fn((_session: Session, text: string) =>
					titleSnap(text, 11),
				);
				const write = vi.fn();
				const runner = new SidecarRunner(
					deps({
						stateOf: () => ({
							...EMPTY_STATE,
							card: cardWithGoals("Ship the sidecar"),
						}),
						update: async () => ({
							setInstruction: { text: "Refine" },
							goalChange: { action: "rename", text: "Ship sidecar titles" },
						}),
						write,
						title: { get: () => current, rename },
					}),
				);
				runner.trigger(session(), instruction());
				await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
				expect(write.mock.calls[0][1]).toMatchObject({
					sessionTitle: { title: "Ship sidecar titles", eventSeq: 11 },
				});
			}
		});

		it("skips rename when someone else set a user title", async () => {
			const snapshots = [
				titleSnap("Custom user title", 9),
				titleSnap("Ship the sidecar", 9),
			];
			for (const current of snapshots) {
				const rename = vi.fn();
				const write = vi.fn();
				const runner = new SidecarRunner(
					deps({
						stateOf: () => ({
							...EMPTY_STATE,
							card: cardWithGoals("Ship the sidecar"),
							sessionTitle: { title: "Ship the sidecar", eventSeq: 7 },
						}),
						update: async () => ({
							setInstruction: { text: "Refine" },
							goalChange: { action: "rename", text: "Ship sidecar titles" },
						}),
						write,
						title: { get: () => current, rename },
					}),
				);
				runner.trigger(session(), instruction());
				await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
				expect(rename).not.toHaveBeenCalled();
			}
		});

		it("skips rename after the goal has been switched and skips replace or resume", async () => {
			const goalMoves: Array<SidecarPatch["goalChange"]> = [
				{ action: "rename", text: "Renamed second goal" },
				{ action: "replace", text: "Switched goal" },
				{ action: "resume", goal: "First goal" },
			];
			for (const goalChange of goalMoves) {
				const rename = vi.fn();
				const write = vi.fn();
				const runner = new SidecarRunner(
					deps({
						stateOf: () => ({
							...EMPTY_STATE,
							card: cardWithGoals("First goal", "Second goal"),
							sessionTitle: { title: "First goal", eventSeq: 7 },
						}),
						update: async () => ({
							setInstruction: { text: "Work" },
							goalChange,
						}),
						write,
						title: { get: () => titleSnap("First goal", 7), rename },
					}),
				);
				runner.trigger(session(), instruction());
				await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
				expect(rename).not.toHaveBeenCalled();
			}
		});

		it("warns and still writes the card patch when title rename throws", async () => {
			const warn = vi.fn();
			const write = vi.fn();
			const runner = new SidecarRunner(
				deps({
					update: async () => ({
						setInstruction: { text: "Ask" },
						goalChange: { action: "set", text: "---" },
					}),
					write,
					warn,
					title: {
						get: () => undefined,
						rename: () => {
							throw new Error("session title must contain visible characters");
						},
					},
				}),
			);
			runner.trigger(session(), instruction());
			await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
			expect(warn).toHaveBeenCalledWith(
				"session title update failed: session title must contain visible characters",
			);
			expect(write.mock.calls[0][1].goalChange).toEqual({
				action: "set",
				text: "---",
			});
			expect(write.mock.calls[0][1].sessionTitle).toBeUndefined();
		});

		it("does not rename when a steered revision supersedes the call", async () => {
			let state = EMPTY_STATE;
			let resolve: (value: SidecarPatch) => void = () => {};
			const rename = vi.fn();
			const runner = new SidecarRunner(
				deps({
					stateOf: () => state,
					update: () =>
						new Promise<SidecarPatch>((done) => {
							resolve = done;
						}),
					title: { get: () => undefined, rename },
				}),
			);
			runner.trigger(session(), instruction(1));
			state = {
				...state,
				exchanges: [
					{ turn: 1, revision: 2, user: ["Ask", "More"], agent: null },
				],
			};
			resolve({
				setInstruction: { text: "Stale" },
				goalChange: { action: "set", text: "Stale goal" },
			});
			await new Promise((done) => setTimeout(done, 0));
			expect(rename).not.toHaveBeenCalled();
		});
	});
});

describe("appendPatch", () => {
	it("writes the paired command records", () => {
		const calls: Array<[type: string, data: unknown]> = [];
		// test double: only `append` is read.
		const fake = {
			append: (type: string, data: unknown) => {
				calls.push([type, data]);
			},
		} as unknown as Session;

		appendPatch(fake, patch);

		expect(calls.map(([type]) => type)).toEqual([
			"command/run",
			"command/done",
		]);
		const run = calls[0][1] as {
			commandId: string;
			name: string;
			args: string;
			source: unknown;
		};
		const done = calls[1][1] as {
			commandId: string;
			kind: string;
			text: string;
		};
		expect(run.name).toBe("sidecar");
		expect(run.args).toBe(JSON.stringify(patch));
		expect(run.source).toEqual({ kind: "user" });
		expect(run.commandId).toMatch(/^sidecar-/);
		expect(done.commandId).toBe(run.commandId);
		expect(done.kind).toBe("success");
		expect(done.text).toBe("Sidecar card updated");
	});
});

describe("shouldTrigger", () => {
	const userMessage = (source: "user" | "system-prompt"): SessionEvent =>
		event("user/message", {
			id: "m1" as MessageId,
			role: "user",
			content: [{ type: "text", text: "hello" }],
			source: source === "user" ? { kind: "user" } : { kind: "system-prompt" },
		});

	it("names the trigger of a human message and of a turn end", () => {
		expect(shouldTrigger(session(), userMessage("user"))).toBe("instruction");
		expect(
			shouldTrigger(
				session(),
				event("turn/end", { turn: 1, reason: { kind: "completed" } }),
			),
		).toBe("turn-end");
	});

	it("ignores synthetic messages and other events", () => {
		expect(shouldTrigger(session(), userMessage("system-prompt"))).toBeNull();
		expect(
			shouldTrigger(session(), event("turn/start", { turn: 1 })),
		).toBeNull();
	});

	it("ignores a turn that did not complete", () => {
		const reasons = [
			{ kind: "aborted", reason: { kind: "user" } },
			{ kind: "blocked" },
			{ kind: "error", error: { message: "boom", code: "X" } },
			{ kind: "max-tokens" },
			{ kind: "interrupted" },
			{ kind: "forked" },
		] as const;
		for (const reason of reasons) {
			expect(
				shouldTrigger(session(), event("turn/end", { turn: 1, reason })),
			).toBeNull();
		}
	});

	it("ignores the events an agent turn emits between its boundaries", () => {
		const insideTurn: SessionEvent[] = [
			event("assistant/message", {
				turn: 1,
				step: 1,
				message: {
					id: "a1" as MessageId,
					role: "assistant",
					content: [{ type: "text", text: "hello" }],
					source: { kind: "model", provider: "p", model: "m" },
				},
				stream: [],
			}),
			event("step/start", { turn: 1, step: 1 }),
			event("step/end", { turn: 1, step: 1 }),
			event("tool/call", {
				turn: 1,
				step: 1,
				callId: "c1" as ToolCallId,
				name: "read",
				arguments: "{}",
			}),
		];
		for (const each of insideTurn) {
			expect(shouldTrigger(session(), each)).toBeNull();
		}
	});

	it("ignores subagent and side sessions", () => {
		expect(shouldTrigger(session("subagent"), userMessage("user"))).toBeNull();
		expect(shouldTrigger(session("side"), userMessage("user"))).toBeNull();
		expect(
			shouldTrigger(
				session("subagent"),
				event("turn/end", { turn: 1, reason: { kind: "completed" } }),
			),
		).toBeNull();
	});
});
