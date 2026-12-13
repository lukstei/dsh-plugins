import { parseEntryYaml } from "@deepseek-ai/cordis-plugin-include";
import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry";
import type { SubagentCapability } from "./types.ts";

/**
 * Purpose: Maps a capability name to the plugin packages that provide it.
 * Matching is by package name, so it holds whatever row id a preset gives the plugin.
 */
const CAPABILITY_PACKAGES: Readonly<
	Record<SubagentCapability, readonly string[]>
> = {
	"agents-md": ["@deepseek-ai/dsh-agent-instructions"],
	skills: [
		"@deepseek-ai/dsh-skill-filesystem",
		"@deepseek-ai/dsh-skill-office",
		"@deepseek-ai/dsh-tool-skill",
		"@deepseek-ai/dsh-upstream-skills",
	],
};

type Row = { readonly name?: unknown; readonly config?: unknown } & Record<
	string,
	unknown
>;

/**
 * Purpose: Removes every plugin row whose package is listed, recursing into `group: true` rows.
 * CONTRACT:
 * - Inputs: parsed preset rows, package names to drop.
 * - Outputs: new rows, whether any row was removed, and which listed packages matched. Input rows
 *   are not mutated.
 * - A name that matches no row is a no-op: the preset already lacks the capability.
 */
export function dropPluginRows(
	rows: readonly Row[],
	packages: ReadonlySet<string>,
): {
	readonly rows: readonly Row[];
	readonly removed: boolean;
	readonly matched: ReadonlySet<string>;
} {
	let removed = false;
	const matched = new Set<string>();
	const kept: Row[] = [];
	for (const row of rows) {
		if (typeof row.name === "string" && packages.has(row.name)) {
			removed = true;
			matched.add(row.name);
			continue;
		}
		if (row.group === true && Array.isArray(row.config)) {
			const inner = dropPluginRows(row.config as readonly Row[], packages);
			if (inner.removed) {
				removed = true;
				for (const name of inner.matched) matched.add(name);
				kept.push({ ...row, config: inner.rows });
				continue;
			}
		}
		kept.push(row);
	}
	return { rows: kept, removed, matched };
}

/** Requested capabilities whose provider package the base preset does not carry. */
function unmatchedCapabilities(
	names: readonly SubagentCapability[],
	matched: ReadonlySet<string>,
): readonly SubagentCapability[] {
	return names.filter(
		(name) => !CAPABILITY_PACKAGES[name].some((pkg) => matched.has(pkg)),
	);
}

function isDuplicatePreset(error: unknown): boolean {
	return (
		error instanceof Error && error.message.startsWith("Duplicate agent preset")
	);
}

/** Outcome of choosing the preset a subagent starts on. */
export interface PresetResolution {
	/** Preset id to start the child with, or `undefined` when no base preset exists. */
	readonly agentPreset: string | undefined;
	/** Effective base the child was derived from, or `undefined` when no base exists. */
	readonly base: string | undefined;
	/** Requested capabilities whose provider package does not occur in the base preset. */
	readonly unmatched: readonly SubagentCapability[];
}

/** The slice of the `agentPresets` registry the derivation needs. */
export interface PresetRegistry {
	readonly defaultId: string | undefined;
	readDocument(agentPreset: string): Promise<{
		readonly agentPreset: string;
		readonly content: string;
		readonly name?: string;
		readonly description?: string;
	}>;
	register(definition: PresetDefinition): Promise<() => Promise<void>>;
	list(): Promise<readonly { readonly id: string }[]>;
}

/**
 * Purpose: Derives presets from a base preset minus capabilities, for one workflow run.
 * CONTRACT:
 * - `resolve` returns the base preset id when `dropped` removes nothing, otherwise the id of a
 *   derived preset registered for this instance. Concurrent calls for the same (base, dropped)
 *   pair share one registration; distinct pairs get distinct ids. It reports which requested
 *   capabilities matched no row, and whether it found a base at all.
 * - `ensure` re-registers the recorded id of a continued child when the registry no longer has
 *   it, so a run that replaced the derivation can still restore that child. It rebuilds that
 *   preset from the recorded base and capability set, reuses one registration per pair, and
 *   reports the capabilities the recorded base can no longer drop.
 * - `release` unregisters every derived preset; running children keep their revision. Entries
 *   whose unregister fails stay registered for a later retry and are reported to the caller.
 * - Ids carry a per-instance token because the registry id space is global to the profile.
 */
export class DerivedPresets {
	private readonly token = crypto.randomUUID().slice(0, 8);
	private readonly derived = new Map<
		string,
		{
			readonly id: string;
			readonly base: string;
			readonly unmatched: readonly SubagentCapability[];
			readonly unregister: () => Promise<void>;
		}
	>();
	/** Derivations in flight, so a concurrent wave shares one registration per key. */
	private readonly pending = new Map<string, Promise<PresetResolution>>();
	/** Recorded-id restorations in flight, so one wave does not register the same id twice. */
	private readonly ensuring = new Map<string, Promise<PresetResolution>>();
	/** Monotonic per-instance suffix; `derived.size` lags until `register` resolves. */
	private nextSequence = 0;

	constructor(private readonly registry: PresetRegistry) {}

	/** Cache key for one (base, capability set) pair. */
	private derivationKey(base: string, names: readonly string[]): string {
		return `${base}\u0000${names.join(",")}`;
	}

