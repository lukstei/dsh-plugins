# @lukstei/dsh-client-kanban

## Summary

A Kanban sidebar and board for DSH sessions. The sidebar replaces the workspace list with only the sessions that are running or waiting for you (Active and Review lanes), which is the main value; the board with four lanes (To Do, Active, Review, Done) is an optional main panel. Lane state is derived from session events, so it survives reloads without browser storage. It also gives the agent a tool to attach links to a session.

## Table of Contents

- [End user guide](#end-user-guide)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="end-user-guide"></a>
## End user guide

A Kanban sidebar and board for DSH sessions. The sidebar lists only running sessions and those waiting for you instead of every session; the optional board shows To Do, Active, Review and Done lanes. The agent can attach links to a session. Full guide with demo and controls: <https://lukstei.github.io/dsh-plugins/guide/dsh-client-kanban>

Install: `dsh plugin --profile <web|desktop> add @lukstei/dsh-client-kanban`

1. Click the Kanban icon in the sidebar panel list.
2. Click **+ Start task**, or **Prepare task** to write a prompt and start it later by dragging the card to Active.
3. Run `/kanban` in an existing session to add it to the board.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-client-kanban`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts `id: kanban` with defaults; to customize `linkTool`, override `kanban` in your profile `cordis.patch.yml`:

```yaml
- id: kanban
  config:
    linkTool:
      enabled: true
      instructions: 'Collect task tickets and pull requests. Use concise labels.'
```

Host entry (`inject`: `commands`, `sessionProjections`, `tools`, `agents`) registers the `kanban` session projection, the `/kanban` command, the optional `kanban_add_link` tool and scoped search. The client entry (`platform: web`, `immediately: true`) needs `slots`, `uiWorkspace`, `sessions`, `workspaces`, `uiSession`, `uiSession.sessionStatus`, `layout`; `remote` / `remote.kanban` is optional (required for search and status filling).

| Field | Default | Meaning |
|---|---|---|
| `linkTool.enabled` | `true` | Register `kanban_add_link`. `false` stops advertising it; existing links stay visible |
| `linkTool.instructions` | See [Model Experience](#model-experience) | Guidance appended to the tool description |

### Plugin dependencies

Server-side and client-side entries.

**Server-side** (`inject`: `commands`, `sessionProjections`, `tools`, `agents`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `commands` | Required | @deepseek-ai/dsh-commands | Plugin stays pending; never applies. No `/kanban` command. |
| `sessionProjections` | Required | @deepseek-ai/dsh-session-projection | Plugin stays pending; never applies. No board state. |
| `tools` | Required | @deepseek-ai/dsh-tools | Plugin stays pending; never applies. No `kanban_add_link` tool. |
| `agents` | Required | @deepseek-ai/dsh-agent | Plugin stays pending; never applies. No board, command or tool. |
| `sessionSearch`, `sessionQuery`, `sessionPersistence`, `sessionProjectionCache`, `sessions`, `remoteAccess`, `typert` (child plugin `KanbanSearch`) | Required for search and status filling | @deepseek-ai/dsh-session-search (+ a backend such as `session-search-sqlite`), @deepseek-ai/dsh-session-query (for `fillStatus` only), @deepseek-ai/dsh-session-persistence, @deepseek-ai/dsh-session-projection-cache, @deepseek-ai/dsh-session-store, @deepseek-ai/dsh-api-remote-access, @deepseek-ai/dsh-typert-registry | `KanbanSearch` is mounted with `ctx.plugin(KanbanSearch)` and not awaited: it stays pending, board search is unavailable and closed sessions without a saved status get no card. Board, command and tool still work. |

**Client-side** (`inject`: `slots`, `uiWorkspace`, `sessions`, `workspaces`, `uiSession`, `uiSession.sessionStatus`, `layout`, plus optional `remote` / `remote.kanban` for search and status filling and `remote` + `remote.workspaceFiles` for the scratch menu):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `slots`, `uiWorkspace`, `sessions`, `workspaces`, `uiSession`, `uiSession.sessionStatus`, `layout` | Required | @deepseek-ai/dsh-client-ui-slots, @deepseek-ai/dsh-client-ui-workspace, @deepseek-ai/dsh-api-session-controller, @deepseek-ai/dsh-api-workspace-controller, @deepseek-ai/dsh-client-ui-session, @deepseek-ai/dsh-client-ui-session-status, @deepseek-ai/dsh-client-ui-layout (also `dsh-api-remotes`, `dsh-client-ui-sidebar`, `-chat`, `-conversation` in `dsh.client.inject`) | Plugin stays pending; never applies. No board. |
| `remote`, `remote.kanban` | Required for message search and status filling | @deepseek-ai/dsh-api-gateway and this package's host `KanbanSearch` | Nested plugin stays pending, the search box only filters titles and missing statuses are not filled; board and sidebar still work. |
| `sessionTabs` | Optional | [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md) | Nested `ctx.plugin({inject: ['sessionTabs']})` stays pending. Sessions open through `uiWorkspace.openSession`; no opened-session rows, next-view choice, or status dot slot. |
| `remote`, `remote.workspaceFiles` | Optional | @deepseek-ai/dsh-api-gateway and @deepseek-ai/dsh-api-workspace-files | Nested plugin stays pending and the session toolbar has no **Scratch files** button; board, sidebar and status dots still work. The nested plugin declares `remote` as well: Cordis admits the `remote` property access by that name, not by `remote.workspaceFiles`. |
| `faviconBadge` | Optional | [`@lukstei/dsh-client-favicon`](../dsh-client-favicon/README.md) | Nested plugin stays pending. Review count is not shown in the favicon. |

Code import (no mount): [`@lukstei/dsh-util`](../dsh-util/README.md) (`session-link`, `client-sessions`, `conversation-draft`, `acp-permission`, `subagent-hierarchy`, `chat-dom`), inlined into the host and client builds.

Type-only imports of the sibling client contracts (`session-tabs`, `favicon`, `notify`) exist for typing; they do not mount anything.

Used by: nothing.

### Board

Only sessions started from Kanban (`/kanban` init) appear. Unmanaged sessions are not shown.

| Lane | Derivation |
|---|---|
| Review | Pending interaction, or stopped without `doneAt` and (`reviewAt` set, or neither blank nor held) |
| Active | The session runs, or one of its subagents runs (and no interaction is pending) |
| Done | Stopped with `doneAt` set |
| To Do | Stopped, no `doneAt`/`reviewAt`, and blank or held |

Order of checks: pending interaction (Review), running or active subagent (Active), `doneAt` (Done), `reviewAt` (Review), blank or held (To Do), else Review. Sending a user message clears `doneAt`, `heldAt` and `reviewAt`.

A subagent's approval, question or error also counts as the pending interaction of every session above it in its delegation chain: the top session's card and sidebar row turn red and move to Review, and the status dot of each subagent in between turns red. Open the subagent to answer it.

The status dot itself is the shared `SessionActivityDot` from [`@lukstei/dsh-util`](../dsh-util/README.md), painted by `SESSION_ACTIVITY_CSS`. The board's `kanban` projection record is exported to other plugins as types only through `./client-contract`.

- Done cards expire seven days after `doneAt` and are hidden from the board unless pinned. The session itself is not deleted.
- The Done lane groups handoff chains (`groupHandoffChains`, linked by the `handoffParent` projection of [`@lukstei/dsh-session-handoff`](../dsh-session-handoff/README.md)). A chain with at least one Done card shows every relative (subagents, side conversations and rewinds excepted): parents, children and branches, including expired ones, those in other lanes (they also stay in their lane) and those not on the board. The member with the newest turn is on top; the others are folded behind an `N older` toggle (open state is not persisted) and indented below it when open. A title filter opens every chain. The chain sits where its first Done card would. A member from another lane is labelled with that lane, and one without a board record is labelled `Not on board`: it opens on click but cannot be moved. Without the handoff plugin every card stands alone.
- The Done lane mounts only its 30 topmost chains (pinned first, then newest turn) and never cuts one, so it can show more than 30 cards. The header count and the `Showing N of M` note count Done sessions only; search and every other lane stay unlimited. A title match on any member shows the whole chain.
- A blank session with no prompt, hold, review or done marker is hidden.
- Moves: drag cards between lane drop zones, or use the card buttons and the prompt-bar transition dropdown (`conversation.input.left`). Allowed between distinct stopped lanes, plus To Do → Active (starts the prepared prompt). Active cards cannot be moved; Review and Done cannot go straight to Active. The dropdown lists only lane transitions; it has no minimize entry.
- Quick actions: Done, Reopen (back to Review), Hold, Unhold, Pin (Done only), Delete. Moves do not send a prompt.
- The board search Remote marks automatic indexing retries with `continuation: true`, so the provider can skip re-listing the store for the same query. The board and per-session result codecs enforce empty hits when coverage is incomplete. Incomplete board responses may report progress, and only complete per-session responses may carry a pagination cursor.
- Lanes fold individually. The search box filters cards by their displayed title (case-insensitive substring, in the browser, before the Done limit). Picking **Messages**, **User** or **Assistant** instead of the default **Title** runs a scoped content search via `ctx.sessionSearch` over all of the board's sessions, whatever their title (50 sessions max, ordered newest-first). Only typed prompts (`fields: ["prompt"]`, `source.kind` `user`) and assistant text blocks (`fields: ["response"]`) count. Queries match whitespace-separated AND terms and quoted phrases (`"..."`) using NFKC and case-folded substring matching; accents stay significant. The **Title / Messages / User / Assistant** control appears once the query is not empty; **User** and **Assistant** pass `role` to both remotes, which maps to `["prompt"]` or `["response"]` in `ctx.sessionSearch`. Result and match snippets highlight the provider's UTF-16 `highlights` spans directly. Focusing a result loads matching message excerpts beneath it (fetches up to `capabilities().maxLimit`, sorts newest-first, and paginates 5 at a time with a `seq` cursor and **Show more matches**). Clicking one jumps the preview to it: `loadThrough(seq)` loads history, collapsed rows are opened by dispatching `beforematch` (an internal DSH Chat behavior, through the shared `revealHiddenAncestors`/`scrollIntoTranscript` helpers in [`@lukstei/dsh-util`](../dsh-util/README.md)), and the matching query terms are marked with the CSS Custom Highlight API. Kanban publishes hits only from a complete index. When a search stream ends with incomplete coverage and `progress.state: "indexing"`, the client keeps loading and retries with backoff. Other incomplete responses show a coverage notice. A per-session search with incomplete coverage also withholds its matching messages. The query, the selected mode and the focused result live in a page-lifetime store that the client plugin creates (`KanbanSearchViewStore` in `src/client/search-state.ts`), not in the pane: opening a result unmounts the board's main panel, and returning restores the same results with the same session focused, while a reload starts empty. Clearing (Escape, **Clear search**, or the input's own clear button) also clears that store and returns to **Title**. The results list keeps its scroll offset for the same query, mode and workspace and starts at the top for a new query, mode or workspace; it restores the previous position, not specific rows. Limits: Chat stores one scroll position per session, so a jump also moves where **Open session** lands.
- The in-flight sidebar lists sessions in the Active and Review lanes plus the ones you opened. A listed session that is neither Active nor Review shows a close button instead of its status dot (sidebar and workspace toolbar). Only what you did is stored: when you opened each session (`localStorage` key `dsh-client-kanban:opened:v2`, shared between windows). A row stays across reloads until you close it, you delete it with the board's delete action in this window, the session is archived, or it is marked Done or put on Hold after you opened it, from anywhere (button, `/kanban` command, handoff, another window). Marking an already Done session Done again keeps its first time, so a Done row you reopened stays. Only the shown row is tinted. Gestures are in the [end user guide](#end-user-guide).
- Ordering: workspaces keep the registry order of the native sidebar (drag them there to change it), with sessions outside any workspace last. Inside a workspace: alerts first, then running, then the start of the session's newest turn. Because the time is a turn boundary and not streamed activity, a session keeps its row for the whole turn however many steps it produces; only a new turn reorders it. Equal times fall back to the session id, so list order never depends on the order the Host sent. The relative time label shows that turn start.
- A session is live while the board lists it in Active or Review; sessions without a Kanban record and subagents never are. When the shown session is Done or On Hold and you have not opened it since, Kanban closes it, but only while the workspace is on screen: from the board, settings or the native view it does so when you return. A missing status (for example during a reconnect) closes nothing. Every close shows the listed row that followed it in the sidebar, and the board when none is left.
- ⌘ (macOS) or Ctrl + ↑/↓ shows the next/previous sidebar row while the workspace is on screen, as a window keydown listener because the Web shortcut registry rejects these chords.
- Sidebar mode (workspaces or kanban) is kept in `localStorage` (`dsh-sidebar-view-mode`). The sidebar icon (`sidebar.panellist`) shows only while the mode is not kanban.
- Long breaks: the client keeps its last active time in `localStorage` (`dsh-client-kanban:last-active:v1`), refreshed when the page is hidden, shown or unloaded. While the sidebar mode is `kanban`, opening or resuming the client at least 12 hours after that time shows the Kanban board instead of restoring the last session.
- While the sidebar mode is `kanban`, `uiWorkspace.startSession()` (the native **New Session** button and `Cmd/Ctrl+N`) wraps to run `startTask` for the current session's workspace (or stored board workspace when the board is open, else the first workspace), skipping creation when already viewing an unstarted blank Kanban session. Calls passing `workspaceId` or `options` pass through to the original `startSession`.
- Prepared task prompts are seeded as the session draft (`dsh.conversation.<id>` in `localStorage`) until the task starts.

### `/kanban` command

`/kanban` with no argument enables the session. `/kanban <json>` takes an action payload: `init` (`createdAt`, optional `prompt`), `done`, `reopen`, `delete`, `hold`, `unhold`, `pin`, `unpin`, `add-link` (see [`src/types.ts`](src/types.ts)). Invalid JSON or schema returns an error result. The client sends these through the session; the command card is suppressed in the chat.

### Session links

The agent saves links with `kanban_add_link`:

```json
{"label":"Task Ticket: EXAMPLE-1232","url":"https://jira.example/browse/EXAMPLE-1232","priority":-10}
```

- Only absolute `http(s)` URLs, `dsh://sessions/{id}` URLs (opened in the app instead of a browser tab) and non-empty labels are accepted. One call saves one link to the caller's session. The same URL again updates its label and priority.
- Lower `priority` sorts first (default `0`). Ties keep collection order.
- The link icon on a board card, or in the session workspace before the session title, right after the handoff ↑ parent button (`sessionTabs.title.prefix`, id `kanban.session-links`, order `10`; the parent button is order `0`), opens the list; a web link opens in a new tab. A session link opens the session; with the session workspace it opens the linked one as a window over the pane (from a title: the slot's `openSession`), from a card after opening the owning session like a card click. Sessions without links show no icon, and sidebar rows have none.
- Links are stored in `/kanban` command events, so they reload with the session. Adding a link does not change the lane or enroll an unmanaged session. Deleted tasks reject links.

### Optional integrations

All are optional and activation does not wait for them.

- [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md): the one-session main view, the status dot in its toolbar and the pane windows (gestures in the [end user guide](#end-user-guide)). Kanban is the list side: it selects a session with `select`, ends one with `close`, supplies the status dot slot, and answers `setNextView` with the next sidebar row or the board. Without it, sessions open through `uiWorkspace.openSession`.
- The **Scratch files** button in that toolbar (`sessionTabs.toolbar.actions`, id `kanban.scratch-files`, order 11) lists the scratch directory (`.agents/scratch/<session id>`) of the shown session and of each handoff parent, grouped per session with the shown session first. Picking a row opens the file as a window over the session, addressed by the owning session. A group ends with **More files not shown** when the walk depth (4), the file cap (100 per session) or the host listing limit leaves entries out. It appears only while `sessionTabs` and `remote.workspaceFiles` are both present.
- [`@lukstei/dsh-client-favicon`](../dsh-client-favicon/README.md): receives the review lane count (`faviconBadge`), reset to 0 on unload.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Architecture: functional core, imperative shell.

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Host: projection, `/kanban`, `kanban_add_link`, mounts `KanbanSearch` |
| [src/fold.ts](src/fold.ts) | Pure fold of `command/run` (`kanban`) and turn-boundary events into `KanbanState`; `toKanbanRecord` sorts links by priority |
| [src/types.ts](src/types.ts) | Link and payload schemas, `KanbanRecord`, `ONE_WEEK_MS` |
| [src/search.ts](src/search.ts), [src/search-host.ts](src/search-host.ts) | Strict `kanban/search` (`SEARCH_RESULT_LIMIT` 50) and `kanban/searchEvents` (`PER_SESSION_EVENT_LIMIT` 5) and `kanban/fillStatus` remotes and their host service, filtered by `remoteAccess` |
| [src/client/index.tsx](src/client/index.tsx) | Client entry: slots, status filling, commands, badges |
| [src/client/store.ts](src/client/store.ts) | Pure classification, filtering, sorting, transitions |
| [src/client/opened-sessions.ts](src/client/opened-sessions.ts) | Persisted open times, closing a finished shown session and the next-view answer |
| [src/client/long-break.ts](src/client/long-break.ts) | Persisted last-active time and the long-break board reset decision |
| [src/client/navigation.ts](src/client/navigation.ts) | Navigation shim: select/close/status against the session workspace when present, plain `openSession` otherwise |
| `src/client/Kanban*.tsx`, `InFlightSidebar.tsx`, `SessionLinks.tsx`, `ScratchFilesMenu.tsx`, `styles.ts`, `sidebar-mode.ts`, `search-state.ts` | UI |
| [src/client/scratch-files.ts](src/client/scratch-files.ts) | Handoff chain, scratch path and the bounded scratch-file walk |

Persisted state is the `kanban` session projection (`stateVersion` 13), folded from session events, with no host KV domain or other storage. `initialized`/`deleted` flags are internal; `toKanbanRecord` returns `null` for uninitialized or deleted sessions. Fold rules: `done` and `hold` clear `reviewAt`; `reopen` clears `doneAt` and sets `reviewAt`; `unhold` is ignored if `doneAt` or `reviewAt` is set; `pin` needs `doneAt`; `turn/start` stamps `lastTurnStartedAt` and `turn/end` stamps `lastTurnEndedAt`, and messages never do.

The session list carries only statuses the host has already saved, so a closed session loses its status after a `stateVersion` bump. The client sends such sessions to `kanban/fillStatus` in one request (all non-subagent sessions of the selected board workspace, plus those relevant to the sidebar, see `isSessionRelevantToSidebar` in [src/client/store.ts](src/client/store.ts)) and then reloads the list once. The host reads each log, saves the checkpoint through `sessionProjectionCache.coldSnapshot`, and answers after the write is readable. Sessions that are live, already saved or awaiting a format migration are skipped. A session the host reports as failed is requested again on later list or status changes, up to 3 times; the count starts over when the remote reconnects or the page reloads.

UI registrations: `main` key `kanban`, `sidebar.workspaces` (priority -10, kanban mode only), `sidebar.panellist`, `conversation.input.left`, `conversation.chat.commandview`, and the `sessionTabs.title.status` (dot) / `sessionTabs.tab.status` (dot, or close when not live) / `sessionTabs.title.prefix` (links) / `sessionTabs.subagent.status` / `sessionTabs.toolbar.actions` (scratch menu) slots when `sessionTabs` is present.

Tests: [tests/](tests/).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- Sibling packages linked under Optional integrations.

<a id="model-experience"></a>
## Model Experience

### kanban_add_link

#### What the model sees

Tool description: "Collect a confirmed HTTP(S) URL or DSH session link (dsh://sessions/{session-id}) for the current session. Reusing a URL updates its label and priority without duplicating it. Does not change Kanban status." followed by `linkTool.instructions`. The default instructions ask for important task-related links, concise unambiguous labels, negative priority for task links, zero or positive for context links, with examples. Parameters: `label` (required), `url` (required), `priority` (number, default 0). Result text: `Saved session link: <label> (<url>)`.

The tool is offered only in sessions that are initialized in Kanban and not deleted.

#### Token effect

One tool schema plus the instruction text (a few hundred characters by default) for Kanban sessions, and one short result line per saved link. Sessions outside Kanban pay nothing.

#### KV Cache effect

The schema is static for the mount lifetime; changing the instructions config changes the tool description and invalidates cached prefixes. Because availability depends on session state, the tool list differs between a session before and after `/kanban` init.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Expired Done cards are hidden, not deleted.
- Links saved before priority support read as priority `0`.
- The old `workspaceLinks` config and first-message link extraction are gone. Projection consumers use the `links` array, not a singular `link`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Bumping the projection shape requires a `stateVersion` change in [src/index.ts](src/index.ts). `pnpm run verify` runs Biome, build, typecheck and tests.

</details>
