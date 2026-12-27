/** Styles for the floating session reference match navigator; every class is plugin-scoped. */
import { installStyles } from "@lukstei/dsh-util/client/styles.ts";

export const SESSION_REF_CSS = `
.dsh-session-ref-bar {
  position: fixed;
  top: 12px;
  left: 12px;
  z-index: 1200;
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: calc(100vw - 24px);
  padding: 4px 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-panel);
  font: var(--dsw-font-xs-13);
}

.dsh-session-ref-bar:focus {
  outline: none;
}

.dsh-session-ref-bar:focus-visible {
  outline: 1px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}

.dsh-session-ref-count {
  min-width: 3.5ch;
  padding: 0 6px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}

.dsh-session-ref-divider {
  flex: none;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--dsw-alias-border-l2);
}

.dsh-session-ref-message {
  max-width: 52ch;
  padding: 0 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-secondary);
}

.dsh-session-ref-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}

.dsh-session-ref-button svg {
  width: 15px;
  height: 15px;
  flex: none;
}

.dsh-session-ref-button:disabled {
  opacity: 0.35;
  cursor: default;
}

@media (hover: hover) {
  .dsh-session-ref-button:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}

.dsh-session-ref-button:focus-visible {
  outline: 1px solid var(--dsw-alias-state-business-primary);
  outline-offset: -1px;
}

.dsh-session-ref-close {
  color: var(--dsw-alias-label-secondary);
}

/* Match passage highlight — rounded spans with an opaque pre-blended tint. */
[data-session-ref-match] {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #2563eb) 22%, var(--dsw-alias-bg-base, #fff));
  padding-block: 6px;
  box-decoration-break: slice;
  -webkit-box-decoration-break: slice;
}

pre [data-session-ref-match] {
  padding-block: 3px;
}

[data-session-ref-match-edge~="start"] {
  border-start-start-radius: 6px;
  border-end-start-radius: 6px;
}

[data-session-ref-match-edge~="end"] {
  border-start-end-radius: 6px;
  border-end-end-radius: 6px;
}

a[href="dsh://ref"] > svg,
a[href^="dsh://ref?"] > svg,
a[href^="dsh://ref#"] > svg {
  display: none;
}

a[href="dsh://ref"]::before,
a[href^="dsh://ref?"]::before,
a[href^="dsh://ref#"]::before {
  content: "" / "";
  display: inline-block;
  width: 1.1em;
  height: 1.1em;
  vertical-align: calc(0.5cap - 0.55em);
  margin-inline: 0.25em 0.125em;
  background-color: currentColor;
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='9 14 4 9 9 4'/%3E%3Cpath d='M20 20v-7a4 4 0 0 0-4-4H4'/%3E%3C/svg%3E") no-repeat center / contain;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='9 14 4 9 9 4'/%3E%3Cpath d='M20 20v-7a4 4 0 0 0-4-4H4'/%3E%3C/svg%3E") no-repeat center / contain;
}
`;

export function registerSessionRefStyles(pluginId: string): () => void {
	return installStyles(SESSION_REF_CSS, pluginId);
}