	resolve(
		preset: string | undefined,
		dropped: readonly SubagentCapability[],
	): Promise<PresetResolution> {
		const base = preset ?? this.registry.defaultId;
		const names = [...new Set(dropped)].sort();
		// edge case: no preset to derive from, so the agent keeps whatever the provider defaults to
		if (base === undefined)
			return Promise.resolve({
				agentPreset: undefined,
				base: undefined,
				unmatched: names,
			});
		const key = this.derivationKey(base, names);
		const existing = this.derived.get(key);
		if (existing !== undefined)
			return Promise.resolve({
				agentPreset: existing.id,
				base: existing.base,
				unmatched: existing.unmatched,
			});
		const inFlight = this.pending.get(key);
		if (inFlight !== undefined) return inFlight;

		// contract: reserve the key before the first await. Without it, concurrent wave items all
		// miss the cache, derive the same id and reject each other in `register`.
		const reservation = this.derivePreset(base, key, names);
		this.pending.set(key, reservation);
		return reservation;
	}

	/**
	 * Purpose: Restores the preset a continued child was created with.
	 * CONTRACT:
	 * - Inputs: the recorded preset id, and the base/capability set it was derived from.
	 * - Outputs: the recorded id as `agentPreset`, the base it was rebuilt from, and the requested
	 *   capabilities the base cannot drop. An id already in the roster is returned without a rebuild.
	 * - Throws: when no base preset exists or the registry rejects the registration.
	 * - A registration made here is released with the rest of the run's derived presets and is
	 *   reused by a later `resolve` with the same base and capability set.
	 */
	ensure(
		id: string,
		preset: string | undefined,
		dropped: readonly SubagentCapability[],
	): Promise<PresetResolution> {
		const existing = [...this.derived.values()].find(
			(entry) => entry.id === id,
		);
		if (existing !== undefined)
			return Promise.resolve({
				agentPreset: existing.id,
				base: existing.base,
				unmatched: existing.unmatched,
			});
		const inFlight = this.ensuring.get(id);
		if (inFlight !== undefined) return inFlight;

		const reservation = this.registerRecorded(id, preset, dropped).finally(() =>
			this.ensuring.delete(id),
		);
		this.ensuring.set(id, reservation);
		return reservation;
	}

	private async registerRecorded(
		id: string,
		preset: string | undefined,
		dropped: readonly SubagentCapability[],
	): Promise<PresetResolution> {
		const names = [...new Set(dropped)].sort();
		const base = preset ?? this.registry.defaultId;
		const roster = await this.registry.list();
		// the child's preset is already live, so there is nothing to rebuild or report.
		if (roster.some((row) => row.id === id))
			return { agentPreset: id, base, unmatched: [] };

		if (base === undefined) {
			throw new Error(
				`Cannot restore agent preset '${id}': no base preset is available`,
			);
		}
		const document = await this.registry.readDocument(base);
		const packages = new Set(
			names.flatMap((name) => CAPABILITY_PACKAGES[name]),
		);
		const { rows, matched } = dropPluginRows(
			parseEntryYaml(document.content) as Row[],
			packages,
		);
		// edge case: the recorded base no longer carries a row the child was created without. The
		// recorded id is still registered so the child can mount; the caller reports the difference.
		const unmatched = unmatchedCapabilities(names, matched);
		try {
			const unregister = await this.registry.register({
				id,
				name: `${document.name ?? base} (without ${names.join(", ")})`,
				plugins: rows as PresetDefinition["plugins"],
			});
			const entry = {
				id,
				base,
				unmatched,
				unregister,
			};
			// reuse the derivation key so a later step with this composition does not register a
			// second copy; the resume key keeps the recorded id discoverable and releasable.
			const key = this.derivationKey(base, names);
			if (!this.derived.has(key)) this.derived.set(key, entry);
			this.derived.set(`resume\u0000${id}`, entry);
		} catch (error: unknown) {
			// edge case: the id went live between the roster read and the registration; reuse it.
			if (!isDuplicatePreset(error)) throw error;
		}
		return { agentPreset: id, base, unmatched };
	}

	private async derivePreset(
		base: string,
		key: string,
		names: readonly SubagentCapability[],
	): Promise<PresetResolution> {
		try {
			const document = await this.registry.readDocument(base);
			const rows = parseEntryYaml(document.content) as Row[];
			const packages = new Set(
				names.flatMap((name) => CAPABILITY_PACKAGES[name]),
			);
			const { rows: kept, removed, matched } = dropPluginRows(rows, packages);
			const unmatched = unmatchedCapabilities(names, matched);
			if (!removed) {
				return { agentPreset: base, base, unmatched };
			}

			const definition = {
				name: `${document.name ?? base} (without ${names.join(", ")})`,
				plugins: kept as PresetDefinition["plugins"],
			};
			// the suffix is allocated synchronously, so two concurrent derivations cannot share it.
			const id = `${base}~${this.token}-${++this.nextSequence}`;
			const unregister = await this.registry.register({ id, ...definition });
			this.derived.set(key, { id, base, unmatched, unregister });
			return { agentPreset: id, base, unmatched };
		} finally {
			// a failed derivation must not pin a rejected promise for later callers.
			this.pending.delete(key);
		}
	}

	async release(): Promise<void> {
		// edge case: a derivation still in flight would register after the snapshot and never unregister.
		await Promise.allSettled([
			...this.pending.values(),
			...this.ensuring.values(),
		]);
		const failures: string[] = [];
		// one registration can be keyed twice (derivation pair and recorded id).
		const entries = [...new Set(this.derived.values())];
		await Promise.all(
			entries.map(async (entry) => {
				try {
					await entry.unregister();
					for (const [key, value] of this.derived) {
						if (value === entry) this.derived.delete(key);
					}
				} catch (error: unknown) {
					// keep the entry so a later release can retry; the registry disposer is idempotent.
					const message =
						error instanceof Error ? error.message : String(error);
					failures.push(`${entry.id} (${message})`);
				}
			}),
		);
		if (failures.length > 0) {
			throw new Error(
				`Failed to unregister derived agent presets: ${failures.join("; ")}`,
			);
		}
	}
}
