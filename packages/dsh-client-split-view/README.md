# @lukstei/dsh-client-split-view

## Summary

Replaces the single-session chat view with side-by-side session panes. Each pane can show a file, a plugin view, or a related session in an overlay. Open panes persist across reloads. Used directly by people running several sessions at once, and by the Kanban and Git review plugins through the `splitView` service.

## Table of Contents

- [End user guide](#end-user-guide)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="end-user-guide"></a>
## End user guide

Shows several sessions as side-by-side columns, with files, images, related sessions or reviews opened as overlays inside a pane. Open panes persist across reloads. [Full guide with demo and controls](https://lukstei.github.io/dsh-plugins/guide/dsh-client-split-view).

Install: `dsh plugin --profile <web|desktop> add @lukstei/dsh-client-split-view`

1. Add a second session to the split (for example from the Kanban sidebar).
2. Click a file or session link inside a pane to open it as an overlay there.
3. Double click a pane header to maximize it; double click again to restore.


-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-client-split-view`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: split-view
      name: '@lukstei/dsh-client-split-view'
```

No config. Client plugin (`platform: web`, `immediately: true`). Required services: `slots`, `sessions`, `uiWorkspace`, `uiSession`, `layout`, `remote`, `sidebarRight`, `remote.workspaceFiles`. The host entry requires `systemPrompt` and adds the [session link section](#model-experience).

### Plugin dependencies

Host `inject`: `systemPrompt` (@deepseek-ai/dsh-system-prompt, required). Client `inject`: `slots`, `sessions`, `uiWorkspace`, `uiSession`, `layout`, `remote`, `sidebarRight`, `remote.workspaceFiles`.

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `slots` | Required | @deepseek-ai/dsh-client-ui-slots | Plugin stays pending; never applies. |
| `sessions` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |
| `uiWorkspace`, `uiSession`, `layout` | Required | @deepseek-ai/dsh-client-ui-workspace, @deepseek-ai/dsh-client-ui-session, @deepseek-ai/dsh-client-ui-layout | Plugin stays pending; never applies. |
| `remote`, `remote.workspaceFiles` | Required | @deepseek-ai/dsh-api-gateway, @deepseek-ai/dsh-api-workspace-files | Plugin stays pending; never applies. |
| `sidebarRight` | Required | @deepseek-ai/dsh-client-ui-sidebar-right | Plugin stays pending; never applies. |

Code import (no mount): [`@lukstei/util-review-ui`](../util-review-ui/README.md) (`quote`, `useSelectionQuote`, `session-link`).

Provides the client service `splitView`.

Used by: [`dsh-client-kanban`](../dsh-client-kanban/README.md) (optional), [`dsh-client-review-git`](../dsh-client-review-git/README.md) (optional), [`dsh-session-handoff`](../dsh-session-handoff/README.md) (required, client side).

### Behavior

- Open sessions are equal-width columns. Gestures (focus, maximize, close, reorder, overlays) are listed in the [end user guide](https://lukstei.github.io/dsh-plugins/guide/dsh-client-split-view).
- Viewports under 768 px show one pane. Selecting a session replaces the current one, and maximize is disabled.
- State (open sessions, focus, overlays) is stored in `localStorage` under `dsh-client-split-view:state:v1` and restored once the session list is `ready`.
- A header control in `conversation.session.header.utilities` (`split-view-restore`) restores the split from the native view.
- While a pane is the pointer origin, `uiWorkspace.openSession` opens the target in that pane as a `session` overlay. `sidebarRight.openResource` opens a `file` overlay for file addresses; `uiWorkspace.startSession` creates a session and adds it as a pane. Other cases fall through to the originals. The overrides are restored on dispose.
- A left click on any anchor with a `dsh://sessions/{id}` href calls `uiWorkspace.openSession` (document capture listener); a left click on a `file://` anchor opens the file via `sidebarRight.openResource` (overlay in split panes, right sidebar otherwise). From a pane, `openSession` stacks a `session` overlay on the current one; a link to the host session, or to the session already on top, does nothing. An unknown session id is logged and raises `window.alert`.
- File overlays preview Markdown (rendered), images (png, jpg, gif, webp, avif, bmp, svg) or plain text. Clicking a local file link inside a Markdown overlay or a `session` overlay pushes onto that pane's overlay stack, resolving relative paths against the open document's directory and auto-paging/scrolling code previews to `#L...` or `:line` targets. The overlay tab row displays a kind badge (`Subagent`, `Session`, `File`, or custom slot `badge` / `Overlay`). When stacked, a back button pops one level (as does `Esc`), while **×** clears the stack; submitting a prompt clears the file/review overlay stack.
- Quotes use the file path and selected text and target the host pane's draft. Code previews also include the selected source line range when available.

### Service: `splitView`

`ISplitView` (from `@lukstei/dsh-client-split-view/client-contract`), provided on the Cordis client context:

| Member | Purpose |
|---|---|
| `getSnapshot`, `subscribe` | Observe `SplitState` (`sessionIds`, `focusedSessionId`, `maximizedSessionId`, `hoveredSessionId`, `suspended`, `overlays`, `overlayDepths`) |
| `openSession`, `toggleSession`, `removeSession`, `replaceSession`, `resetToSingle` | Pane membership |
| `openLinkedSession(hostId, targetId)` | Reveal open pane `hostId` and stack `targetId` over it |
| `setFocus`, `toggleMaximize`, `setHoveredSession`, `reorderSession` | Pane state |
| `suspend`, `resume`, `isSuspended`, `isSplitActive` | Switch between split and native view |
| `openSlotOverlay(hostId, slotName, title, props, options?)`, `closeOverlay(hostId)` | Factory overlays (optional `options.badge` label) |
| `setFallbackPanelId(id)` | Panel selected when the last pane closes; default `null` (native conversation). Integrations must restore `null` on disposal |

`openSlotOverlay` props must be JSON objects (pass `{}` for factories without input). Functions, cycles, class instances and non-finite numbers are rejected before the current overlay is replaced. Props persist and are restored on reload. The overlay tab stays closable if its factory provider unloads.

### Slots

| Slot | Kind | Purpose |
|---|---|---|
| `split.pane` | single, session | Conversation viewport per column |
| `split.overlay` | single, session | File, factory and child-session overlays |
| `split.pane.status` | single, session | Pane indicator |
| `split.subagent.status` | single, session | Subagent indicator (owner state `active` or `review`) |
| `split.pane.header.actions` | list, session | Plugin header actions; register through `ctx.slots.inject` |

CSS classes use `dsh-split-*`; pane roots carry `data-split-pane`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Host entry: session link system prompt section |
| [src/client/index.tsx](src/client/index.tsx) | Client entry: provides `splitView`, registers `main` / slots, hydration, navigation overrides, restore control. Re-exports `SplitStore`, `splitStore`, `ISplitView`, `SplitOverlay`, `SplitState` |
| [src/client/contract.ts](src/client/contract.ts) | Public types and Cordis/slot augmentations |
| [src/client/split-store.ts](src/client/split-store.ts) | `SplitStore`: membership, overlays, persistence, mobile rules |
| [src/client/SplitLayout.tsx](src/client/SplitLayout.tsx), [SplitPane.tsx](src/client/SplitPane.tsx), [SplitPaneHeader.tsx](src/client/SplitPaneHeader.tsx) | UI |
| [src/client/file-preview.ts](src/client/file-preview.ts) | Path to preview kind (`markdown`, `image`, `text`) |
| [src/client/styles.ts](src/client/styles.ts) | Stylesheet registration |

Each pane holds a `SessionReference` (source `splitView`) released on removal. The main view registers with key `split-view`; the registration precedes hydration because a re-applied fiber can restore a ready list synchronously. A pointer or focus interaction outside every pane (menus and dialogs excepted) clears the pointer origin.

Persisted: `localStorage` only. File overlays store address, owner session, path, title, and optional `fullPath` / `line` / `endLine`; loaded `contents` are not stored. Session overlays store target and title. Stacked entries persist under `overlayHistory` when present.

Tests: [tests/](tests/) (store, layout, overlays, header, hydration, styles).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- [`@lukstei/dsh-client-kanban`](../dsh-client-kanban/README.md): uses `splitView` for navigation and status.
- [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md): adds a header action and overlay.

<a id="model-experience"></a>
## Model Experience

No tools. One static system prompt section, `lukstei-dsh-plugins:session-links` (order `10500`, no interpolation):

> When you refer to a DSH session, write it as a Markdown link, `[title](dsh://sessions/<session-id>)`, so the user can open it.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The mobile threshold (768 px) is fixed.
- Split state is per browser (`localStorage`), not per user or host.
- No Review or Kanban dependency exists in this package; those plugins plug in through the service and slots.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, build, typecheck and tests.

</details>
