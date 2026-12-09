/** Styles for the Session Tabs plugin. */

export const SESSION_TABS_CSS = `
.dsh-tabs-root {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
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

[data-slot-factory="sessionTabs.title"] {
  display: contents;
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

.dsh-tabs-crumb-seg:has(.dsh-tabs-icon-btn) {
  gap: 4px;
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
  color: var(--dsw-alias-label-caption);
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

.dsh-tabs-toolbar-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
}

.dsh-tabs-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-tabs-pane [data-conversation-scroll] {
  scroll-padding-top: 8px;
}

/* The pane has no toggle for the native Session panel, so its docked card on
   wide panes is hidden; jobs and subagents live in the toolbar pills. */
.dsh-tabs-pane [data-session-panel] {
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
.dsh-tabs-pane-wrapper.is-warn {
  --dsw-alias-button-info-fill: var(--dsw-alias-state-warn-primary);
  --dsw-alias-button-info-hover: var(--dsw-alias-state-warn-secondary);
}

/* The header scrolls out of sight while the composer stays at the bottom, so an open window also
 * runs a rail down its body: the one mark that survives scrolling. */
.dsh-tabs-pane-wrapper.is-warn.has-overlay .dsh-tabs-pane-body::after {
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
  padding: 0 8px 0 12px;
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

/* Close and the copy actions share one hit box, so no icon button in the row drifts in size. */
.dsh-tabs-overlay-close,
.dsh-tabs-overlay-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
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
  height: 24px;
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

.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content] {
  flex: 1 1 0;
  height: 100%;
  width: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  --dsh-chat-content-width: min(100%, 860px);
}

.dsh-tabs-pane-body > [data-slot-factory="conversation.content"] > [data-conversation-content] > [data-conversation-scroll] {
  flex: 1 1 0;
  height: 100%;
  width: 100%;
  min-height: 0;
  overflow-x: hidden;
}

.dsh-tabs-pane-body [data-conversation-scroll] :is([class*="_scroll"], :has(> [data-chat-flow])) {
  padding: 16px 12px;
}

.dsh-tabs-pane-body [data-conversation-content] :is([class*="md-table-wide"], .md-table-wide) {
  width: 100% !important;
  max-width: 100% !important;
  margin-left: 0 !important;
  padding-left: 0 !important;
  overflow-x: auto !important;
  padding-bottom: 0 !important;
}
`;

export function registerSessionTabsStyles(pluginId: string): () => void {
	if (typeof document === "undefined") return () => {};
	const styleEl = document.createElement("style");
	styleEl.setAttribute("data-plugin", pluginId);
	styleEl.textContent = SESSION_TABS_CSS;
	document.head.appendChild(styleEl);
	return () => {
		styleEl.remove();
	};
}
