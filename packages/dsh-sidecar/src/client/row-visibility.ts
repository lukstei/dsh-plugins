/**
 * Purpose: The reader's choice of which Sidecar timeline row kinds show.
 * Contract:
 * - Inputs: the preference stored in `localStorage`.
 * - Outputs: one observable snapshot and the setter the card's options menu calls.
 * - Errors: a missing, unreadable or malformed value keeps every kind shown.
 */
import { useSyncExternalStore } from "react";

/** A timeline row kind the reader can switch off; only commits have a control today. */
export type SidecarRowKind = "commits";

/** Which kinds the card draws. */
export type RowVisibility = Readonly<Record<SidecarRowKind, boolean>>;

/** localStorage key of the card's row choice. */
const STORAGE_KEY = "dsh-sidecar:rows:v1";

/** Every kind shows until the reader says otherwise. */
const ALL_SHOWN: RowVisibility = { commits: true };

/**
 * Read a stored choice; anything unreadable keeps every kind shown.
 * @param stored - the raw stored value, or null when nothing is stored.
 * @returns which kinds show.
 */
export function parseStoredVisibility(stored: string | null): RowVisibility {
	if (stored === null) return ALL_SHOWN;
	let parsed: unknown;
	try {
		parsed = JSON.parse(stored);
	} catch {
		return ALL_SHOWN;
	}
	if (typeof parsed !== "object" || parsed === null) return ALL_SHOWN;
	// A kind the stored value does not name, or names with another type, stays shown.
	const committed = (parsed as { readonly commits?: unknown }).commits;
	return { commits: committed !== false };
}

function read(): RowVisibility {
	if (typeof localStorage === "undefined") return ALL_SHOWN;
	try {
		return parseStoredVisibility(localStorage.getItem(STORAGE_KEY));
	} catch {
		// storage isolation: an unreadable preference must not break the card
		return ALL_SHOWN;
	}
}

let visible = read();
const listeners = new Set<() => void>();

function persist(next: RowVisibility): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// storage isolation: ignore quota and security errors
	}
}

/** Show or hide one kind; every mounted card follows. */
export function setRowVisible(kind: SidecarRowKind, next: boolean): void {
	if (visible[kind] === next) return;
	visible = { ...visible, [kind]: next };
	persist(visible);
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

const snapshot = (): RowVisibility => visible;

/**
 * The reader's row choice, live for every card.
 * @returns which kinds show.
 */
export function useRowVisibility(): RowVisibility {
	return useSyncExternalStore(subscribe, snapshot);
}
