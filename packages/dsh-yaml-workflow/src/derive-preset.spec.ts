/**
 * PURPOSE: Unit tests for deriving a preset minus capabilities.
 * ALLOWED: In-memory fake registry, no disk I/O, no network.
 */

import assert from "node:assert/strict";
import {
	parseEntryYaml,
	stringifyEntryYaml,
} from "@deepseek-ai/cordis-plugin-include";
import { describe, it } from "vitest";
import {
	DerivedPresets,
	dropPluginRows,
	type PresetRegistry,
} from "./derive-preset.ts";

const BASE = `
- id: instr
  name: '@deepseek-ai/dsh-agent-instructions'
  config:
    maxBytes: 65536
- id: bash
  name: '@deepseek-ai/dsh-tool-bash'
  disabled: !!js process.platform === 'win32'
- id: skill-group
  name: cordis:group
  group: true
  config:
    - id: fs
      name: '@deepseek-ai/dsh-skill-filesystem'
    - id: keep
      name: '@deepseek-ai/dsh-tool-fs'
- id: tool-skill
  name: '@deepseek-ai/dsh-tool-skill'
`;

interface FakeRegistryOptions {
	readonly defaultId?: string | null;
	/** Mimic the real registry, which rejects a second registration of the same id. */
	readonly rejectDuplicates?: boolean;
	readonly failUnregisterOnce?: boolean;
	/** Per-id preset documents; ids not listed fall back to the shared content. */
	readonly documents?: Readonly<Record<string, string>>;
}

function fakeRegistry(
	content = BASE,
	{
		defaultId = "lukas",
		rejectDuplicates = false,
		failUnregisterOnce = false,
		documents = {},
	}: FakeRegistryOptions = {},
) {
	const registered: Array<{ id: string; name?: string; plugins: unknown }> = [];
	const unregistered: string[] = [];
	const ids = new Set<string>();
	let failUnregister = failUnregisterOnce;
	const registry: PresetRegistry = {
		defaultId: defaultId ?? undefined,
		readDocument: async (agentPreset) => ({
			agentPreset,
			content: documents[agentPreset] ?? content,
			name: "Lukas",
		}),
		register: async (definition) => {
			if (rejectDuplicates && ids.has(definition.id)) {
				throw new Error(`Duplicate agent preset: ${definition.id}`);
			}
			ids.add(definition.id);
			registered.push(definition);
			return async () => {
				if (failUnregister) {
					failUnregister = false;
					throw new Error("unregister failed");
				}
				ids.delete(definition.id);
				unregistered.push(definition.id);
			};
		},
		list: async () => [...ids].map((id) => ({ id })),
	};
	return { registry, registered, unregistered };
}

describe("dropPluginRows", () => {
	it("drops matching packages at top level and inside groups, by package name", () => {
		const rows = [
			{ id: "renamed", name: "@deepseek-ai/dsh-agent-instructions" },
			{
				id: "g",
				name: "cordis:group",
				group: true,
				config: [
					{ id: "a", name: "@deepseek-ai/dsh-tool-skill" },
					{ id: "b", name: "@deepseek-ai/dsh-tool-fs" },
				],
			},
		];
		const result = dropPluginRows(
			rows,
			new Set([
				"@deepseek-ai/dsh-agent-instructions",
				"@deepseek-ai/dsh-tool-skill",
			]),
		);
		assert.equal(result.removed, true);
		assert.deepEqual([...result.matched].sort(), [
			"@deepseek-ai/dsh-agent-instructions",
			"@deepseek-ai/dsh-tool-skill",
		]);
		assert.deepEqual(result.rows, [
			{
				id: "g",
				name: "cordis:group",
				group: true,
				config: [{ id: "b", name: "@deepseek-ai/dsh-tool-fs" }],
			},
		]);
		assert.equal(rows.length, 2, "input is not mutated");
	});

	it("is a no-op when no row matches", () => {
		const rows = [{ id: "x", name: "@deepseek-ai/dsh-tool-fs" }];
		const result = dropPluginRows(
			rows,
			new Set(["@deepseek-ai/dsh-tool-skill"]),
		);
		assert.equal(result.removed, false);
		assert.deepEqual([...result.matched], []);
		assert.deepEqual(result.rows, rows);
	});
});

