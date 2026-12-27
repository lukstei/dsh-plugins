/**
 * PURPOSE: Unit tests for production DshWorkflowEffectContext (src/effects.ts).
 * CONTRACT: Tests Cordis integration, subagent delegation, abort watching, and filesystem resolution.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Context, Logger } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { SessionEventMap } from "@deepseek-ai/dsh-session/types";
import type { SubagentActivationSpec } from "@deepseek-ai/dsh-subagent";
import { describe, it, test, vi } from "vitest";
import { DshWorkflowEffectContext, SubagentStepError } from "./effects.ts";
import type { SubagentConfig } from "./types.ts";

vi.mock("node:fs/promises", { spy: true });

function createMockDshAgent(cwd: string) {
	const appendedEvents: { type: string; data: unknown }[] = [];
	const followups: unknown[] = [];

	const session = {
		header: { cwd },
		requestHeader() {
			return undefined;
		},
		snapshotEvents() {
			return appendedEvents as SessionEventMap[keyof SessionEventMap][];
		},
		append(type: string, data: unknown) {
			appendedEvents.push({ type, data });
		},
	};

	const agent = {
		id: "test-sess-1",
		session,
		followup(msg: unknown) {
			followups.push(msg);
		},
		whenIdle() {
			return Promise.resolve();
		},
	};

	return { agent, appendedEvents, followups, session };
}

test("watchAbort triggers controller abort on turn/end with aborted reason", () => {
	const listeners: Record<
		string,
		((session: unknown, event: { type: string; data?: unknown }) => void)[]
	> = {};
	const mockCtx = {
		on(
			event: string,
			cb: (session: unknown, event: { type: string; data?: unknown }) => void,
		) {
			if (!listeners[event]) listeners[event] = [];
			listeners[event].push(cb);
			return () => {
				listeners[event] = listeners[event].filter((l) => l !== cb);
			};
		},
	};

	const { agent, session } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const controller = new AbortController();
	const unwatch = effects.watchAbort(controller);

	// Event for different session is ignored
	for (const cb of listeners["session/event"] || []) {
		cb({}, { type: "turn/end", data: { reason: { kind: "aborted" } } });
	}
	assert.equal(controller.signal.aborted, false);

	// Event for this session but different type is ignored
	for (const cb of listeners["session/event"] || []) {
		cb(session, { type: "message/create", data: {} });
	}
	assert.equal(controller.signal.aborted, false);

	// Event for this session with turn/end and aborted reason triggers abort
	for (const cb of listeners["session/event"] || []) {
		cb(session, { type: "turn/end", data: { reason: { kind: "aborted" } } });
	}
	assert.equal(controller.signal.aborted, true);
	assert.deepEqual(controller.signal.reason, { kind: "pause" });

	unwatch();
	assert.equal((listeners["session/event"] || []).length, 0);
});

test("resolveWorkflowFile: finds direct file, with auto extension, in cwd, in .agents/wf, or throws if not found", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-find-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		// 1. Direct file in cwd
		const fileA = path.join(testDir, "direct.yaml");
		await writeFile(fileA, "name: Direct", "utf8");
		assert.equal(await effects.resolveWorkflowFile("direct.yaml"), fileA);

		// 2. Auto extension (.yaml) in cwd
		assert.equal(await effects.resolveWorkflowFile("direct"), fileA);

		// 3. File in cwd/.agents/wf
		const localWfDir = path.join(testDir, ".agents/wf");
		await mkdir(localWfDir, { recursive: true });
		const fileB = path.join(localWfDir, "nested.yml");
		await writeFile(fileB, "name: Nested", "utf8");
		assert.equal(await effects.resolveWorkflowFile("nested.yml"), fileB);
		assert.equal(await effects.resolveWorkflowFile("nested"), fileB);

		// 4. Missing file throws
		await assert.rejects(
			async () => {
				await effects.resolveWorkflowFile("missing.yaml");
			},
			{
				message:
					"Workflow file not found for target 'missing.yaml'. Checked locations relative to cwd and ~/.agents/wf.",
			},
		);
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("readWorkflow reads content from resolved file path", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-read-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		const file = path.join(testDir, "read-test.yaml");
		await writeFile(file, "name: Test Content", "utf8");

		const content = await effects.readWorkflow("read-test.yaml");
		assert.equal(content, "name: Test Content");
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("listWorkflowFiles: scans and sorts workflow files recursively in local scope", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-list-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		const wfDir = path.join(testDir, ".agents/wf");
		await mkdir(path.join(wfDir, "sub"), { recursive: true });

		await writeFile(path.join(wfDir, "b.yaml"), "name: B", "utf8");
		await writeFile(path.join(wfDir, "a.yml"), "name: A", "utf8");
		await writeFile(path.join(wfDir, "sub/c.yaml"), "name: C", "utf8");
		await writeFile(path.join(wfDir, "ignore.txt"), "ignored", "utf8");

		const files = await effects.listWorkflowFiles("local");
		assert.equal(files.length, 3);
		assert.equal(files[0].target, "a.yml");
		assert.equal(files[0].content, "name: A");
		assert.equal(files[1].target, "b.yaml");
		assert.equal(files[1].content, "name: B");
		assert.equal(files[2].target, "sub/c.yaml");
		assert.equal(files[2].content, "name: C");
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("dispatchPrompt creates user message with workflow notice and summary", async () => {
	const { agent, followups } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		ctx: {} as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const outcome = await effects.dispatchPrompt({
		type: "prompt",
		promptText: "Execute step instructions",
		stepLabel: "Step 1 of 3: Planning",
	});
	assert.deepEqual(outcome, { stopped: false });

	assert.equal(followups.length, 1);
	const msg = followups[0] as {
		content: { type: string; text: string }[];
		source: { kind: string; form: string; summary: string };
	};
	assert.equal(msg.content[0].text, "Execute step instructions");
	assert.equal(msg.source.kind, "workflow");
	assert.equal(msg.source.form, "notice");
	assert.equal(msg.source.summary, "Step 1 of 3: Planning");
});

test("dispatchSubagent delegates to subagents service with delivery caller and options", async () => {
	let startActivationArgs: unknown;
	const mockSubagents = {
		startActivation(args: unknown) {
			startActivationArgs = args;
			return Promise.resolve({
				result: Promise.resolve({
					stopReason: "completed",
					output: [{ type: "text", text: "Subagent complete" }],
				}),
			});
		},
	};

	const mockCtx = { subagents: mockSubagents };
	const { agent } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const res = await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1: Subagent",
		promptText: "Do work",
		config: {
			provider: "fork",
			preset: "custom-subagent",
		},
	});

	assert.equal(res.outputText, "Subagent complete");
	assert.ok(startActivationArgs);
	const args = startActivationArgs as SubagentActivationSpec;
	assert.equal(args.provider, "fork");
	assert.equal(args.label, "Step 1: Subagent");
	assert.equal(args.delivery, "caller");
	assert.equal(args.agentPreset, "custom-subagent");
	assert.equal(args.parent, agent);
	assert.deepEqual(args.prompt, [{ type: "text", text: "Do work" }]);
});

test("dispatchSubagent passes agentOptions when model or thinking is configured", async () => {
	let startActivationArgs: unknown;
	const mockSubagents = {
		startActivation(args: unknown) {
			startActivationArgs = args;
			return Promise.resolve({
				result: Promise.resolve({
					stopReason: "completed",
					output: [{ type: "text", text: "Analysis complete" }],
				}),
			});
		},
	};

	const mockCtx = { subagents: mockSubagents };
	const { agent } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		// type-safe: minimal test context mock providing subagents service
		ctx: mockCtx as unknown as Context,
		// type-safe: test agent mock with stubbed session and event log
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1: Subagent",
		promptText: "Analyze repository",
		config: {
			provider: "fork",
			model: "deepseek-reasoner",
			thinking: "high",
		},
	});

	// type-safe: inspecting captured activation request arguments passed to mock
	const args = startActivationArgs as SubagentActivationSpec;
	assert.equal(args.agentOptions?.model, "deepseek-reasoner");
	assert.equal(args.agentOptions?.reasoningEffort, "high");
});

test("dispatchSubagent passes provider to agentOptions when llmProvider is configured", async () => {
	let startActivationArgs: unknown;
	const mockSubagents = {
		startActivation(args: unknown) {
			startActivationArgs = args;
			return Promise.resolve({
				result: Promise.resolve({
					stopReason: "completed",
					output: [{ type: "text", text: "Analysis complete" }],
				}),
			});
		},
	};

	const mockCtx = { subagents: mockSubagents };
	const { agent } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		// type-safe: minimal test context mock providing subagents service
		ctx: mockCtx as unknown as Context,
		// type-safe: test agent mock with stubbed session and event log
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1 of 1: Subagent",
		promptText: "Analyze repository",
		config: {
			provider: "spawn",
			llmProvider: "acp-codex-acp",
			model: "gpt-6.1-sol",
			thinking: "medium",
		},
	});

	// type-safe: inspecting captured activation request arguments passed to mock
	const args = startActivationArgs as SubagentActivationSpec;
	assert.equal(args.provider, "spawn");
	assert.equal(args.agentPreset, undefined);
	assert.equal(args.agentOptions?.provider, "acp-codex-acp");
	assert.equal(args.agentOptions?.model, "gpt-6.1-sol");
	assert.equal(args.agentOptions?.reasoningEffort, "medium");
});

test("dispatchSubagent opens durable save_output contract, collects saved string outputs, and closes contract", async () => {
	let startActivationArgs: { childId?: string } | undefined;
	const parentEvents: { type: string; data: unknown }[] = [];
	const mockSubagents = {
		getProvider() {
			return { continuable: true, capabilities: { agentPreset: true } };
		},
		startActivation(args: { childId?: string }) {
			startActivationArgs = args;
			// Simulate child calling save_output during its turn
			if (args.childId) {
				parentEvents.push({
					type: "command/run",
					data: {
						commandId: "cmd-save-1",
						name: "wf-subagent-output",
						args: JSON.stringify({
							kind: "value",
							childId: args.childId,
							runId: "run-1",
							stepKey: "step-0",
							name: "findings",
							value: "No smells found",
						}),
						source: { kind: "user" },
					},
				});
			}
			return Promise.resolve({
				result: Promise.resolve({
					stopReason: "completed",
					output: [{ type: "text", text: "Scan complete" }],
				}),
			});
		},
	};

	const mockCtx = { subagents: mockSubagents };
	const { agent } = createMockDshAgent("/tmp");
	const session = agent.session as unknown as {
		append: (type: string, data: unknown) => void;
		snapshotEvents: () => typeof parentEvents;
	};
	session.append = (type: string, data: unknown) => {
		parentEvents.push({ type, data });
	};
	session.snapshotEvents = () => parentEvents;
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const output = await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1 of 1: Scan",
		promptText: "Scan antipatterns",
		config: {},
		outputs: {
			findings: { type: "string" },
			report: { type: "file", path: "report.md", base: "workspace" },
		},
		outputContract: { runId: "run-1", stepKey: "step-0" },
	});

	assert.ok(startActivationArgs?.childId);
	assert.equal(output.outputText, "Scan complete");
	assert.deepEqual(output.structured, {
		findings: "No smells found",
	});
	const contracts = parentEvents
		.filter(
			(e) =>
				e.type === "command/run" &&
				(e.data as { name?: string }).name === "wf-subagent-output",
		)
		.map((e) => JSON.parse((e.data as { args: string }).args));
	assert.equal(contracts[0]?.kind, "contract");
	assert.equal(contracts[0]?.active, true);
	assert.deepEqual(contracts[0]?.allowedNames, ["findings"]);
	assert.equal(contracts.at(-1)?.kind, "contract");
	assert.equal(contracts.at(-1)?.active, false);
});

test("dispatchSubagent pauses workflow when subagent is aborted", async () => {
	const mockSubagents = {
		startActivation() {
			return Promise.resolve({
				result: Promise.resolve({
					stopReason: "aborted",
					output: [],
				}),
			});
		},
	};

	const mockCtx = {
		on() {
			return () => {};
		},
		subagents: mockSubagents,
	};
	const { agent } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const controller = new AbortController();
	effects.watchAbort(controller);

	const output = await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1: Subagent",
		promptText: "Do work",
		config: {},
	});

	assert.equal(output.outputText, "");
	assert.equal(controller.signal.aborted, true);
	assert.deepEqual(controller.signal.reason, { kind: "pause" });
});

test("logInfo and logWarn call the logger when present", () => {
	const logged: string[] = [];
	const logger = {
		info(msg: string) {
			logged.push(`info: ${msg}`);
		},
		warn(msg: string) {
			logged.push(`warn: ${msg}`);
		},
	} as unknown as Logger;

	const { agent } = createMockDshAgent("/tmp");
	const effectsWithLog = new DshWorkflowEffectContext({
		ctx: {} as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
		log: logger,
	});

	effectsWithLog.logInfo("System info");
	effectsWithLog.logWarn("System warning");

	assert.deepEqual(logged, ["info: System info", "warn: System warning"]);

	// Without logger: should not throw
	const effectsNoLog = new DshWorkflowEffectContext({
		ctx: {} as unknown as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});
	effectsNoLog.logInfo("System info");
	effectsNoLog.logWarn("System warning");
});

test("resolveOutputPath and checkFileWritten validation", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-files-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		// 1. Workspace base
		const wsPath = effects.resolveOutputPath(
			"artifacts/report.md",
			"workspace",
		);
		assert.equal(wsPath, path.resolve(testDir, "artifacts/report.md"));

		// 2. Scratch base
		const scratchPath = effects.resolveOutputPath("notes.txt", "scratch");
		assert.equal(
			scratchPath,
			path.resolve(testDir, ".agents/scratch", agent.id, "notes.txt"),
		);
		assert.equal(
			effects.resolveOutputPath("artifacts/report.md", "scratch"),
			path.resolve(testDir, ".agents/scratch", agent.id, "artifacts/report.md"),
		);

		// 2b. Scratch output escapes are refused, not resolved.
		for (const escaping of [
			"/tmp/escape.md",
			"../escape.md",
			"a/../../escape.md",
		]) {
			assert.throws(
				() => effects.resolveOutputPath(escaping, "scratch"),
				/resolves outside the session scratch directory/,
			);
		}

		// 3. checkFileWritten: non-existent file
		assert.equal(await effects.checkFileWritten(wsPath), false);

		// 4. checkFileWritten: 0-byte file returns false
		await mkdir(path.dirname(wsPath), { recursive: true });
		await writeFile(wsPath, "", "utf8");
		assert.equal(await effects.checkFileWritten(wsPath), false);

		// 5. checkFileWritten: non-empty file returns true
		await writeFile(wsPath, "Some content", "utf8");
		assert.equal(await effects.checkFileWritten(wsPath), true);
		const snap = await effects.snapshotFile(wsPath);
		assert.ok(snap !== undefined);
		assert.equal(await effects.checkFileWritten(wsPath, snap), false);
		await writeFile(wsPath, "Updated content with more bytes", "utf8");
		assert.equal(await effects.checkFileWritten(wsPath, snap), true);
		assert.equal(await effects.checkFileWritten(testDir), false);
		assert.equal(await effects.snapshotFile(testDir), undefined);
		assert.equal(
			await effects.checkFileWritten(path.join(wsPath, "child")),
			false,
		);

		for (const error of [
			Object.assign(new Error("Permission denied"), { code: "EACCES" }),
			Object.assign(new Error("I/O failure"), { code: "EIO" }),
			null,
			"stat failed",
		]) {
			vi.mocked(stat).mockRejectedValueOnce(error);
			await assert.rejects(
				effects.checkFileWritten(wsPath),
				(err) => err === error,
			);
		}
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("scratch paths refuse a session id that is not one path segment", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-unsafe-id-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		agent.id = "..";
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		assert.throws(
			() => effects.resolveOutputPath("notes.txt", "scratch"),
			/is not a session id/,
		);
		await assert.rejects(
			effects.ensureScratchDirectory(),
			/is not a session id/,
		);
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("ensureScratchDirectory creates base, .gitignore, and session directories", async () => {
	const testDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-scratch-"));
	try {
		const { agent } = createMockDshAgent(testDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => agent.session.header.cwd },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		for (const code of ["EACCES", "ENOTDIR", "EIO"]) {
			const error = Object.assign(new Error("Scratch stat failed"), { code });
			vi.mocked(stat).mockRejectedValueOnce(error);
			await assert.rejects(
				effects.ensureScratchDirectory(),
				(err) => err === error,
			);
		}

		const sessionScratch = await effects.ensureScratchDirectory();
		assert.equal(
			sessionScratch,
			path.resolve(testDir, ".agents/scratch", agent.id),
		);

		// Subsequent call should safely reuse existing base
		const secondCall = await effects.ensureScratchDirectory();
		assert.equal(secondCall, sessionScratch);
	} finally {
		await rm(testDir, { recursive: true, force: true });
	}
});

test("validateSubagentRoute validates subagent provider, agentOptions, presets, and LLM routes", async () => {
	const mockProviders: Record<
		string,
		{
			capabilities: { agentOptions: boolean; agentPreset: boolean };
			inheritsParentContext?: boolean;
		}
	> = {
		spawn: { capabilities: { agentOptions: true, agentPreset: true } },
		fork: {
			capabilities: { agentOptions: true, agentPreset: false },
			inheritsParentContext: true,
		},
		acp: { capabilities: { agentOptions: false, agentPreset: false } },
	};
	const mockLlm = {
		catalogLookups: 0,
		listProviders() {
			return [
				{ id: "acp-codex-acp", name: "Codex ACP" },
				{ id: "deepseek", name: "DeepSeek" },
				{ id: "empty-catalog", name: "Empty Catalog" },
				{ id: "failing-catalog", name: "Failing Catalog" },
				{ id: "slow-catalog", name: "Slow Catalog" },
			];
		},
		async listModels(provider: string) {
			mockLlm.catalogLookups += 1;
			if (provider === "slow-catalog") {
				return new Promise<never>(() => {});
			}
			if (provider === "failing-catalog") {
				throw new Error("catalog probe failed");
			}
			if (provider === "empty-catalog") return [];
			if (provider === "deepseek") {
				return [{ id: "deepseek-chat", name: "DeepSeek Chat" }];
			}
			if (provider === "acp-codex-acp") {
				return [{ id: "gpt-6.1-sol", name: "GPT 6.1 Sol" }];
			}
			return [];
		},
		resolveCallConfig(
			config: {
				provider: string;
				model: string;
				reasoningEffort?: string;
			},
			signal?: AbortSignal,
		) {
			if (signal !== undefined) signal.throwIfAborted();
			if (config.model === "unknown-model") {
				throw new Error(
					`Model '${config.model}' not found on provider '${config.provider}'`,
				);
			}
			if (config.reasoningEffort === "ultra") {
				throw new Error(
					`Reasoning effort '${config.reasoningEffort}' unsupported`,
				);
			}
			return Promise.resolve(config);
		},
	};
	const mockPresets = {
		readDocument(id: string) {
			if (id === "missing-preset") {
				throw new Error(`Preset '${id}' not found`);
			}
			return Promise.resolve({ id, description: "Valid preset" });
		},
	};
	const mockCtx = {
		subagents: {
			getProvider(name: string) {
				return mockProviders[name];
			},
		},
		get(name: string) {
			if (name === "llm") return mockLlm;
			if (name === "agentPresets") return mockPresets;
			return undefined;
		},
	};
	const { agent } = createMockDshAgent("/tmp");
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: {
			...agent,
			options: {},
			model: {
				current: () => ({ provider: "deepseek", model: "parent-unlisted" }),
			},
		} as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	// 1. Success on valid route
	const validRes = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "acp-codex-acp",
		model: "gpt-6.1-sol",
		thinking: "high",
	});
	assert.deepEqual(validRes, { valid: true });

	// 2. Unregistered subagent provider
	const unregSubagent = await effects.validateSubagentRoute({
		provider: "nonexistent",
	});
	assert.equal(unregSubagent.valid, false);
	assert.match(
		unregSubagent.message,
		/Subagent provider 'nonexistent' is not registered/,
	);

	// 3. Provider does not support agentOptions
	const noOptions = await effects.validateSubagentRoute({
		provider: "acp",
		model: "some-model",
	});
	assert.equal(noOptions.valid, false);
	assert.match(noOptions.message, /does not support custom model options/);

	// 4. Provider does not support independent agentPreset
	const noPreset = await effects.validateSubagentRoute({
		provider: "fork",
		preset: "custom-preset",
	});
	assert.equal(noPreset.valid, false);
	assert.match(
		noPreset.message,
		/does not support independent agent preset selection/,
	);

	// 5. Missing preset
	const missingPreset = await effects.validateSubagentRoute({
		provider: "spawn",
		preset: "missing-preset",
	});
	assert.equal(missingPreset.valid, false);
	assert.match(
		missingPreset.message,
		/Agent preset 'missing-preset' not found/,
	);

	// 6. Unregistered LLM provider
	const unregLlm = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "bogus-adapter",
		model: "some-model",
	});
	assert.equal(unregLlm.valid, false);
	assert.match(
		unregLlm.message,
		/LLM provider 'bogus-adapter' is not registered/,
	);

	// 7. Unknown model
	const unregModel = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "acp-codex-acp",
		model: "unknown-model",
	});
	assert.equal(unregModel.valid, false);
	assert.match(
		unregModel.message,
		/Model 'unknown-model' is not available on LLM provider 'acp-codex-acp'; available models: gpt-6\.1-sol/,
	);

	// 7b. An unlisted model on the inherited provider is rejected by the catalog
	const unlistedInherited = await effects.validateSubagentRoute({
		provider: "spawn",
		model: "wf",
	});
	assert.equal(unlistedInherited.valid, false);
	assert.match(
		unlistedInherited.message,
		/Model 'wf' is not available on LLM provider 'deepseek'; available models: deepseek-chat/,
	);

	// 7c. Empty or failing catalogs fall back to resolveCallConfig
	const emptyCatalog = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "empty-catalog",
		model: "pass-through",
	});
	assert.deepEqual(emptyCatalog, { valid: true });
	const failingCatalog = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "failing-catalog",
		model: "pass-through",
	});
	assert.deepEqual(failingCatalog, { valid: true });
	const emptyCatalogRejected = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "empty-catalog",
		model: "pass-through",
		thinking: "ultra",
	});
	assert.equal(emptyCatalogRejected.valid, false);
	assert.match(
		emptyCatalogRejected.message,
		/Reasoning effort 'ultra' unsupported/,
	);
	const failingCatalogRejected = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "failing-catalog",
		model: "unknown-model",
	});
	assert.equal(failingCatalogRejected.valid, false);
	assert.match(
		failingCatalogRejected.message,
		/Model 'unknown-model' not found/,
	);

	// 7d. A thinking-only override inherits the parent route and skips the catalog check
	const inheritedThinking = await effects.validateSubagentRoute({
		provider: "spawn",
		thinking: "high",
	});
	assert.deepEqual(inheritedThinking, { valid: true });

	// 8. Unsupported reasoning effort
	const unregThinking = await effects.validateSubagentRoute({
		provider: "spawn",
		llmProvider: "acp-codex-acp",
		model: "gpt-6.1-sol",
		thinking: "ultra",
	});
	assert.equal(unregThinking.valid, false);
	assert.match(unregThinking.message, /Reasoning effort 'ultra' unsupported/);

	// 9. Cancellation stops waiting for a slow catalog lookup
	const abortedBefore = new AbortController();
	abortedBefore.abort();
	const lookupsBefore = mockLlm.catalogLookups;
	const preAborted = await Promise.race([
		effects.validateSubagentRoute(
			{
				provider: "spawn",
				llmProvider: "slow-catalog",
				model: "pass-through",
			},
			abortedBefore.signal,
		),
		new Promise<"timeout">((resolve) => setImmediate(() => resolve("timeout"))),
	]);
	assert.ok(
		preAborted !== "timeout",
		"validation started a lookup after abort",
	);
	assert.equal(preAborted.valid, false);
	assert.equal(mockLlm.catalogLookups, lookupsBefore);

	const controller = new AbortController();
	const pendingValidation = effects.validateSubagentRoute(
		{
			provider: "spawn",
			llmProvider: "slow-catalog",
			model: "pass-through",
		},
		controller.signal,
	);
	controller.abort();
	const settled = await Promise.race([
		pendingValidation,
		new Promise<"timeout">((resolve) => setImmediate(() => resolve("timeout"))),
	]);
	assert.ok(
		settled !== "timeout",
		"validation waited for the slow catalog lookup",
	);
	assert.equal(settled.valid, false);
});

test("uses ctx.workingDirectory.get instead of stale session.header.cwd after directory change", async () => {
	const initialDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-init-"));
	const movedDir = await mkdtemp(path.join(tmpdir(), "dsh-effects-moved-"));
	try {
		const movedWfDir = path.join(movedDir, ".agents/wf");
		await mkdir(movedWfDir, { recursive: true });
		const movedWfFile = path.join(movedWfDir, "moved.yaml");
		await writeFile(
			movedWfFile,
			`name: Moved
steps:
  - print: ok`,
			"utf8",
		);

		const { agent } = createMockDshAgent(initialDir);
		const effects = new DshWorkflowEffectContext({
			ctx: {
				workingDirectory: { get: () => movedDir },
			} as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		assert.equal(await effects.resolveWorkflowFile("moved.yaml"), movedWfFile);
		const listed = await effects.listWorkflowFiles("local");
		assert.deepEqual(
			listed.map((entry) => entry.target),
			["moved.yaml"],
		);
		assert.equal(
			effects.resolveOutputPath("out.md", "workspace"),
			path.resolve(movedDir, "out.md"),
		);
		assert.equal(
			await effects.ensureScratchDirectory(),
			path.resolve(movedDir, ".agents/scratch", agent.id),
		);
	} finally {
		await rm(initialDir, { recursive: true, force: true });
		await rm(movedDir, { recursive: true, force: true });
	}
});

function createTurnOutcomeAgent(
	outcomes: readonly SessionEventMap["turn/end"]["reason"][],
) {
	const events: { type: string; data: unknown }[] = [];
	const agent = {
		id: "turn-outcome-sess",
		session: {
			header: { cwd: "/tmp" },
			requestHeader() {
				return undefined;
			},
			snapshotEvents() {
				return events;
			},
			append(type: string, data: unknown) {
				events.push({ type, data });
			},
		},
		followup() {
			for (const reason of outcomes) {
				events.push({ type: "turn/end", data: { turn: 1, reason } });
			}
		},
		whenIdle() {
			return Promise.resolve();
		},
	};
	return agent;
}

test("dispatchPrompt fails when the waited-for turn ended in error", async () => {
	const agent = createTurnOutcomeAgent([
		{
			kind: "error",
			error: { message: "Upstream 500", code: "PROVIDER_ERROR" },
		},
	]);
	const effects = new DshWorkflowEffectContext({
		ctx: {} as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await assert.rejects(
		effects.dispatchPrompt({
			type: "prompt",
			stepLabel: "Step 1 of 1: Work",
			promptText: "Do work",
		}),
		/Agent turn failed: Upstream 500 \(PROVIDER_ERROR\)/,
	);
});

test("dispatchPrompt fails when the last turn hit max-tokens", async () => {
	const agent = createTurnOutcomeAgent([{ kind: "max-tokens" }]);
	const effects = new DshWorkflowEffectContext({
		ctx: {} as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await assert.rejects(
		effects.dispatchPrompt({
			type: "prompt",
			stepLabel: "Step 1 of 1: Work",
			promptText: "Do work",
		}),
		/max-tokens/,
	);
});

test("dispatchPrompt fails when the turn was blocked before it ran", async () => {
	const agent = createTurnOutcomeAgent([{ kind: "blocked" }]);
	const effects = new DshWorkflowEffectContext({
		ctx: {} as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await assert.rejects(
		effects.dispatchPrompt({
			type: "prompt",
			stepLabel: "Step 1 of 1: Work",
			promptText: "Do work",
		}),
		/blocked before it ran/,
	);
});

test("dispatchPrompt ignores a max-tokens turn that a later turn completed", async () => {
	const agent = createTurnOutcomeAgent([
		{ kind: "max-tokens" },
		{ kind: "completed" },
	]);
	const effects = new DshWorkflowEffectContext({
		ctx: {} as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	await effects.dispatchPrompt({
		type: "prompt",
		stepLabel: "Step 1 of 1: Work",
		promptText: "Do work",
	});
});

test("dispatchPrompt reports an aborted turn as stopped", async () => {
	const agent = createTurnOutcomeAgent([
		{ kind: "aborted", reason: { kind: "user" } },
	]);
	const effects = new DshWorkflowEffectContext({
		ctx: {} as Context,
		agent: agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const outcome = await effects.dispatchPrompt({
		type: "prompt",
		stepLabel: "Step 1 of 1: Work",
		promptText: "Do work",
	});
	assert.deepEqual(outcome, { stopped: true });
});

test.each(["error", "max-tokens", "refusal"] as const)(
	"dispatchSubagent throws a step error for stop reason %s",
	async (stopReason) => {
		const mockSubagents = {
			startActivation() {
				return Promise.resolve({
					childId: "child-42",
					result: Promise.resolve({
						stopReason,
						output: [],
						diagnostic: "provider detail",
					}),
				});
			},
		};
		const effects = new DshWorkflowEffectContext({
			ctx: { subagents: mockSubagents } as unknown as Context,
			agent: createMockDshAgent("/tmp").agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

		await assert.rejects(
			effects.dispatchSubagent({
				type: "subagent",
				stepLabel: "Step 1 of 1: Sub",
				promptText: "Do work",
				config: {},
			}),
			(error: unknown) =>
				error instanceof SubagentStepError &&
				error.stopReason === stopReason &&
				error.childId === "child-42" &&
				error.diagnostic === "provider detail",
		);
	},
);

test("dispatchSubagent starts a fresh activation even when resumeChildId is passed (R2b)", async () => {
	let startActivationArgs: SubagentActivationSpec | undefined;
	let sendMessageCalled = false;
	const mockCtx = {
		subagents: {
			startActivation(args: SubagentActivationSpec) {
				startActivationArgs = args;
				return Promise.resolve({
					childId: "fresh-child",
					result: Promise.resolve({
						stopReason: "completed",
						output: [{ type: "text", text: "fresh ok" }],
					}),
				});
			},
			async sendMessage() {
				sendMessageCalled = true;
				throw new Error("should not call sendMessage");
			},
		},
	};
	const effects = new DshWorkflowEffectContext({
		ctx: mockCtx as unknown as Context,
		agent: createMockDshAgent("/tmp").agent as unknown as Agent,
		modelShortcuts: {},
		subagentWith: ["agents-md", "skills"],
	});

	const result = await effects.dispatchSubagent({
		type: "subagent",
		stepLabel: "Step 1 of 1: Sub",
		promptText: "Continue",
		config: {},
		resumeChildId: "child-7",
	});

	assert.equal(sendMessageCalled, false);
	assert.equal(startActivationArgs?.childId, undefined);
	assert.equal(startActivationArgs?.delivery, "caller");
	assert.equal(result.outputText, "fresh ok");
});

test("canContinueSubagent follows the provider's continuable support", () => {
	const lookups: string[] = [];
	const makeEffects = (provider: unknown) =>
		new DshWorkflowEffectContext({
			ctx: {
				subagents: {
					getProvider: (name: string) => {
						lookups.push(name);
						return provider;
					},
				},
			} as unknown as Context,
			agent: createMockDshAgent("/tmp").agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: ["agents-md", "skills"],
		});

	assert.equal(
		makeEffects({
			continuable: true,
		}).canContinueSubagent({}),
		true,
	);
	assert.equal(makeEffects({ start: () => {} }).canContinueSubagent({}), false);
	assert.equal(makeEffects(undefined).canContinueSubagent({}), false);
	assert.equal(
		makeEffects({
			continuable: true,
		}).canContinueSubagent({ provider: "custom" }),
		true,
	);
	// The configured provider must be resolved, not a constant.
	assert.deepEqual(lookups, ["spawn", "spawn", "spawn", "custom"]);
});

describe("dispatchSubagent capability defaults", () => {
	const doc = {
		name: "base",
		content:
			"- id: instr\n  name: '@deepseek-ai/dsh-agent-instructions'\n- id: ts\n  name: '@deepseek-ai/dsh-tool-skill'\n- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n",
	};

	async function run(
		subagentWith: Array<"agents-md" | "skills">,
		config: SubagentConfig,
		{
			inherits = false,
			agentPresetCapability = true,
			composedPreset,
			content = doc.content,
			defaultId = "base",
			registry = true,
			readFails = false,
			readFailsFor = [],
			documents = {},
			resume,
		}: {
			inherits?: boolean;
			agentPresetCapability?: boolean;
			composedPreset?: string;
			content?: string;
			defaultId?: string | null;
			registry?: boolean;
			readFails?: boolean;
			readFailsFor?: readonly string[];
			documents?: Readonly<Record<string, string>>;
			resume?: {
				readonly childId: string;
				readonly presetId: string;
				readonly presetBase?: string;
				readonly presetDropped?: readonly ("agents-md" | "skills")[];
			};
		} = {},
	) {
		let started: SubagentActivationSpec | undefined;
		let sentTo: string | undefined;
		const childEvents: { type: string; data: unknown }[] = [];
		const childAgent = {
			session: { snapshotEvents: () => childEvents },
			whenIdle: async () => {},
		};
		const registered: Array<{
			id: string;
			plugins: Array<{ name: string }>;
		}> = [];
		const warnings: string[] = [];
		const readIds: string[] = [];
		const ids = new Set<string>();
		const presets = {
			defaultId: defaultId ?? undefined,
			readDocument: (agentPreset: string) => {
				readIds.push(agentPreset);
				return readFails || readFailsFor.includes(agentPreset)
					? Promise.reject(new Error("preset unavailable"))
					: Promise.resolve({
							...doc,
							content: documents[agentPreset] ?? content,
						});
			},
			register: (def: { id: string; plugins: Array<{ name: string }> }) => {
				ids.add(def.id);
				registered.push(def);
				return Promise.resolve(() => Promise.resolve());
			},
			list: () => Promise.resolve([...ids].map((id) => ({ id }))),
			composedPreset: () => composedPreset,
		};
		const ctx = {
			subagents: {
				getProvider: () => ({
					capabilities: { agentPreset: agentPresetCapability },
					inheritsParentContext: inherits,
				}),
				startActivation: (spec: SubagentActivationSpec) => {
					started = spec;
					return Promise.resolve({
						result: Promise.resolve({
							stopReason: "completed",
							output: [{ type: "text", text: "ok" }],
						}),
					});
				},
				sendMessage: async (_sender: unknown, targetId: string) => {
					sentTo = targetId;
					childEvents.push(
						{ type: "turn/start", data: {} },
						{ type: "user/message", data: { id: "msg-1" } },
						{
							type: "assistant/message",
							data: { message: { content: [{ type: "text", text: "ok" }] } },
						},
						{ type: "turn/end", data: { reason: { kind: "completed" } } },
					);
					return "msg-1";
				},
			},
			get: (name: string) =>
				name === "agentPresets" && registry
					? presets
					: name === "agents"
						? {
								get: (id: string) => (sentTo === id ? childAgent : undefined),
							}
						: undefined,
		};
		const { agent } = createMockDshAgent("/tmp");
		const logger = {
			info: () => {},
			warn: (message: string) => warnings.push(message),
			error: () => {},
			debug: () => {},
		} as unknown as Logger;
		const effects = new DshWorkflowEffectContext({
			ctx: ctx as unknown as Context,
			agent: agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith,
			log: logger,
		});
		await effects.dispatchSubagent({
			type: "subagent",
			stepLabel: "s",
			promptText: "p",
			config,
			...(resume === undefined
				? {}
				: {
						resumeChildId: resume.childId,
						resumePresetId: resume.presetId,
						...(resume.presetBase === undefined
							? {}
							: { resumePresetBase: resume.presetBase }),
						...(resume.presetDropped === undefined
							? {}
							: { resumePresetDropped: resume.presetDropped }),
					}),
		});
		return { started, sentTo, registered, warnings, readIds };
	}

	it("starts on a preset without agents-md and skills by default", async () => {
		const { started, registered, warnings } = await run([], {
			provider: "spawn",
		});
		assert.match(started?.agentPreset ?? "", /^base~/);
		assert.deepEqual(
			registered[0].plugins.map((p) => p.name),
			["@deepseek-ai/dsh-tool-fs"],
		);
		assert.deepEqual(warnings, []);
	});

	it("derives from the runner's composed preset when the step names none", async () => {
		const { started } = await run(
			[],
			{ provider: "spawn" },
			{ composedPreset: "session" },
		);
		assert.match(started?.agentPreset ?? "", /^session~/);
	});

	it("uses the step's own preset as the base", async () => {
		const { started } = await run([], {
			provider: "spawn",
			preset: "reviewer",
		});
		assert.match(started?.agentPreset ?? "", /^reviewer~/);
	});

	it("keeps what the step lists in `with`, overriding the config default", async () => {
		const { registered } = await run([], {
			provider: "spawn",
			with: ["skills"],
		});
		assert.deepEqual(
			registered[0].plugins.map((p) => p.name),
			["@deepseek-ai/dsh-tool-skill", "@deepseek-ai/dsh-tool-fs"],
		);
	});

	it("keeps what the config default lists", async () => {
		const { started, registered } = await run(["agents-md", "skills"], {
			provider: "spawn",
		});
		assert.equal(started?.agentPreset, undefined);
		assert.equal(registered.length, 0);
	});

	it("does not touch fork subagents, which inherit the parent context", async () => {
		const { started, registered, warnings } = await run(
			[],
			{ provider: "fork" },
			// the shipped fork provider declares both no preset support and an inherited context
			{ inherits: true, agentPresetCapability: false },
		);
		assert.equal(started?.agentPreset, undefined);
		assert.equal(registered.length, 0);
		assert.deepEqual(warnings, []);
	});

	it("treats an inherited context as a fork even when the provider accepts presets", async () => {
		const { started, warnings } = await run(
			[],
			{ provider: "fork" },
			{ inherits: true, agentPresetCapability: true },
		);
		assert.equal(started?.agentPreset, undefined);
		assert.deepEqual(warnings, []);
	});

	it("warns when the base preset has no row for a requested capability", async () => {
		const { started, warnings } = await run(
			[],
			{ provider: "spawn" },
			{ content: "- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n" },
		);
		assert.equal(started?.agentPreset, "base");
		assert.equal(warnings.length, 2);
		assert.match(warnings[0], /'agents-md' matched no plugin row in base/);
		assert.match(warnings[1], /'skills' matched no plugin row in base/);
	});

	it("warns when no base preset can be determined", async () => {
		const { started, warnings } = await run(
			[],
			{ provider: "spawn" },
			{ defaultId: null },
		);
		assert.equal(started?.agentPreset, undefined);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /no base preset to derive from/);
	});

	it("warns when the preset registry is unavailable", async () => {
		const { started, warnings } = await run(
			[],
			{ provider: "spawn" },
			{ registry: false },
		);
		assert.equal(started?.agentPreset, undefined);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /'agentPresets' is unavailable/);
	});

	it("restores the recorded derived preset id instead of deriving a new one", async () => {
		const { started, sentTo, registered } = await run(
			[],
			{ provider: "spawn" },
			{ resume: { childId: "child-1", presetId: "base~old-1" } },
		);
		assert.equal(started?.agentPreset, "base~old-1");
		assert.equal(started?.childId, undefined);
		assert.equal(sentTo, undefined);
		assert.equal(registered.length, 1);
		assert.equal(registered[0].id, "base~old-1");
	});

	it("restores on the recorded base and capability set, not the step's", async () => {
		const { started, sentTo, registered, readIds } = await run(
			[],
			{ provider: "spawn" },
			{
				resume: {
					childId: "child-1",
					presetId: "session~old-1",
					presetBase: "session",
					presetDropped: ["agents-md"],
				},
			},
		);
		assert.equal(started?.agentPreset, "session~old-1");
		assert.equal(started?.childId, undefined);
		assert.equal(sentTo, undefined);
		assert.equal(registered[0].id, "session~old-1");
		assert.deepEqual(readIds, ["session"]);
		assert.deepEqual(
			registered[0].plugins.map((plugin) => plugin.name),
			["@deepseek-ai/dsh-tool-skill", "@deepseek-ai/dsh-tool-fs"],
			"skills survive because the recorded composition only dropped agents-md",
		);
	});

	it("falls back to a fresh child on the recorded capabilities when the restore fails", async () => {
		const { started, registered, warnings } = await run(
			[],
			{ provider: "spawn" },
			{
				readFailsFor: ["gone"],
				resume: {
					childId: "child-1",
					presetId: "gone~old-1",
					presetBase: "gone",
					presetDropped: ["skills"],
				},
			},
		);
		assert.equal(
			started?.childId,
			undefined,
			"a fresh child must not reuse the failed child id",
		);
		assert.match(started?.agentPreset ?? "", /^base~/);
		assert.equal(registered.length, 1);
		assert.equal(
			JSON.stringify(registered[0].plugins).includes(
				"@deepseek-ai/dsh-tool-skill",
			),
			false,
			"the fallback still drops the recorded capability",
		);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /could not restore derived preset 'gone~old-1'/);
	});

	it("does not record a stable default preset as a derived preset", async () => {
		const presets = {
			defaultId: "lukas",
			readDocument: () =>
				Promise.resolve({
					name: "Minimal",
					content: "- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n",
				}),
			register: () => Promise.reject(new Error("must not register")),
			list: () => Promise.resolve([]),
			composedPreset: () => undefined,
		};
		const ctx = {
			subagents: {
				getProvider: () => ({
					capabilities: { agentPreset: true },
					inheritsParentContext: false,
				}),
				startActivation: () =>
					Promise.resolve({
						childId: "child-1",
						result: Promise.resolve({
							stopReason: "error",
							output: [],
							diagnostic: "boom",
						}),
					}),
			},
			get: (name: string) => (name === "agentPresets" ? presets : undefined),
		};
		const effects = new DshWorkflowEffectContext({
			ctx: ctx as unknown as Context,
			agent: createMockDshAgent("/tmp").agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: [],
		});
		let failure: SubagentStepError | undefined;
		await assert.rejects(
			effects.dispatchSubagent({
				type: "subagent",
				stepLabel: "s",
				promptText: "p",
				config: {},
			}),
			(error: unknown) => {
				if (!(error instanceof SubagentStepError)) return false;
				failure = error;
				return true;
			},
		);
		assert.equal(failure?.presetId, undefined);
		assert.equal(failure?.presetBase, undefined);
		assert.equal(failure?.presetDropped, undefined);
	});

	it("retries a failed release instead of dropping the derived presets", async () => {
		let fail = true;
		let attempts = 0;
		const presets = {
			defaultId: "base",
			readDocument: () =>
				Promise.resolve({ name: "base", content: doc.content }),
			register: () =>
				Promise.resolve(async () => {
					attempts++;
					if (fail) {
						fail = false;
						throw new Error("unregister failed");
					}
				}),
			list: () => Promise.resolve([]),
			composedPreset: () => "base",
		};
		const ctx = {
			subagents: {
				getProvider: () => ({
					capabilities: { agentPreset: true },
					inheritsParentContext: false,
				}),
				startActivation: () =>
					Promise.resolve({
						childId: "child-1",
						result: Promise.resolve({
							stopReason: "completed",
							output: [{ type: "text", text: "ok" }],
						}),
					}),
			},
			get: (name: string) => (name === "agentPresets" ? presets : undefined),
		};
		const effects = new DshWorkflowEffectContext({
			ctx: ctx as unknown as Context,
			agent: createMockDshAgent("/tmp").agent as unknown as Agent,
			modelShortcuts: {},
			subagentWith: [],
		});
		await effects.dispatchSubagent({
			type: "subagent",
			stepLabel: "s",
			promptText: "p",
			config: {},
		});
		await assert.rejects(
			effects.releaseRunResources(),
			/Failed to unregister derived agent presets/,
		);
		await effects.releaseRunResources();
		assert.equal(attempts, 2, "the second call retried the same registration");
		await effects.releaseRunResources();
		assert.equal(attempts, 2, "a released instance is not released twice");
	});
});
