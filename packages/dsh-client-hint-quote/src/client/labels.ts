import type { HintTarget } from "./targets.ts";

const ALPHABET = "asdfghjklqwertyuiopzxcvbnm";

/** mulberry32: tiny seeded PRNG, only needs to spread label order per hint session. */
function random(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Prefix-free label pool of `count` labels (no label is a prefix of another), Vimium's balanced scheme. */
function labelsOf(count: number): string[] {
	if (count === 0) return [];
	const hints = [""];
	let offset = 0;
	while (hints.length - offset < count || hints.length === 1) {
		const base = hints[offset++];
		for (const ch of ALPHABET) hints.push(ch + base);
	}
	// edge case: labels are built by prefixing, so reverse to make them prefix-free
	return hints
		.slice(offset, offset + count)
		.map((h) => [...h].reverse().join(""));
}

/**
 * Labels per target key. One prefix-free pool is built per scan; a key keeps its previous
 * label while that label is still in the pool, the rest take the unused pool labels.
 */
export function labeledTargets(
	targets: readonly HintTarget[],
	previous: ReadonlyMap<string, string>,
	seed: number,
): Map<string, string> {
	const keys = [...new Set(targets.map((t) => t.key))];
	const pool = labelsOf(keys.length);
	const next = random(seed);
	for (let i = pool.length - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	const inPool = new Set(pool);
	const kept = new Map<string, string>();
	const used = new Set<string>();
	for (const key of keys) {
		const label = previous.get(key);
		if (label !== undefined && inPool.has(label) && !used.has(label)) {
			kept.set(key, label);
			used.add(label);
		}
	}
	const free = pool.filter((l) => !used.has(l));
	const assigned = new Map<string, string>();
	for (const key of keys) {
		const label = kept.get(key) ?? free.shift();
		if (label === undefined) throw new Error("label pool exhausted");
		assigned.set(key, label);
	}
	return assigned;
}
