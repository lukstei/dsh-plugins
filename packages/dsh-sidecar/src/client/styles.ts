/** Styles for the Sidecar card; the native panel's row rules live in whichever panel draws it. */
import { SESSION_ACTIVITY_CSS } from "@lukstei/dsh-util/client/session-activity.ts";
import { installStyles } from "@lukstei/dsh-util/client/styles.ts";
export const SIDECAR_CSS = `
/* The transcript row of a saved card update; an empty row would still take the gap between rows. */
[data-chat-flow-kind="command"]:has([data-sidecar-record]) {
  display: none;
}

/* Rows take the panel's 13px/20px text token whole; the row geometry derives from its
 * line height rather than a fixed line box, so icon and text share the first-line box. */
[data-sidecar-card] [data-session-panel-row] {
  font: var(--dsw-font-xs-13);
}

/* Section headings share the panel title's voice; more space above than below groups
 * each heading with the rows it names. */
[data-sidecar-card] .dsh-sidecar-heading {
  margin: 12px 0 2px;
  padding: 0 6px;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
  font-weight: 500;
}

/* The section title row draws the button outside the card.
 * The 24px target matches the UI's controls; the glyph is smaller so it reads as chrome. */
.dsh-sidecar-options-button {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}

/* An open menu keeps the button's surface, so the trigger still reads as the menu's anchor. */
.dsh-sidecar-options-button:hover,
.dsh-sidecar-options-button[aria-expanded="true"] {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
}

.dsh-sidecar-options-button:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: -2px;
}

/* The card's texts wrap instead of running off the row, and stop after three
 * lines: a longer text becomes a button (see TextRow) that lifts the clamp. Both
 * panels otherwise force one clipped line, so these rules carry the sidecar card
 * in whichever panel draws it. */
[data-sidecar-card] [data-session-panel-row] > [data-row-part="body"] {
  align-items: flex-start;
  height: auto;
  min-height: 28px;
  padding: max(0px, calc((28px - var(--dsw-font-xs-13-line-height)) / 2)) 0;
  /* The min-height counts the padding, so a one-line row stands 28px like a jumpable
   * row's <button> body, which the theme already sizes border-box. */
  box-sizing: border-box;
}

[data-sidecar-card] [data-session-panel-row] > [data-row-part="body"] > [data-row-part="icon"] {
  height: var(--dsw-font-xs-13-line-height);
  color: var(--dsw-alias-label-secondary);
}

/* The 16px slot keeps the panel's icon column; the glyph is a step smaller than the
 * text's line so it supports the words instead of outweighing them. */
[data-sidecar-card] [data-session-panel-row] [data-row-part="icon"] svg {
  width: 14px;
  height: 14px;
}

[data-sidecar-card] [data-row-part="content"] {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  white-space: normal;
  overflow-wrap: anywhere;
}

/* A commit subject is the git message verbatim: two lines, then an ellipsis. */
[data-sidecar-card] [data-row-part="content"][data-lines="2"] {
  -webkit-line-clamp: 2;
}

[data-sidecar-card] [data-row-part="content"][data-expanded] {
  display: block;
  -webkit-line-clamp: none;
  overflow: visible;
}

/* A resolved problem keeps its check icon and is struck out. */

[data-sidecar-card] [data-session-panel-row][data-done] [data-row-part="content"] {
  text-decoration: line-through;
  color: var(--dsw-alias-label-tertiary);
}

[data-sidecar-card] [data-session-panel-row][data-done] [data-row-part="icon"] {
  color: var(--dsw-alias-label-tertiary);
}

/* Next steps sit under their own heading and are the card's only rows that write to the
 * reply box; the native panel row paints their whole-row hover fill. A required step
 * keeps primary contrast in its icon and text; an optional one stays secondary. */

[data-sidecar-card] [data-session-panel-row][data-next-step="required"] [data-row-part="icon"] {
  color: var(--dsw-alias-label-primary);
}

[data-sidecar-card] [data-session-panel-row][data-next-step="required"] [data-row-part="content"] {
  font-weight: 500;
}

/* The tag is pinned to the row's right edge and never shrinks; the text truncates first. */
[data-sidecar-card] [data-row-part="tag"] {
  flex: 0 0 auto;
  margin-left: auto;
  margin-block-start: max(
    0px,
    calc((var(--dsw-font-xs-13-line-height) - 16px) / 2)
  );
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dsw-alias-markdown-tag);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
}

[data-sidecar-card] .dsh-sidecar-expand {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  align-self: flex-start;
  flex: 0 0 26px;
  height: 26px;
  /* The control centers on the first line, not on a wrapped row's full height. */
  margin-block-start: max(
    1px,
    calc(var(--dsw-font-xs-13-line-height) / 2 - 13px)
  );
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}

[data-sidecar-card] .dsh-sidecar-expand:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

[data-sidecar-card] .dsh-sidecar-expand:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: -2px;
}

[data-sidecar-card] .dsh-sidecar-expand:disabled {
  opacity: 0.5;
  cursor: wait;
}

/* The transcript row a jump landed on; the reveal helper sets and clears the attribute. */
[data-sidecar-jump-target] {
  border-radius: 8px;
  outline: 1px solid var(--dsw-alias-border-selected);
  outline-offset: 2px;
}

/* The answer passage a hovered next step was taken from, wrapped by quote-highlight.ts.
 * The vertical padding bridges the leading so consecutive lines join into one region, and
 * only the region's outer corners are rounded, which is why the corners are not part of
 * this rule. The tint is opaque, pre-blended over the transcript surface: the line boxes
 * overlap once they cover the leading, and a translucent tint would composite into seams. */
[data-sidecar-source] {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 22%, var(--dsw-alias-bg-base, #fff));
  padding-block: 6px;
  box-decoration-break: slice;
  -webkit-box-decoration-break: slice;
}

/* A code block's leading is tighter than the prose fill, so the fill shrinks with it: 3px
 * bridges the code leading (19px on a 12px font, and with it the size setting) without
 * painting over the neighbouring line's glyphs. */
pre [data-sidecar-source] {
  padding-block: 3px;
}

[data-sidecar-source-edge~="start"] {
  border-start-start-radius: 6px;
  border-end-start-radius: 6px;
}

[data-sidecar-source-edge~="end"] {
  border-start-end-radius: 6px;
  border-end-end-radius: 6px;
}

.dsh-sidecar-error {
  margin: 0 6px 6px 26px;
  color: var(--dsw-alias-label-primary);
  font: var(--dsw-font-xxs-12);
}

/* Failure notices share the freshness note's secondary ink: they are status lines, and
 * a red or primary-ink notice would read louder than the card's own copy. */
.dsh-sidecar-failure {
  margin: 6px 6px 2px;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
}

/* System copy under the card: a status line, not a failure and not a model entry. */
.dsh-sidecar-note {
  margin: 6px 6px 2px;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
}

/* A row whose text is the card's own copy: calmer and smaller than a written entry, so a
 * placeholder never reads as an outcome. Its line box inherits the row's line height so the
 * text centers on the row's icon. */
[data-sidecar-card] [data-row-part="content"].dsh-sidecar-system {
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
  line-height: inherit;
}

${SESSION_ACTIVITY_CSS}

/* The request row while its summary is still being written: three dots in the panel's
 * secondary ink, staggered so the row reads as activity rather than as text. */
.dsh-sidecar-loading-dots {
  display: flex;
  align-items: center;
  gap: 3px;
  height: var(--dsw-font-xs-13-line-height);
}

.dsh-sidecar-loading-dots > span {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary);
  animation: dsh-sidecar-dot-bounce 1.2s ease-in-out infinite;
}

.dsh-sidecar-loading-dots > span:nth-child(2) {
  animation-delay: 0.15s;
}

.dsh-sidecar-loading-dots > span:nth-child(3) {
  animation-delay: 0.3s;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-sidecar-loading-dots > span {
    animation: none;
    opacity: 0.55;
  }
}

@keyframes dsh-sidecar-dot-bounce {
  0%, 60%, 100% {
    opacity: 0.45;
    transform: translateY(0);
  }
  30% {
    opacity: 1;
    transform: translateY(-3px);
  }
}

/* The loading dots are decorative; this carries the same words to assistive technology. */
.dsh-sidecar-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
`;

export function registerSidecarStyles(pluginId: string): () => void {
	return installStyles(SIDECAR_CSS, pluginId);
}
