/**
 * Purpose: The Sidecar card's options button and the menu that shows or hides its timeline row kinds.
 * Contract:
 * - Inputs: which kinds show, read from the shared row preference.
 * - Outputs: one tiny button plus a menu with a row per kind, checked while that kind shows;
 *   the card draws it in its own row, or a panel draws it at the end of the section title.
 * - Errors: never throws; the menu owns dismissal and returns focus to the button.
 */
import {
	IconSettingsOutlineRegular,
	Menu,
} from "@deepseek-ai/dsh-client-ui-primitives";
import { useState } from "react";
import {
	type RowVisibility,
	type SidecarRowKind,
	setRowVisible,
	useRowVisibility,
} from "./row-visibility.ts";

/** Every kind that has a control, in menu order; the kind doubles as the row id. */
const ROWS: readonly {
	readonly kind: SidecarRowKind;
	readonly label: string;
}[] = [{ kind: "commits", label: "Commits" }];

/** The kind a row id names; absent for an id this menu never wrote. */
function kindOf(id: string): SidecarRowKind | undefined {
	const row = ROWS.find((candidate) => candidate.kind === id);
	return row === undefined ? undefined : row.kind;
}

/**
 * Render the card's only control: a tiny options button whose menu switches row kinds.
 * The button owns the preference, so every placement of it stays in step with the card.
 * @returns the options button and its menu.
 */
export function SidecarOptionsButton() {
	const visible: RowVisibility = useRowVisibility();
	const [open, setOpen] = useState(false);
	const selectedIds = ROWS.filter((row) => visible[row.kind]).map(
		(row) => row.kind,
	);
	return (
		<Menu
			open={open}
			portal
			compact
			align="end"
			autoFocus
			selectedIds={selectedIds}
			onClose={() => setOpen(false)}
			items={ROWS.map((row) => ({
				id: row.kind,
				// The check mark shows the state; the row's name carries it to assistive technology.
				label: (
					<span>
						{row.label}
						<span className="dsh-sidecar-sr-only">
							{visible[row.kind] ? ", shown" : ", hidden"}
						</span>
					</span>
				),
			}))}
			onSelect={(id) => {
				const kind = kindOf(id);
				if (kind === undefined) return;
				setRowVisible(kind, !visible[kind]);
			}}
			anchor={
				<button
					type="button"
					className="dsh-sidecar-options-button"
					aria-label="Timeline options"
					title="Timeline options"
					aria-haspopup="menu"
					aria-expanded={open}
					onClick={() => setOpen((value) => !value)}
				>
					<IconSettingsOutlineRegular size={12} />
				</button>
			}
		/>
	);
}

/**
 * The card's own row for the options button, used where the panel does not draw section
 * title controls: the native Session panel hides them while the pointer is on the title row.
 * @returns the row holding the options button.
 */
export function RowOptionsMenu() {
	return (
		<div className="dsh-sidecar-options-row">
			<SidecarOptionsButton />
		</div>
	);
}
