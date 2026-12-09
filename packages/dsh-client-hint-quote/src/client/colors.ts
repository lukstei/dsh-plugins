/**
 * Two palette slots alternating by position. The first target that already had a
 * slot anchors the sequence, so survivors keep their colour while scrolling.
 */
export function alternateSlots(
	keys: readonly string[],
	previous: ReadonlyMap<string, number>,
): number[] {
	let anchor = 0;
	let base = 0;
	for (const [index, key] of keys.entries()) {
		const slot = previous.get(key);
		if (slot === undefined) continue;
		anchor = index;
		base = slot;
		break;
	}
	return keys.map((_, index) => (((base + index - anchor) % 2) + 2) % 2);
}
