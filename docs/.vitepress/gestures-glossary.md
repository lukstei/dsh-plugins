# Gesture vocabulary (read-only, for guide authors)

Use these exact terms in "Controls & gestures" tables: **click**, **double click**, **right click**, **middle click**, **drag**, **hover**, **Shift/Ctrl/Cmd/Alt + click**, **key** (write as `Cmd+K`, use `Cmd/Ctrl` when both work), **slash command** (`/name`).
Name UI surfaces as they appear on screen (labels, tooltips, aria-labels), e.g. "Kanban sidebar card", "Pane header", "Composer".
Table columns: `| Where | Gesture | Result |`. One row per gesture; group tables by surface with an `####` heading when a plugin has more than ~8 rows.
Only list gestures confirmed in source (onClick, onDoubleClick, onContextMenu, onAuxClick, drag handlers, onKeyDown, addEventListener, shortcut/command registration, title/aria-label).

List only non-obvious gestures. Do not list a plain **click** on a self-labelled button, tab, link or menu item that does what its label says. Keep clicks with a surprising result (for example a card click that adds to the split) or conditions (only shown when X).
