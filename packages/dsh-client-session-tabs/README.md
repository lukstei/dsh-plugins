# @lukstei/dsh-client-session-tabs

## Summary

Shows one session in a left-aligned, capped-width workspace with a toolbar row above it, and can stack a file, a plugin view or a related session over it as windows — or, when at least 700px of free space remains right of the frame border, show the same window stack in a column beside the frame while the host session stays visible. A side panel draws the sections other plugins register, so a card such as the Sidecar status stays beside the transcript on a wide window. The Kanban sidebar is the list of sessions; a session you open by hand keeps a row with a close button. The Kanban, Git review and session handoff plugins use it through the `sessionTabs` service.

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

One session in a left-aligned, capped-width workspace, with the workspace and title above it, plugin cards in a side panel, and files, images, related sessions or reviews as windows on top — or beside the frame on wide screens. [Full guide with demo and controls](https://lukstei.github.io/dsh-plugins/guide/dsh-client-session-tabs).

Install: `dsh plugin --profile <web|desktop> add @lukstei/dsh-client-session-tabs`

1. Click a session in the Kanban sidebar; it fills the main view.
2. Click a file link or a related session; it opens as a window with its own title bar.
3. Open a finished session and close it again with **×** in its row or the toolbar.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-client-session-tabs`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: session-tabs
      name: '@lukstei/dsh-client-session-tabs'
```

No config. Client plugin (`platform: web`, `immediately: true`). The host entry requires `systemPrompt` and adds the [session link section](#model-experience).

### Plugin dependencies

Host `inject`: `systemPrompt` (@deepseek-ai/dsh-system-prompt, required).

The client is one package with five sub-plugins, each declaring only what it uses:

| Sub-plugin | Owns | Client `inject` |
|---|---|---|
| workspace | Main panel, the one pane, hydration, panel selection | `slots`, `uiWorkspace`, `sessions`, `workspaces` |
| windows | File/session/slot windows over the pane | `slots`, `uiWorkspace`, `remote.workspaceFiles`, `sidebarRight` |
| routing | Sends pane-originated navigation into windows, hands resources to the Sidebar | `uiWorkspace`, `sidebarRight`, `layout`, `workspaces`, `conversation` |
| restore control | **Back to sessions** in the conversation header | `slots` |
| background jobs | The shown session's jobs pill in the toolbar | `slots`, `jobs` |

The entry itself also requires `sessions`, `uiWorkspace`, `layout` and `workspaces`; `slots` too.

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `slots`, `layout`, `workspaces` | Required | @deepseek-ai/dsh-client-ui-slots, @deepseek-ai/dsh-client-ui-layout, @deepseek-ai/dsh-api-workspace-controller | Plugin stays pending; never applies. |
| `sessions`, `uiWorkspace` | Required | @deepseek-ai/dsh-api-session-controller, @deepseek-ai/dsh-client-ui-workspace | Plugin stays pending; never applies. |
| `remote`, `remote.workspaceFiles`, `sidebarRight` | Optional per capability | @deepseek-ai/dsh-api-workspace-files, @deepseek-ai/dsh-client-ui-sidebar-right | Only the windows stay pending: the pane still shows conversations, without file previews. |
| `sidebarRight` (routing) | Optional per capability | @deepseek-ai/dsh-client-ui-sidebar-right | Resources that the pane cannot show are not handed off; the rest works. |
| `conversation` (routing) | Optional per capability | @deepseek-ai/dsh-client-ui-conversation | Routing stays pending: navigation is not redirected into the workspace. |
| `jobs` | Optional | @deepseek-ai/dsh-api-job-controller | The background-jobs pill stays away; the pane and its other toolbar actions are unchanged. |

Code import (no mount): [`@lukstei/dsh-util`](../dsh-util/README.md) (`QuoteSource`, `session-link`, `client-sessions`, `subagent-hierarchy`, `chat-dom`, `method-override`, `conversation-pane-phase`, `session-activity`, `styles`).

Provides the client service `sessionTabs`.

Used by: [`dsh-client-kanban`](../dsh-client-kanban/README.md) (optional), [`dsh-client-review-git`](../dsh-client-review-git/README.md) (optional), [`dsh-session-handoff`](../dsh-session-handoff/README.md) (required, client side).

### Behavior

- One selected session; the toolbar, conversation and docked side panel sit in one left-aligned frame that caps at 1385px, painted with `--dsw-alias-bg-base`, and ends on the right with a 0.5px `--dsw-alias-border-l3` hairline, the same rule as the sidebar and session header. The unused space right of the frame uses the sidebar fill (`--dsw-specific-sidebar-fill`), so the frame reads as a content sheet on app chrome. The conversation pane fills the space left of the docked panel, so the centered 860px transcript and the 892px composer card keep their gutters; the panel adds its 305px column with 8px side margins and stays bound to the frame's right side. With the panel closed the pane takes the full frame width. There is no tab strip and no minimize.
- An open window stack stays in the pane while there is less than 700px of free space right of the frame border. From 700px of free space (a center column of at least 2085px with the 1385px frame), the same window stack moves into a column right of the frame border: the frame keeps its 1385px width and its right hairline, the host pane shows its normal transcript and composer, and the side column fills the rest with the shared window title rows and top window body. The threshold is measured from the root and frame widths with a `ResizeObserver`, so sidebar and rightbar changes move the same stack between placements without a persisted preference. Crossing the threshold remounts the window body (a partially loaded file reloads its first page and plugin-local window state resets), while the stack, file scroll position, fully loaded file contents and host draft survive.
- The toolbar row is always visible: the session title and `sessionTabs.toolbar.actions`, one ordered list. Session-tabs' own chrome is entries in it too — the subagent menu (`order: -5`, owner of the `sessionTabs.subagent.status` slot its rows and trigger render), the side-panel toggle (`order: 90`, drawn only while a section is registered and the pane's width is measured) and the native-view button (`order: 100`, last); plugins contribute the actions between them.
- The side panel draws `sessionTabs.panel.section`: one block per registration with the registration's `label` as its title and the section component as its body. From 1100px of pane width the card docks in a column of its own, so the transcript and the composer make room and nothing is covered, and the transcript's scrollbar thumb, which then sits between text and card, shows only while the pointer is over the conversation; below that the same card is a pop-up over the session. The pop-up is portaled to the page body, past the pane's overflow clip, and placed by CSS anchor positioning against the toolbar toggle (`anchor-name: --dsh-tabs-panel`, `position-anchor`, `anchor(bottom)`), the way DSH's dropdowns are; `MenuSurface` supplies the menu material, and the card adds only its size, viewport caps and scrollport. It takes no room from the workspace and closes on `Esc`, a press outside it, or focus leaving it for anywhere but its toggle. The toolbar toggle is one pressed icon button in both presentations (`aria-pressed`, `is-pressed`): docked, that press is the remembered choice (`localStorage`, `dsh-client-session-tabs:panel:v1`, default shown); floating, it lasts while the pop-up is open, which starts hidden and is not stored. A section that renders nothing takes no room, the card disappears when no section has content, and an open window hides the card while the window renders in the pane; when the window sits in the side column, the card stays visible (if the panel is open) inside the frame beside the host pane. A section component receives the owner props `presentation` (`docked` or `overlay`) and `dismissOverlay()`; the two panels pass the same values, and rows that use the native markup (`data-session-panel-row`, `data-row-part`) are laid out by both panels.
- With the job controller loaded, the toolbar carries a background-jobs pill as the leading action (`order: -10`, ahead of the subagent menu at `-5`): the layers icon and `1 job` / `2/3 jobs`, the same grammar as the subagent label. A live job enters the pill and menu only after it has run for half a second, so commands that finish in a few hundred milliseconds never mount the pill or appear in an open menu; settled jobs appear at once and keep counting as ongoing for a second after settlement. Being first in the list, a pill appearing or disappearing never moves the subagent menu or the action buttons. Its menu lists live jobs first, then settled ones, each with a state dot, the command, the producing kind, the elapsed time, and the live progress or terminal reason. Choosing a row opens the session's native view, where the Background jobs panel expands the output and stops a job. The pill hides while the session has no visible jobs. The roster is the native one: the session's own jobs plus every unowned job, process-local, so a reload starts empty.
- The session title (status, `workspace / parent / title` breadcrumb, title slots) is one Component Factory, `sessionTabs.title`, rendered by the toolbar and by every session window header, so its buttons never move. A title button closes the windows above its own title, then opens its target: from the toolbar this replaces the stack, from the top window it stacks.
- The current title is a copy control: clicking it copies the session name (the plain `displayTitle`, without the `Subagent:` decoration). The toolbar also shows the id of the session it displays in short form — a leading `session-` stripped, then the first 8 characters, so the rest of the UUID never appears on screen — in caption gray directly after the title. It stays out of the layout until the title strip is hovered or keyboard-focused, so an idle toolbar shows only the title and the title keeps its full width; clicking it copies the full id without the prefix. Both controls take the review card's commit-message hover surface (`--dsw-alias-interactive-bg-hover` at `1px 4px` padding over a `-4px` inline margin, so the text does not move), reveal a copy glyph on hover or keyboard focus and hold a check for a second after a successful write; window title bars keep the name copy and omit the id.
- The Kanban sidebar lists live sessions plus the sessions you opened that are not live. Those rows, and the toolbar, show a close button in place of the status dot.
- `close(id)` is the one way a session leaves the view (close button, Done or Hold, delete, archive). The `setNextView` resolver decides what follows; a close never switches away from the board or settings.
- `sessionTabs.open(hostId, target, options?)` replaces the open windows by default. Pass `{ stack: true }` to push (only for opens from inside a subwindow) or `{ from: n }` to keep the first `n` windows. The `navigation.ts` wrappers for the host's `openSession`/`openResource` carry no origin, so a capture-phase click listener records whether the click was inside a window (`.dsh-tabs-side-window`, `.dsh-tabs-overlay-view`) until the end of that tick; those opens stack only then.
- Windows are kept per session: switching away and back restores the stack you had open there. Submitting a prompt closes file and slot windows while their stack renders in the pane; in the side column they stay open. `Esc` closes the top window and consumes the key press in either placement, so it does not count towards the host's `Esc Esc` stop; it is ignored behind a dialog, during IME composition and on key repeat. A keyboard close moves focus to the next window's close button, else the composer. Archived and deleted sessions lose their windows.
- A regular session window (not a subagent window) carries a maximize button (the fullscreen icon) before its close control. Clicking it closes the shown root session and all its stacked windows, then shows that session as the new root; the old session stays in the session list and starts again without a window stack. `openStandalone(id)` exposes the same transition to plugins.
- A `session` window is drawn in the same orange as a `subagent` window, because both mean the next prompt goes to a session other than the pane's own: the title bar is tinted and hairlined, the badge is a warm amber chip with a deep amber label, a 2px rail runs down the window body, and the send button turns orange. The title itself stays in the normal label color, because amber text on the cream bar is only 2:1. The rail appears only while a window is open; a subagent shown as the main view keeps just the orange send button. On a pane showing a regular session, file and review windows keep the normal blue send button, since they submit to the session underneath. A session window beside the frame keeps its rail, badge and orange send button on the right side only; the host pane on the left keeps its own tone.
- Handoff: `replace(old, new)` moves the selection to the new session when the old one was selected, and brings the workspace forward only if it or the native view was on screen; otherwise it only drops the old session's windows.
- ⌘ (macOS) or Ctrl + ↑/↓ cycles sessions in the *Kanban* sidebar, which owns that list, while the workspace is on screen.
- `localStorage` keeps `selectedId` and the native flag under `dsh-client-session-tabs:state:v1` and restores them once the session and workspace lists are `ready`. The saved view is only shown when no global panel is selected, so a panel the user opened first keeps the main view.
- Each session's window stack, with the scroll position of its file windows, is kept in `sessionStorage` (`dsh-client-session-tabs:windows:v1`), so it survives a plugin hot reload and a page refresh but not closing the browser tab. File text is read again. A session window whose session can no longer be retained is dropped. A long file restores only within its first loaded page.
- `uiWorkspace.openSession` inside the pane opens the target as a `session` window; from anywhere else it selects the session. While the pane is on screen, `uiWorkspace.startSession` takes the native route without leaving it: `connectWorkspace` returns the blank session of the requested workspace (else the shown session's, else the most recently used one), which is selected, and a `prompt` option goes to `conversation.input.requestDraftInitialization`. Without any workspace the original runs. The overrides are restored on dispose only while each is still the current one, and a disposed override passes calls through instead of rerouting; `@lukstei/dsh-util/hack/method-override` owns that capture/restore and the link click filter below.
- The right Sidebar mounts only for the Session in the native view. While the workspace is on screen, `sidebarRight.openResource` opens file addresses as a `file` window. Every other resource, `openTab` and `openContent` switch to the native view and replay the call once `sidebarRight.mounted` names the session (retried for up to 60 frames, then `window.alert`). **Back to sessions** (`conversation.session.header.utilities`, id `session-tabs-restore`) returns.
- A Workspace picked in the empty-state picker of the pane or a `session` window goes to `uiWorkspace.openWorkspace`.
- A left click on a `dsh://sessions/{id}` anchor calls `uiWorkspace.openSession`; a `file://` anchor opens as a file window in the workspace view, otherwise via `sidebarRight.openResource`.
- File windows preview Markdown (with **Source** / **Rendered**), images or plain text, resolving relative links and scrolling to `#L...` or `:line` targets. A failed **Load more** shows the error and keeps the button. Every file window's title row shows the file's path (`fullPath` when resolved, else `path`), relative to the owning session's working directory when the file is inside it. A copy icon before it copies the unshortened path; the front window adds the copy-contents icon at the end of the row (absent for images, disabled until every page has loaded). In the source/code body the host code banner's own copy action is hidden (`.dsh-tabs-file-code [data-code-block-banner] button:has(svg[data-icon="dsw-icon-copy-outline-regular"])`), so the title row is the only copy control there; its language label and wrap toggle stay. The `File` badge is the blue classification chip (`info` tone), the same one a review's custom badge uses.

### Service: `sessionTabs`

`ISessionTabs` (from `@lukstei/dsh-client-session-tabs/client-contract`), provided on the Cordis client context:

| Member | Purpose |
|---|---|
| `getSnapshot`, `subscribe` | Observe `SessionTabsState` (`selectedId`, `native`, `overlays`, `overlayStacks`) |
| `select(id)` | Show a session, leaving the native view |
| `close(id)` | Drop the session's windows; when it is selected, move to the next view |
| `replace(oldId, newId)` | Handoff: `newId` takes over from `oldId`; the shown session follows |
| `openStandalone(id)` | Close the shown root session and its windows, then show the session window `id` as the new root |
| `onSelect(listener)` | Called with the id on `select`, on a `replace` of the shown session and on `openStandalone`, before the state is published; not on restore or close |
| `openNative()`, `closeNative()` | Show the selected session in the native view and come back |
| `open(hostId, target, options?)`, `closeOverlay(hostId, from?)` | Push a `session`, `file` or `slot` window over `hostId`'s pane (`from: n` first drops the windows from position `n` up; `0` starts over); a session shown in a window resolves to the pane holding it. Close from index `from` upward |
| `setNextView(resolve)` | `resolve(closedId)` returns `{ sessionId }` or `{ panelId }`; without a resolver the native view. Integrations must reset it to `undefined` on disposal |

`slot` target props must be JSON objects (pass `{}` for factories without input). Functions, cycles, class instances and non-finite numbers are rejected before the current window is replaced. The window title bar stays closable if its factory provider unloads.

### Slots

| Slot | Kind | Purpose |
|---|---|---|
| `sessionTabs.pane` | single, session | The one conversation pane |
| `sessionTabs.overlay` | single, session | File, factory and child-session windows |
| `sessionTabs.title.status` | single, session | Status on a window title |
| `sessionTabs.tab.status` | single, session | Status on the toolbar title, which may offer an action instead |
| `sessionTabs.subagent.status` | single, session | Subagent indicator (owner state `active` or `review`) |
| `sessionTabs.toolbar.actions` | list, session | Every toolbar action in ascending `order`: the plugin actions plus session-tabs' own subagent menu (`-5`) and native-view button (`100`); register through `ctx.slots.inject` |
| `sessionTabs.title.prefix`, `sessionTabs.title.suffix` | list, session | Before and after every session title, scoped to that title's session. Owner `openSession(id)` |
| `sessionTabs.panel.section` | list, session | Sections of the sidebar-less side panel, shaped like the native `conversation.session.panel.section` (`presentation`, `dismissOverlay`); the registration's `label` is the section title, and a section with nothing to show renders `null` |
| `sessionTabs.panel.section.actions` | keyed, session | Trailing content in a section's title row, keyed by the section's registration `id` and shaped like the native `conversation.session.panel.section.actions`; the title keeps its full width until something registers under that `id`, so a title row holds live content rather than controls only where a plugin puts one |

#### Toolbar actions from another plugin

`sessionTabs.toolbar.actions` is the extension point for plugin buttons: one list entry each, rendered in ascending `order` between the jobs pill and the native-view button. No workspace code changes, no import from this package's components: the action is a normal slot component typed as `PropsRuntime<"sessionTabs.toolbar.actions">` (it receives the shown `sessionId`, `useSession`, `useSessions` and the slot renderers), so it acts on whichever session the toolbar currently shows. Register it through a nested plugin, which stays pending while session-tabs is unmounted:

```ts
ctx.plugin({
  inject: ["sessionTabs"],
  apply(tabsCtx) {
    tabsCtx.effect(
      () =>
        tabsCtx.slots.inject("sessionTabs.toolbar.actions", () =>
          tabsCtx.slots.register(
            { name: "sessionTabs.toolbar.actions", id: "my-plugin.action", order: 20 },
            MyToolbarAction,
          ),
        ),
      "my-plugin: toolbar action",
    );
  },
});
```

The action owns its own state and menu; this package only renders the row and spaces the entries (`dsh-tabs-icon-btn` is the icon-button class the other actions use).

CSS classes use `dsh-tabs-*`; the pane root carries `data-session-pane`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Host entry: session link system prompt section |
| [src/client/index.tsx](src/client/index.tsx) | Client entry: provides `sessionTabs`, mounts the workspace, windows, routing and restore sub-plugins |
| [src/client/contract.ts](src/client/contract.ts) | Public types and Cordis/slot augmentations |
| [src/client/session-tabs-store.ts](src/client/session-tabs-store.ts) | `SessionTabsStore`: selection, windows, persistence |
| [src/client/SessionTabs.tsx](src/client/SessionTabs.tsx) | Toolbar row, pane and window occupants |
| [src/client/SidePanel.tsx](src/client/SidePanel.tsx) | Side panel card and its toolbar control (switch while docked, button while floating) |
| [src/client/panel-store.ts](src/client/panel-store.ts) | Panel open preference and section roster |
| [src/client/JobsPill.tsx](src/client/JobsPill.tsx) | Toolbar background-jobs pill and its menu |
| [src/client/jobs-view.ts](src/client/jobs-view.ts) | Pill ordering, dot semantics, duration and copy |
| [src/client/file-preview.ts](src/client/file-preview.ts) | Path to preview kind (`markdown`, `image`, `text`) |
| [src/client/styles.ts](src/client/styles.ts) | Stylesheet registration |

The shown session holds one `SessionReference` (source `sessionTabs`); switching releases it and windows hold their own references. The main view registers with key `session-tabs`; that registration runs before hydration because a re-applied fiber can restore a ready list synchronously and selecting an unregistered panel throws. `SessionTabsView` measures the root and frame widths to pick the stacked or side placement (`SIDE_WINDOW_MIN_AVAILABLE` in `styles.ts`), owns Escape-to-close and post-close focus for both placements, and declares `sessionTabs.overlay` on its `main` registration so it can render the window occupant in either column; `SessionPaneContent` reads the placement and overlay renderer from `TabOverlayHostContext` for the in-pane fallback.

Tests: [tests/](tests/) (store, view, panel, windows, hydration, styles).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- [`@lukstei/dsh-client-kanban`](../dsh-client-kanban/README.md): the session list, the status dot or close button, and the choice of what follows a closed session.
- [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md): opens a review window from a commit card in chat.
- [`@lukstei/dsh-sidecar`](../dsh-sidecar/README.md): renders its **Timeline** card in `sessionTabs.panel.section` and uses `sessionTabs.panel.section.actions` for its options menu.
- [`@lukstei/dsh-session-handoff`](../dsh-session-handoff/README.md): adds the session handoff ring button and opens the new session in place via `sessionTabs.replace`.

<a id="model-experience"></a>
## Model Experience

No tools. One static system prompt section, `lukstei-dsh-plugins:session-links` (order `10500`, no interpolation):

> When you refer to a DSH session, write it as a Markdown link, `[title](dsh://sessions/<session-id>)`, so the user can open it.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The package and its `sessionTabs` service still carry the old "tabs" name.
- Selected-session state is per browser (`localStorage`), not per user or host.
- No Review or Kanban dependency exists in this package; those plugins plug in through the service and slots.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, build, typecheck and tests.

</details>
