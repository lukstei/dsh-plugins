/**
 * Purpose: Own the side panel's open preference and the roster of sections it draws.
 * Contract:
 * - Inputs: section registrations from the slot ledger, and the reader's show/hide choice.
 * - Outputs: Observable PanelState. Docked, the show/hide choice persists under PANEL_STORAGE_KEY; floating, it starts hidden and is not stored.
 * - Errors: an unreadable stored preference keeps the default (open).
 */
import {
	resolveSlotLabel,
	type StoredEntry,
} from "@deepseek-ai/dsh-client-ui-slots";

/** localStorage key of the panel's open preference. */
export const PANEL_STORAGE_KEY = "dsh-client-session-tabs:panel:v1";

/** Slot the panel draws; the toolbar toggle and the card share its roster. */
export const PANEL_SECTION_SLOT = "sessionTabs.panel.section";

/** A section the panel draws: the registration's id and its title. */
export interface PanelSection {
	readonly id: string;
	readonly label: string;
}

/** What the panel shows: its presentation, whether it is open, and the sections in registered order. */
export interface PanelState {
	/** False until the pane's width was measured; the card is not drawn before that. */
	readonly measured: boolean;
	readonly docked: boolean;
	/** Whether the card shows in the current presentation. */
	readonly open: boolean;
	readonly sections: readonly PanelSection[];
}

/**
 * Project the section list's registrations into the panel's roster.
 * @param entries - the slot ledger's winning entries for `sessionTabs.panel.section`.
 * @returns sections ordered by ascending `order`, then registration order; a
 * registration without an id or a title cannot be drawn and is left out.
 */
export function projectSections(
	entries: readonly StoredEntry[],
): readonly PanelSection[] {
	const sections: (PanelSection & { readonly order: number })[] = [];
	for (const entry of entries) {
		const id = entry.options.id;
		const title = resolveSlotLabel(entry.options.label);
		if (id === undefined || title === undefined || title === "") continue;
		sections.push({ id, label: title, order: entry.options.order ?? 0 });
	}
	sections.sort((left, right) => left.order - right.order);
	return sections.map(({ id, label }) => ({ id, label }));
}

/** A stored value other than `"false"` keeps the default: the panel shows. */
function readOpen(): boolean {
	if (typeof localStorage === "undefined") return true;
	try {
		return localStorage.getItem(PANEL_STORAGE_KEY) !== "false";
	} catch {
		// storage isolation: an unreadable preference must not break activation
		return true;
	}
}

function persistOpen(open: boolean): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(PANEL_STORAGE_KEY, String(open));
	} catch {
		// storage isolation: ignore quota/security errors
	}
}

/** The panel's open preference and roster, shared by the panel and its toolbar toggle. */
export class SessionPanelStore {
	private measured = false;
	// Assumed until the panel measured its workspace.
	private docked = true;
	private pinned = readOpen();
	/** The floating card covers the conversation, so it only shows on request. */
	private floating = false;
	private sections: readonly PanelSection[] = [];
	private snapshot: PanelState = this.read();
	private readonly listeners = new Set<() => void>();

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getSnapshot = (): PanelState => this.snapshot;

	setOpen = (open: boolean): void => {
		if (this.snapshot.open === open) return;
		if (this.docked) {
			this.pinned = open;
			persistOpen(open);
		} else {
			this.floating = open;
		}
		this.publish();
	};

	toggle = (): void => {
		this.setOpen(!this.snapshot.open);
	};

	/** Follow the measured width; a presentation change drops the floating card. */
	setDocked = (docked: boolean): void => {
		if (this.measured && this.docked === docked) return;
		this.measured = true;
		this.docked = docked;
		this.floating = false;
		this.publish();
	};

	/** Replace the roster, publishing only when a section's id or title changed. */
	setSections = (sections: readonly PanelSection[]): void => {
		const current = this.sections;
		const same =
			current.length === sections.length &&
			sections.every(
				(section, index) =>
					section.id === current[index].id &&
					section.label === current[index].label,
			);
		if (same) return;
		this.sections = sections;
		this.publish();
	};

	/** Drop the roster of a disposed plugin without touching the stored preference. */
	dispose = (): void => {
		this.setSections([]);
	};

	/** Reset the whole store, including its stored preference, for tests and stories. */
	clear = (): void => {
		this.measured = false;
		this.docked = true;
		this.pinned = true;
		this.floating = false;
		this.sections = [];
		this.snapshot = this.read();
		try {
			if (typeof localStorage !== "undefined") {
				localStorage.removeItem(PANEL_STORAGE_KEY);
			}
		} catch {
			// storage isolation: a browser that refuses storage keeps the in-memory default
		}
		for (const listener of this.listeners) listener();
	};

	private publish = (): void => {
		this.snapshot = this.read();
		for (const listener of this.listeners) listener();
	};

	private read(): PanelState {
		return {
			measured: this.measured,
			docked: this.docked,
			open: this.docked ? this.pinned : this.floating,
			sections: this.sections,
		};
	}
}

export const sessionPanelStore = new SessionPanelStore();
