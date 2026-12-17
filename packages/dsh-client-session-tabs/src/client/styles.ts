/** Styles for the Session Tabs plugin. */
import { installStyles } from "@lukstei/dsh-util/client/styles.ts";

/**
 * Pane width from which the side panel docks. The workspace measures itself
 * against it, and the card, the workspace's direction and the toolbar button
 * all read that one answer, so layout and dismissal cannot disagree.
 */
export const DOCK_MIN_WIDTH = 1100;

/** Free width right of the capped frame from which an open window moves beside it. */
export const SIDE_WINDOW_MIN_AVAILABLE = 700;

export const SESSION_TABS_CSS = `
.dsh-tabs-root {
  /* One left-aligned frame caps the workspace at 1385px on the base surface.
   * Its pane fills the space left of the docked card, so the 860px transcript
   * and 892px composer card keep their room and center in that pane while the
   * card stays bound to the frame's right side. The free space right of the
   * frame uses the sidebar fill, so the frame reads as content on app chrome;
   * its right hairline reuses the sidebar and header rule token for a clean
   * cut. */
  --dsh-tabs-content-width: 860px;
  --dsh-tabs-frame-max-width: 1385px;
  --dsh-tabs-panel-width: 305px;
  --dsh-tabs-panel-gutter: 8px;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--dsw-specific-sidebar-fill);
}

/* With a side window open the root becomes a row: the capped frame keeps its
 * width on the left and the side window fills the free space right of its
 * border. The frame's auto end margin would reserve that space, so it drops
 * to zero and the frame stops flexing horizontally. */
.dsh-tabs-root[data-overlay-placement="side"] {
  flex-direction: row;
}

/* One left-aligned, bounded column for the toolbar and workspace. The root
 * keeps the full-bleed surface; auto on the inline end absorbs the free space
 * to the right and the end border marks where its capped content stops. */
.dsh-tabs-frame {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: var(--dsh-tabs-frame-max-width);
  min-width: 0;
  min-height: 0;
  margin-inline-end: auto;
  background: var(--dsw-alias-bg-base);
  border-inline-end: 0.5px solid var(--dsw-alias-border-l3);
}

.dsh-tabs-root[data-overlay-placement="side"] > .dsh-tabs-frame {
  flex: 0 0 var(--dsh-tabs-frame-max-width);
  width: var(--dsh-tabs-frame-max-width);
  margin-inline-end: 0;
}

/* The workspace holds the pane, and the card beside it while the card docks. Its
 * presentation is the measured one: from ${DOCK_MIN_WIDTH}px the card docks into
 * a row of its own, below that it is a pop-up outside this box. */
.dsh-tabs-workspace {
  position: relative;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-tabs-workspace[data-presentation="docked"] {
  flex-direction: row;
}

/* The side panel card. Docked, it takes a column of its own, so the transcript
 * and the composer make room and nothing is covered. */
.dsh-tabs-panel {
  box-sizing: border-box;
  flex: none;
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  width: var(--dsh-tabs-panel-width, 305px);
  max-height: calc(100% - 24px);
  margin: 12px var(--dsh-tabs-panel-gutter, 8px);
  padding: 6px 8px;
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--dsw-elevation-panel);
}

/* Docked, the card's column puts the transcript's scrollbar between the text and
 * the card, so the thumb shows only under the pointer. */
.dsh-tabs-workspace[data-presentation="docked"]:has(> .dsh-tabs-panel [data-slot-item]:not(:empty)) [data-conversation-scroll]:not(:hover) {
  --dsh-scrollbar-thumb: transparent;
}

/* Floating: a pop-up over the session, portaled to the page body and placed by
 * CSS anchor positioning against the toolbar button, as DSH's dropdowns are. It
 * takes no room from the workspace. MenuSurface supplies the menu material, so
 * the card carries no background of its own. */
.dsh-tabs-panel[data-presentation="overlay"] {
  position: fixed;
  position-anchor: --dsh-tabs-panel;
  top: max(12px, calc(anchor(bottom) + 8px));
  right: max(12px, anchor(right));
  z-index: 1100;
  width: min(var(--dsh-tabs-panel-width, 305px), calc(100vw - 24px));
  max-height: min(520px, calc(100dvh - 96px));
  margin: 0;
  background: none;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}

/* The card's scrollport: the card itself holds the material and the shadow in
 * place, so its content scrolls inside it. */
.dsh-tabs-panel-scroll {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dsh-tabs-panel-section {
  position: relative;
  padding: 4px 0 6px;
}

/* Only a section that shows something counts: a section with nothing to show takes
 * no room, and the hairline sits above every section but the first one shown. */
.dsh-tabs-panel-section:not(:has(> .dsh-tabs-panel-body > [data-slot] > [data-slot-item]:not(:empty))) {
  display: none;
}

.dsh-tabs-panel-section:nth-child(n + 2 of .dsh-tabs-panel-section:has(> .dsh-tabs-panel-body > [data-slot] > [data-slot-item]:not(:empty))) {
  margin-top: 2px;
  padding-top: 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}

/* No section shows an item, so the card has nothing to hold and disappears with them. */
.dsh-tabs-panel:not(:has([data-slot-item]:not(:empty))) {
  display: none;
}

.dsh-tabs-panel-head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  padding: 0 6px;
}

/* Secondary ink at medium weight, as the native panel's section titles. */
.dsh-tabs-panel-title {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Trailing content of a section title, such as a control: it keeps its own size at
 * the row's end while a long title truncates first, and takes no room until a
 * plugin registers something under the section's id. */
.dsh-tabs-panel-head-actions {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  margin-inline-start: auto;
  min-height: 24px;
}

.dsh-tabs-panel-head-actions:has(> [data-slot]:empty) {
  display: none;
}

/* Rows. Sections mark their rows with the native panel's parts and these rules lay
 * them out, so one section component serves this panel and the native one:
 *
 *   [data-session-panel-row]      the row: one 28px line
 *     [data-row-part='body']      the icon and the text; a <button> body is the action
 *       [data-row-part='icon']    a 16px glyph in the row ink
 *       [data-row-part='content'] one line of text, clipped with an ellipsis
 *       [data-row-part='lines']   in a two-line row, wraps content and detail
 *         [data-row-part='detail'] a second line in smaller tertiary type
 *     [data-row-part='trailing'] a value or control after the text */
.dsh-tabs-panel :where([data-session-panel-row]) {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-width: 0;
  min-height: 28px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-primary);
  font: var(--dsw-font-xs-13);
}

.dsh-tabs-panel :where([data-session-panel-row] > [data-row-part="body"]) {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 28px;
}

.dsh-tabs-panel :where([data-session-panel-row] > button[data-row-part="body"]) {
  margin: 0;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

/* The row's action takes presses across the whole line, not only on its text. */
.dsh-tabs-panel :where([data-session-panel-row] > button[data-row-part="body"])::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  content: '';
}

.dsh-tabs-panel :where([data-session-panel-row] > button[data-row-part="body"]:focus-visible) {
  outline: none;
}

.dsh-tabs-panel :where([data-session-panel-row]:has(> button[data-row-part="body"]:focus-visible)) {
  outline: var(--dsw-focus-ring-width) solid
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

.dsh-tabs-panel :where([data-session-panel-row] [data-row-part="icon"]) {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}

.dsh-tabs-panel :where([data-session-panel-row] [data-row-part="icon"]) svg {
  width: 16px;
  height: 16px;
}

.dsh-tabs-panel :where([data-session-panel-row] [data-row-part="content"]) {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-tabs-panel :where([data-session-panel-row] > [data-row-part="body"]:has([data-row-part="detail"])) {
  align-items: flex-start;
  height: auto;
  padding: 4px 0;
}

.dsh-tabs-panel :where([data-session-panel-row] > [data-row-part="body"]:has([data-row-part="detail"]) > [data-row-part="icon"]) {
  height: 20px;
}

.dsh-tabs-panel :where([data-session-panel-row] [data-row-part="lines"]) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.dsh-tabs-panel :where([data-session-panel-row] [data-row-part="detail"]) {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-tabs-panel :where([data-session-panel-row] > [data-row-part="trailing"]) {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--dsw-alias-label-tertiary);
}

@media (hover: hover) {
  .dsh-tabs-panel :where([data-session-panel-row]:hover:has(> button[data-row-part="body"])) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}

.dsh-tabs-panel :where([data-session-panel-row]:has(> button[data-row-part="body"]:active)) {
  background: var(--dsw-alias-interactive-bg-active);
}

.dsh-tabs-toolbar-row {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding-inline: 12px;
  padding-inline-start: max(12px, var(--dsh-frame-leading-clearance, 0px));
  box-sizing: border-box;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
  user-select: none;
  container-type: inline-size;
  container-name: tabs-toolbar;
}

.dsh-tabs-title {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  /* the 16px status slot centres a 6px dot with 5px of inset, so 2px keeps 7px of air */
  gap: 2px;
  min-width: 0;
}

.dsh-tabs-toolbar-status {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
}

/* The slot belongs to the session list plugin (a dot, or its close control) and stays the dot's
 * width, so swapping it for a control does not move the title. */
.dsh-tabs-toolbar-status > button {
  width: 16px;
  height: 16px;
  padding: 0;
}

.dsh-tabs-toolbar-status > button svg {
  width: 14px;
  height: 14px;
  flex: none;
}

/* Matches the 20px crumb line box; the crumbs clip the button if it is resized.
 * The marker keeps this above the 28px base rule that follows it in the sheet. */
.dsh-tabs-title .dsh-tabs-icon-btn.dsh-pin {
  width: 20px;
  height: 20px;
  min-width: 20px;
  max-width: 20px;
  min-height: 20px;
  max-height: 20px;
}

/* A crumb button is a 20px box around a narrow glyph, so its own air already reads as spacing;
 * the 8px gap the row leaves in front of the segment then looked wider than the 4px it keeps
 * behind the button. Pull the box back by the surplus, so the button sits evenly between its
 * neighbours. The segments and the separator keep their own margins: only the button moves. */
.dsh-tabs-crumbs .dsh-tabs-icon-btn.dsh-pin {
  margin-inline-start: -4px;
}

.dsh-tabs-crumb-seg:has(.dsh-tabs-icon-btn) {
  gap: 4px;
  /* The button's negative margin pulls its box into the gap; clipping the segment cut off its
   * left edge (including the hover surface and part of the glyph). Let it paint in front. */
  overflow: visible;
}

.dsh-tabs-crumbs {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  padding-inline: 6px;
  margin-inline: -6px;
  white-space: nowrap;
  font-size: var(--dsh-content-font-size, 14px);
  line-height: 20px;
}

.dsh-tabs-crumb-seg {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 0 1 auto;
  max-width: max-content;
  overflow: hidden;
}

.dsh-tabs-crumb-seg:last-child {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}

.dsh-tabs-crumb-sep {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.35em;
  height: 1em;
  color: var(--dsw-alias-label-caption);
}

/* A drawn slash, not a '/' glyph: the ink centre is the box centre for every font, theme and OS.
 * A glyph's ink sits below the line box's centre by a font-specific amount, so any fixed lift
 * breaks as soon as the text font changes (for example to Google Sans Flex). */
.dsh-tabs-crumb-sep::before {
  content: "";
  width: 1px;
  height: 0.95em;
  border-radius: 1px;
  background: currentColor;
  transform: rotate(18deg);
}

.dsh-tabs-crumb {
  display: inline-block;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}

.dsh-tabs-crumb.is-current {
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}

.dsh-tabs-crumb.is-workspace {
  color: var(--dsw-alias-label-tertiary);
}

/* Copy controls: the whole text is the button, and the glyph waits at zero opacity so revealing
 * it on hover never changes the title's width. The hover surface is the review card's commit
 * message surface; the inline padding is cancelled by the negative margin, so the text and the
 * separators around it stay where they are. */
.dsh-tabs-copy {
  background: none;
  border: 0;
  padding: 1px 4px;
  margin-inline: -4px;
  border-radius: var(--dsw-radius-xs, 4px);
  font: inherit;
  color: inherit;
  cursor: pointer;
  transition: background-color 100ms ease;
}

@media (hover: hover) {
  .dsh-tabs-copy:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}

/* Keyboard parity for the pointer hover surface the copy glyph lives in. */
.dsh-tabs-copy:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover);
}

/* The current crumb keeps the text line; the ellipsis moves into the text span because the
 * button lays the glyph out beside it. */
.dsh-tabs-crumbs .dsh-tabs-crumb.dsh-tabs-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  overflow: visible;
  text-overflow: clip;
}

.dsh-tabs-copy-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-tabs-copy-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-caption);
  opacity: 0;
}

.dsh-tabs-copy:hover .dsh-tabs-copy-icon,
.dsh-tabs-copy:focus-visible .dsh-tabs-copy-icon,
.dsh-tabs-copy[data-copied="true"] .dsh-tabs-copy-icon {
  opacity: 1;
}

/* The short session id rides in the title's own line, right after the text, so it stays near the
 * title instead of being pushed to the far right of the row. It is out of the layout until the
 * title is hovered, so the idle toolbar keeps the title's whole room. It inherits the title's type
 * size on purpose: a smaller size centres its glyphs but lifts its baseline above the title's, so
 * the digits would sit visibly high. Tabular numerals keep the row stable across sessions. */
.dsh-tabs-session-id {
  display: none;
  flex: none;
  align-items: center;
  gap: 3px;
  min-width: 0;
  padding-inline: 2px;
  /* the title's copy padding is cancelled by a negative margin; the id sits inside the row and
   * must not pull its neighbours in */
  margin-inline: 0;
  color: var(--dsw-alias-label-caption);
  font-variant-numeric: tabular-nums;
}

.dsh-tabs-session-id:hover {
  color: var(--dsw-alias-label-tertiary);
}

/* Hovering the title strip reveals the id. The target is the whole segment, not the title button,
 * so the pointer stays on the reveal while it travels from the title onto the id to click it.
 * Keyboard focus opens the same door, which is how the id stays reachable without a pointer. */
.dsh-tabs-crumb-seg:last-child:hover .dsh-tabs-session-id,
.dsh-tabs-crumb-seg:last-child:focus-within .dsh-tabs-session-id {
  display: inline-flex;
}

/* Edge case: a narrow toolbar keeps the title, which truncates, and drops the secondary id. */
@container tabs-toolbar (max-width: 480px) {
  .dsh-tabs-session-id,
  .dsh-tabs-crumb-seg:last-child:hover .dsh-tabs-session-id,
  .dsh-tabs-crumb-seg:last-child:focus-within .dsh-tabs-session-id {
    display: none;
  }
}

.dsh-tabs-toolbar-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
}

/* The floating card anchors to this button. One session-tabs workspace is
 * mounted at a time, so one document-wide anchor name is enough. */
.dsh-tabs-icon-btn[data-session-panel-toggle] {
  anchor-name: --dsh-tabs-panel;
}

.dsh-tabs-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-tabs-pane [data-conversation-scroll],
.dsh-tabs-side-window [data-conversation-scroll] {
  scroll-padding-top: 8px;
}

/* The pane draws its own side panel from the same section list, so the native
   Session panel's card inside the pane stays hidden; jobs and subagents live in
   the toolbar pills. */
.dsh-tabs-pane [data-session-panel],
.dsh-tabs-side-window [data-session-panel] {
  display: none;
}

.dsh-tabs-pane-wrapper {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}

/* Panes showing another session (a subagent or a session window) recolour the composer's
 * send button (info-fill tokens) so it is obvious you are not messaging the session you opened. */
.dsh-tabs-pane-wrapper.is-warn,
.dsh-tabs-side-window.is-warn {
  --dsw-alias-button-info-fill: var(--dsw-alias-state-warn-primary);
  --dsw-alias-button-info-hover: var(--dsw-alias-state-warn-secondary);
}

.dsh-tabs-side-window {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}

.dsh-tabs-side-window-body {
  position: relative;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* The header scrolls out of sight while the composer stays at the bottom, so an open window also
 * runs a rail down its body: the one mark that survives scrolling. */
.dsh-tabs-pane-wrapper.is-warn.has-overlay .dsh-tabs-pane-body::after,
.dsh-tabs-side-window.is-warn .dsh-tabs-side-window-body::after {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 2px;
  z-index: 12;
  background: var(--dsw-alias-state-warn-primary);
  pointer-events: none;
}

.dsh-tabs-subagent-pill,
.dsh-tabs-jobs-pill {
  max-width: 140px;
  white-space: nowrap;
  flex-shrink: 0;
}

/* Geometry and ink the host Button declares on its own element: the extra
 * .dsh-pin class makes these 0,2,0, so they win over Button.module.css
 * (.button/.sm, 0,1,0) whatever the order the stylesheets are installed in. */
.dsh-tabs-subagent-pill.dsh-pin,
.dsh-tabs-jobs-pill.dsh-pin {
  gap: 6px;
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary);
}

.dsh-tabs-subagent-text,
.dsh-tabs-jobs-text {
  /* Type rides on our own span: an inherited value never competes with the
   * host's font-size, so this line cannot lose the way the pill rule can. */
  font-size: 11px;
  min-width: 0;
  max-width: 85px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Menu-open affordance. The hover ink lives in its own rule below because the
 * host already paints the same hover background, and matching it there would
 * tie .ghost:hover:not(:disabled) at 0,3,0 instead of beating it.
 * :not(:disabled) here lifts the open state above .ghost:active:not(:disabled),
 * which paints a pressed background at the same 0,3,0. */
.dsh-tabs-subagent-pill.dsh-pin.is-active:not(:disabled),
.dsh-tabs-jobs-pill.dsh-pin.is-active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

@media (hover: hover) {
  .dsh-tabs-subagent-pill.dsh-pin:hover:not(:disabled),
  .dsh-tabs-jobs-pill.dsh-pin:hover:not(:disabled) {
    color: var(--dsw-alias-label-primary);
  }
}

.dsh-tabs-subagent-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.dsh-tabs-subagent-menu-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}

.dsh-tabs-subagent-menu-status {
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
  flex-shrink: 0;
}

.dsh-tabs-job-menu-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  max-width: 280px;
}

/* Air between the state dot and the row text: the compact default is 5px. */
.dsh-tabs-jobs-menu [role="menuitem"][type="button"] {
  gap: 9px;
}

.dsh-tabs-job-menu-title,
.dsh-tabs-job-menu-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-tabs-job-menu-meta {
  font-size: 11px;
  color: var(--dsw-alias-label-caption);
}

.dsh-tabs-pane-body {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}

.dsh-tabs-pane-body[data-phase="active"]:has([data-chat-flow])::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 12px;
  z-index: 10;
  background: linear-gradient(to bottom, var(--dsw-alias-bg-base), transparent);
  pointer-events: none;
}

/* A Button primitive: height, padding, radius, ink and background are all
 * declared on .button/.sm at 0,1,0, so the marker makes this rule 0,2,0. */
.dsh-tabs-icon-btn.dsh-pin {
  width: 28px;
  height: 28px;
  min-width: 28px;
  max-width: 28px;
  min-height: 28px;
  max-height: 28px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-xs);
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  transition: color var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease),
    background var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}

.dsh-tabs-icon-btn svg {
  width: 14px;
  height: 14px;
  flex: none;
}

@media (hover: hover) {
  .dsh-tabs-icon-btn.dsh-pin:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}

.dsh-tabs-icon-btn:focus-visible {
  outline: var(--dsw-focus-ring-width) solid
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
  z-index: 1;
}

/* :not(:disabled) reaches 0,4,0 — the host's .ghost:active:not(:disabled) is
 * 0,3,0 and also paints the pressed background. */
.dsh-tabs-icon-btn.dsh-pin.is-pressed:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
  color: var(--dsw-alias-state-business-primary);
}
.dsh-tabs-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}

.dsh-tabs-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dsh-tabs-btn:disabled {
  cursor: default;
  opacity: 0.6;
}

/* Each stacked row draws only its bottom seam, so neighbouring rows cannot double it and
 * the first row keeps the toolbar row's hairline as its top edge. */
.dsh-tabs-overlay-tab {
  position: relative;
  z-index: 11;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  height: 36px;
  /* Same inline inset as the toolbar row: both rows share a column, so their last control has
   * to end on one edge (the toolbar's 28px buttons put their 14px glyph 19px inside it). */
  padding: 0 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, var(--dsw-alias-bg-base));
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  flex-shrink: 0;
  box-sizing: border-box;
  user-select: none;
}

.dsh-tabs-overlay-tab[data-kind="subagent"],
.dsh-tabs-overlay-tab[data-kind="session"] {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--dsw-alias-bg-base));
  border-bottom-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 38%, var(--dsw-alias-border-l2));
}

.dsh-tabs-overlay-badge {
  flex-shrink: 0;
}

/* Filled with the ring colour itself: the same 45% amber the border used, composited over the bar.
 * White is only 1.4:1 there, so the label takes that hue darkened toward the primary ink instead
 * (5.7:1 in light, 4.9:1 in dark) and the chip stays in the amber family rather than turning brown. */
.dsh-tabs-overlay-tab[data-kind="subagent"] .dsh-tabs-overlay-badge,
.dsh-tabs-overlay-tab[data-kind="session"] .dsh-tabs-overlay-badge {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-label-primary));
}

.dsh-tabs-overlay-tab-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--dsh-content-font-size, 13px);
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}

/* A PathLabel primitive: .path declares 12px on the same element at 0,1,0. */
.dsh-tabs-overlay-tab-path.dsh-pin {
  user-select: text;
  cursor: text;
  font-size: var(--dsh-content-font-size, 13px);
  font-weight: 500;
}

/* Close and the copy actions share one hit box, so no icon button in the row drifts in size.
 * 28px like the toolbar's actions: same surface, same target, and the 14px glyphs end on the
 * same line in both rows. */
.dsh-tabs-overlay-close,
.dsh-tabs-overlay-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-xs);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  flex-shrink: 0;
}

.dsh-tabs-overlay-close:hover,
.dsh-tabs-overlay-icon-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dsh-tabs-overlay-close:disabled,
.dsh-tabs-overlay-icon-btn:disabled {
  cursor: default;
  opacity: 0.4;
  background: transparent;
}

.dsh-tabs-overlay-close:focus-visible,
.dsh-tabs-overlay-icon-btn:focus-visible {
  outline: var(--dsw-focus-ring-width) solid
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

/* The path copy leads its path, so it closes the row gap towards the label instead of the badge. */
.dsh-tabs-overlay-icon-btn[data-file-path-copy] {
  margin-right: -4px;
}

.dsh-tabs-overlay-mode {
  /* matches the 28px icon boxes it sits between, so the mode toggle shares their line */
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: var(--dsw-radius-xs);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
}

.dsh-tabs-overlay-mode:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.dsh-tabs-overlay-mode:focus-visible {
  outline: var(--dsw-focus-ring-width) solid
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

.dsh-tabs-file {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
}

.dsh-tabs-file-code {
  width: 100%;
  min-width: 0;
}

/* The title row already copies the whole file, so the host code banner's copy button would be a
 * third control for the same text. Its class is a build-hashed CSS module, so the icon's sprite id
 * inside the banner is the stable hook; the language label and the wrap toggle stay. */
.dsh-tabs-file-code [data-code-block-banner] button:has(svg[data-icon="dsw-icon-copy-outline-regular"]) {
  display: none;
}

.dsh-tabs-file-code .md-code-block {
  margin: 0 !important;
  --dsl-code-block-border-radius: 0px;
  --dsl-code-block-background: transparent;
}

.dsh-tabs-file-code .md-code-block[data-line-numbers] pre {
  padding: 6px 0 20px;
}

.dsh-tabs-file-code .md-code-block[data-code-wrap="false"] pre code {
  width: max-content;
  min-width: 100%;
}

.dsh-tabs-file-code .md-code-block[data-line-numbers] pre code > .line {
  padding-inline: calc(var(--dsl-code-block-line-number-width) + 34px) 22px;
}

.dsh-tabs-file-code .md-code-block[data-line-numbers] pre code > .line::before {
  inset-inline-start: 22px;
}

.dsh-tabs-file-code pre code > .line.dsh-tabs-linked-line {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent);
}

.dsh-tabs-file-markdown {
  max-width: 860px;
  margin: 0 auto;
  box-sizing: border-box;
  padding: 12px 16px;
  font-size: 13px;
  color: var(--dsw-alias-label-primary, #1e293b);
}

.dsh-tabs-file-markdown img {
  max-width: 100%;
  height: auto;
}

.dsh-tabs-file-media {
  display: flex;
  align-items: flex-start;
  justify-content: center;
}

.dsh-tabs-file-note {
  margin: 0;
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #64748b);
}

.dsh-tabs-file-image {
  display: block;
  max-width: calc(100% - 28px);
  max-height: calc(100% - 28px);
  object-fit: contain;
  margin: 14px auto;
}

.dsh-tabs-restore-btn.dsh-pin {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--dsw-alias-state-business-primary, #3964fe);
  color: #ffffff;
  border: 1px solid transparent;
  font-weight: 500;
}

@media (hover: hover) {
  .dsh-tabs-restore-btn.dsh-pin:hover:not(:disabled) {
    background: var(--dsw-alias-brand-hover, #2b54e8);
    color: #ffffff;
  }
}

@media (max-width: 767px) {
  [data-sidebar-drawer] [data-global-panel]:has(.dsh-tabs-toolbar-row) {
    padding-top: 0 !important;
  }

  .dsh-tabs-toolbar-row {
    height: 50px;
    padding-inline-start: max(48px, var(--dsh-frame-leading-clearance, 48px));
  }
}

[data-sidebar-drawer] .dsh-tabs-toolbar-row {
  padding-inline-start: max(48px, var(--dsh-frame-leading-clearance, 48px));
}

.dsh-tabs-overlay-view {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dsh-tabs-pane-body:has(.dsh-tabs-overlay-view) > [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll] {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* A file window keeps the composer exactly where the transcript left it: the document gets its
 * own bottom room and the fade is painted over it. Keying this on the window kind, not on the
 * preview element, keeps the composer's box independent of when the file finishes loading. */
.dsh-tabs-pane-wrapper[data-overlay-kind="file"] .dsh-tabs-file {
  box-sizing: border-box;
  padding-bottom: 36px;
}

.dsh-tabs-pane-wrapper[data-overlay-kind="file"] .dsh-tabs-overlay-view::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 28px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent) 0px,
    var(--dsw-alias-bg-base) 28px,
    var(--dsw-alias-bg-base) 100%
  );
  pointer-events: none;
}

.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content],
.dsh-tabs-side-window-body [data-slot-factory="conversation.content"] > [data-conversation-content] {
  flex: 1 1 0;
  height: 100%;
  width: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  --dsh-chat-content-width: min(100%, var(--dsh-tabs-content-width, 860px));
  --dsh-composer-card-max-width: min(calc(100% - 16px), calc(var(--dsh-tabs-content-width, 860px) + 32px));
  /* Thinner than the theme's 5px bar. */
  --dsh-scrollbar-width: 3px;
}

.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll],
.dsh-tabs-side-window-body [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll] {
  flex: 1 1 0;
  height: 100%;
  width: 100%;
  min-height: 0;
  overflow-x: hidden;
}

.dsh-tabs-pane-body [data-conversation-scroll] :is([class*="_scroll"], :has(> [data-chat-flow])),
.dsh-tabs-side-window-body [data-conversation-scroll] :is([class*="_scroll"], :has(> [data-chat-flow])) {
  padding: 16px 12px;
}

.dsh-tabs-pane-body [data-conversation-content] :is([class*="md-table-wide"], .md-table-wide),
.dsh-tabs-side-window-body [data-conversation-content] :is([class*="md-table-wide"], .md-table-wide) {
  width: 100% !important;
  max-width: 100% !important;
  margin-left: 0 !important;
  padding-left: 0 !important;
  overflow-x: auto !important;
  padding-bottom: 0 !important;
}
`;

export function registerSessionTabsStyles(pluginId: string): () => void {
	return installStyles(SESSION_TABS_CSS, pluginId);
}