describe("DerivedPresets", () => {
	it("registers a derived preset without the capability and keeps other rows and !!js", async () => {
		const { registry, registered } = fakeRegistry();
		const presets = new DerivedPresets(registry);
		const id = (await presets.resolve("lukas", ["agents-md", "skills"]))
			.agentPreset;
		assert.notEqual(id, "lukas");
		assert.ok(id?.startsWith("lukas~"));
		assert.equal(registered.length, 1);
		const plugins = registered[0].plugins as Array<{
			id: string;
			config?: unknown;
			disabled?: unknown;
		}>;
		assert.deepEqual(
			plugins.map((row) => row.id),
			["bash", "skill-group"],
		);
		assert.deepEqual(plugins[0].disabled, {
			__jsExpr: "process.platform === 'win32'",
		});
		assert.deepEqual(plugins[1].config, [
			{ id: "keep", name: "@deepseek-ai/dsh-tool-fs" },
		]);
	});

	it("reuses one preset per base and capability set, order-independent", async () => {
		const { registry, registered } = fakeRegistry();
		const presets = new DerivedPresets(registry);
		const first = await presets.resolve("lukas", ["agents-md", "skills"]);
		const second = await presets.resolve("lukas", ["skills", "agents-md"]);
		assert.equal(first.agentPreset, second.agentPreset);
		assert.equal(registered.length, 1);
		const other = await presets.resolve("lukas", ["skills"]);
		assert.notEqual(other.agentPreset, first.agentPreset);
		assert.equal(registered.length, 2);
	});

	it("uses the default preset as the base when none is named", async () => {
		const { registry } = fakeRegistry();
		const id = (
			await new DerivedPresets(registry).resolve(undefined, ["skills"])
		).agentPreset;
		assert.ok(id?.startsWith("lukas~"));
	});

	it("returns the base id and registers nothing when nothing matches", async () => {
		const { registry, registered } = fakeRegistry(
			"- id: fs\n  name: '@deepseek-ai/dsh-tool-fs'\n",
		);
		const outcome = await new DerivedPresets(registry).resolve("minimal", [
			"skills",
		]);
		assert.equal(outcome.agentPreset, "minimal");
		assert.deepEqual(outcome.unmatched, ["skills"]);
		assert.equal(registered.length, 0);
	});

	it("leaves the preset unset when no base can be determined", async () => {
		const { registry, registered } = fakeRegistry(BASE, { defaultId: null });
		const outcome = await new DerivedPresets(registry).resolve(undefined, [
			"skills",
		]);
		assert.equal(outcome.agentPreset, undefined);
		assert.deepEqual(outcome.unmatched, ["skills"]);
		assert.equal(registered.length, 0);
	});

	it("gives distinct ids to separate instances and unregisters on release", async () => {
		const { registry, unregistered } = fakeRegistry();
		const a = new DerivedPresets(registry);
		const b = new DerivedPresets(registry);
		const idA = (await a.resolve("lukas", ["skills"])).agentPreset;
		const idB = (await b.resolve("lukas", ["skills"])).agentPreset;
		assert.notEqual(idA, idB);
		await a.release();
		assert.deepEqual(unregistered, [idA]);
		await a.release();
		assert.deepEqual(unregistered, [idA]);
	});

	it("shares one in-flight registration between concurrent resolves", async () => {
		const { registry, registered } = fakeRegistry(BASE, {
			rejectDuplicates: true,
		});
		const presets = new DerivedPresets(registry);
		const [first, second] = await Promise.all([
			presets.resolve("lukas", ["agents-md", "skills"]),
			presets.resolve("lukas", ["skills", "agents-md"]),
		]);
		assert.equal(first.agentPreset, second.agentPreset);
		assert.equal(registered.length, 1);
	});

	it("gives concurrent derivations with different capability sets distinct ids", async () => {
		const { registry, registered } = fakeRegistry(BASE, {
			rejectDuplicates: true,
		});
		const presets = new DerivedPresets(registry);
		const ids = await Promise.all([
			presets.resolve("lukas", ["agents-md"]),
			presets.resolve("lukas", ["skills"]),
			presets.resolve("lukas", ["agents-md", "skills"]),
		]);
		assert.equal(new Set(ids.map((entry) => entry.agentPreset)).size, 3);
		assert.equal(registered.length, 3);
	});

	it("re-derives after a failed derivation instead of pinning the rejection", async () => {
		const { registry, registered } = fakeRegistry(BASE);
		let fail = true;
		const readDocument = registry.readDocument.bind(registry);
		registry.readDocument = async (agentPreset) => {
			if (fail) {
				fail = false;
				throw new Error("read failed");
			}
			return readDocument(agentPreset);
		};
		const presets = new DerivedPresets(registry);
		await assert.rejects(presets.resolve("lukas", ["skills"]), /read failed/);
		const id = (await presets.resolve("lukas", ["skills"])).agentPreset;
		assert.ok(id?.startsWith("lukas~"));
		assert.equal(registered.length, 1);
	});

	it("reports every capability that matches no row in the base preset", async () => {
		const { registry, registered } = fakeRegistry(
			"- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n",
		);
		const outcome = await new DerivedPresets(registry).resolve("minimal", [
			"agents-md",
			"skills",
		]);
		assert.equal(outcome.agentPreset, "minimal");
		assert.deepEqual(outcome.unmatched, ["agents-md", "skills"]);
		assert.equal(registered.length, 0);
	});

	it("drops the matching capability and reports only the unmatched one", async () => {
		const { registry, registered } = fakeRegistry(
			"- id: instr\n  name: '@deepseek-ai/dsh-agent-instructions'\n- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n",
		);
		const outcome = await new DerivedPresets(registry).resolve("lukas", [
			"agents-md",
			"skills",
		]);
		assert.ok(outcome.agentPreset?.startsWith("lukas~"));
		assert.deepEqual(outcome.unmatched, ["skills"]);
		assert.equal(registered.length, 1);
	});

	it("restores a recorded derived preset id the registry no longer has", async () => {
		const { registry, registered, unregistered } = fakeRegistry();
		const presets = new DerivedPresets(registry);
		const id = "lukas~old-1";
		assert.equal(
			(await presets.ensure(id, "lukas", ["skills"])).agentPreset,
			id,
		);
		assert.equal(registered.length, 1);
		assert.equal(registered[0].id, id);
		assert.equal(
			JSON.stringify(registered[0].plugins).includes(
				"@deepseek-ai/dsh-tool-skill",
			),
			false,
		);
		assert.equal(
			(await presets.ensure(id, "lukas", ["skills"])).agentPreset,
			id,
		);
		assert.equal(
			registered.length,
			1,
			"a second ensure reuses the registration",
		);
		await presets.release();
		assert.deepEqual(unregistered, [id]);
	});

	it("returns an already registered recorded id unchanged", async () => {
		const { registry, registered } = fakeRegistry();
		await registry.register({
			id: "lukas~kept",
			name: "kept",
			plugins: [],
		});
		await new DerivedPresets(registry).ensure("lukas~kept", "lukas", [
			"skills",
		]);
		assert.equal(registered.length, 1);
	});

	it("rejects a recorded-id restore without a base preset", async () => {
		const { registry } = fakeRegistry(BASE, { defaultId: null });
		await assert.rejects(
			new DerivedPresets(registry).ensure("lukas~gone", undefined, ["skills"]),
			/no base preset is available/,
		);
	});

	it("shares one recorded-id restore between concurrent ensures", async () => {
		const { registry, registered } = fakeRegistry(BASE, {
			rejectDuplicates: true,
		});
		const presets = new DerivedPresets(registry);
		const [first, second] = await Promise.all([
			presets.ensure("lukas~same-1", "lukas", ["skills"]),
			presets.ensure("lukas~same-1", "lukas", ["skills"]),
		]);
		assert.equal(first.agentPreset, second.agentPreset);
		assert.equal(registered.length, 1);
	});

	it("restores from the recorded base and capability set", async () => {
		const { registry, registered } = fakeRegistry(BASE, {
			documents: { session: BASE },
		});
		const restored = await new DerivedPresets(registry).ensure(
			"session~old-1",
			"session",
			["skills"],
		);
		assert.equal(restored.agentPreset, "session~old-1");
		assert.equal(restored.base, "session");
		assert.deepEqual(restored.unmatched, []);
		assert.equal(registered.length, 1);
		assert.equal(
			JSON.stringify(registered[0].plugins).includes(
				"@deepseek-ai/dsh-tool-skill",
			),
			false,
		);
	});

	it("reports capabilities the recorded base can no longer drop", async () => {
		const { registry } = fakeRegistry(
			"- id: keep\n  name: '@deepseek-ai/dsh-tool-fs'\n",
		);
		const restored = await new DerivedPresets(registry).ensure(
			"lukas~old-1",
			"lukas",
			["agents-md", "skills"],
		);
		assert.deepEqual(restored.unmatched, ["agents-md", "skills"]);
	});

	it("reuses a restored preset for the same base and capability set", async () => {
		const { registry, registered } = fakeRegistry();
		const presets = new DerivedPresets(registry);
		const id = "lukas~old-1";
		await presets.ensure(id, "lukas", ["skills"]);
		const resolved = await presets.resolve("lukas", ["skills"]);
		assert.equal(resolved.agentPreset, id);
		assert.equal(
			registered.length,
			1,
			"the restore and the resolve share one registration",
		);
	});

	it("unregisters a restored preset once even when it is cached twice", async () => {
		const { registry, unregistered } = fakeRegistry();
		const presets = new DerivedPresets(registry);
		await presets.ensure("lukas~old-1", "lukas", ["skills"]);
		await presets.release();
		assert.deepEqual(unregistered, ["lukas~old-1"]);
	});

	it("keeps a failed unregister for a later release retry and reports it", async () => {
		const { registry, unregistered } = fakeRegistry(BASE, {
			failUnregisterOnce: true,
		});
		const presets = new DerivedPresets(registry);
		await presets.resolve("lukas", ["skills"]);
		await assert.rejects(
			presets.release(),
			/Failed to unregister derived agent presets/,
		);
		assert.deepEqual(unregistered, []);
		await presets.release();
		assert.equal(unregistered.length, 1);
	});

	it("derives from the serialized document the registry hands back", async () => {
		// the registry returns text, so exercise the stringify -> parse round trip the real service uses.
		const serialized = stringifyEntryYaml(parseEntryYaml(BASE));
		const { registry, registered } = fakeRegistry(serialized);
		await new DerivedPresets(registry).resolve("lukas", [
			"agents-md",
			"skills",
		]);
		const plugins = JSON.stringify(registered[0].plugins);
		assert.equal(
			plugins.includes("@deepseek-ai/dsh-agent-instructions"),
			false,
		);
		assert.equal(plugins.includes("@deepseek-ai/dsh-tool-skill"), false);
		assert.equal(plugins.includes("@deepseek-ai/dsh-tool-fs"), true);
	});
});
