/** Styles for handoff bookkeeping rows in the transcript. */
import { installStyles } from "@lukstei/dsh-util/client/styles.ts";

export const HANDOFF_CSS = `
/* The transcript row of the carried approvals record; the chat keeps a row around an empty view. */
[data-chat-flow-kind="command"]:has([data-handoff-record]) {
  display: none;
}

.dsh-handoff-command-row {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}

.dsh-handoff-command-summary {
  min-width: 0;
  overflow: hidden;
  flex: 1 1 auto;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: calc(24px + var(--dsh-content-font-delta, 0px));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-handoff-command-summary[data-error="true"] {
  color: var(--dsw-alias-state-error-primary);
}

.dsh-handoff-card {
  --dsh-handoff-fill: var(--dsw-static-neutral-50);
  --dsh-handoff-hover: var(--dsw-static-neutral-100);
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  width: 100%;
  max-width: 860px;
  height: 60px;
  padding: 8px 10px;
  overflow: hidden;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsh-handoff-fill);
  color: var(--dsw-alias-label-primary);
  transition: background-color 120ms ease;
}

body[data-ds-dark-theme] .dsh-handoff-card {
  --dsh-handoff-fill: var(--dsw-static-neutral-850);
  --dsh-handoff-hover: var(--dsw-static-neutral-800);
}

@media (hover: hover) {
  .dsh-handoff-card[data-clickable="true"]:hover {
    background: var(--dsh-handoff-hover);
  }
}

.dsh-handoff-card[data-clickable="true"] {
  cursor: pointer;
}

.dsh-handoff-card:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
}

.dsh-handoff-card-icon {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  pointer-events: none;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-static-neutral-00) 50%, transparent);
  color: var(--dsw-alias-link);
}

body[data-ds-dark-theme] .dsh-handoff-card-icon {
  background: color-mix(in srgb, var(--dsw-static-neutral-00) 5%, transparent);
}

.dsh-handoff-card-details {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.dsh-handoff-card-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}

.dsh-handoff-card-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
  font-size: 10px;
  font-weight: 400;
  line-height: 16px;
}

.dsh-handoff-parent-message {
  --dsh-handoff-parent-fill: var(--dsw-static-neutral-50);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 860px;
  min-width: 0;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsh-handoff-parent-fill);
  color: var(--dsw-alias-label-primary);
}

body[data-ds-dark-theme] .dsh-handoff-parent-message {
  --dsh-handoff-parent-fill: var(--dsw-static-neutral-850);
}

.dsh-handoff-parent-message-label {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}

.dsh-handoff-parent-message-body {
  min-width: 0;
  overflow-wrap: anywhere;
}
`;

export function registerHandoffStyles(pluginId: string): () => void {
	return installStyles(HANDOFF_CSS, pluginId);
}
