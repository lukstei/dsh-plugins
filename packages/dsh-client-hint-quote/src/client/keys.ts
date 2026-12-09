export type KeyResult =
	| { kind: "typed"; typed: string }
	| { kind: "picked"; index: number }
	| { kind: "exit" }
	| { kind: "toggle" };

/** Pure hint-mode key transition: label prefix matching, Backspace, Tab; any other key exits. */
export function advance(
	typed: string,
	key: string,
	labels: readonly string[],
): KeyResult {
	if (key === "Escape") return { kind: "exit" };
	if (key === "Tab") return { kind: "toggle" };
	if (key === "Backspace") return { kind: "typed", typed: typed.slice(0, -1) };
	if (key.length !== 1) return { kind: "exit" };
	const next = typed + key.toLowerCase();
	const matches = labels.filter((l) => l.startsWith(next));
	if (matches.length === 0) return { kind: "exit" };
	const exact = labels.indexOf(next);
	if (exact !== -1) return { kind: "picked", index: exact };
	return { kind: "typed", typed: next };
}

/** Hotkey: F3. */
export function isHotkey(e: Pick<KeyboardEvent, "key">): boolean {
	return e.key === "F3";
}
