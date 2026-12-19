# @lukstei/dsh-session-handoff

## Summary

Adds a `/handoff` command that turns a session log into a short resume brief. `/handoff` starts a new session beside the current one with the brief loaded, on the same model or on a model picked from a list, and records the source session's approved tools for a gate plugin to read.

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

Adds `/handoff`, which starts a new session beside the current one with a resume brief loaded. A gauge by the send button tells you when the context is big enough to be worth it. Full guide with demo and controls: [lukstei.github.io/dsh-plugins/guide/dsh-session-handoff](https://lukstei.github.io/dsh-plugins/guide/dsh-session-handoff).

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-session-handoff
```

1. Install and restart the harness.
2. Work until the gauge appears beside the send button.
3. Click it, or type `/handoff` to pick a model.

-----

<a id="use-this-package"></a>
## Use this package

Install into a profile and restart the harness:

```sh
dsh plugin --profile <profile> add @lukstei/dsh-session-handoff
```

The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts `id: session-handoff` with default thresholds (see [Configuration](#configuration) to override them in your profile `cordis.patch.yml`).

Required Host services (`inject`): `commands`, `llm`, `sessionQuery`, `workingDirectory`, `sessionController`, `sessionTitle`, `workspaceRegistry`, `sessionProjections`. Workspace dependencies: [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) (`scratchDirectory()`), [`@lukstei/dsh-util`](../dsh-util/README.md) (`buildHandoffArgs` for the carried Sidecar card, `carriedApprovalsArgs` and `TOOL_APPROVALS_RECORD` for the carried approvals, review scope parsing for the Git cards).

The client half needs `@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-client-ui-chat` and [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md). Build it with `pnpm build` (emits `dist/client.js`); rebuild and restart after changing `src/client/`. The client bundle is marked `immediately` because no route lazily pulls it in; without stage-one prefetch its watcher would never register.

```text
/handoff
/handoff google/gemini-4
```

Typed in the composer, a bare `/handoff` opens the same provider-grouped model list as `/model`, with the current model highlighted; picking a row starts the new session on that model with the brief loaded. The argued form (`<provider>/<model>`, split at the first slash) skips the list. The Host checks the route against the registered LLM providers and the provider's own model resolution, so a typo returns an error before any session is created. Because it creates a new session, it also works across native and ACP models, where an in-place model switch is blocked. Reasoning effort is the model's default. The handoff ring sends the bare line straight to the Host, which keeps the source's model and skips the list. The client half also needs `@deepseek-ai/dsh-client-ui-commands`, `@deepseek-ai/dsh-client-ui-model-selection` and `@deepseek-ai/dsh-client-ui-conversation`.

### Plugin dependencies

Server-side and client-side entries.

**Server-side** (`inject`: `commands`, `llm`, `sessionQuery`, `workingDirectory`, `sessionController`, `sessionTitle`, `workspaceRegistry`, `sessionProjections`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `commands` | Required | @deepseek-ai/dsh-commands | Plugin stays pending; never applies. No `/handoff`. |
| `llm` | Required | @deepseek-ai/dsh-llm | Plugin stays pending; never applies. |
| `sessionQuery` | Required | @deepseek-ai/dsh-session-query | Plugin stays pending; never applies. |
| `workingDirectory` | Required | @deepseek-ai/dsh-working-directory | Plugin stays pending; never applies. |
| `sessionController` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |
| `sessionTitle` | Required | @deepseek-ai/dsh-session-title | Plugin stays pending; never applies. |
| `workspaceRegistry` | Required | @deepseek-ai/dsh-workspace | Plugin stays pending; never applies. |
| `sessionProjections` | Required | @deepseek-ai/dsh-session-projection | Plugin stays pending; never applies. |

**Client-side** (`inject`: `sessions`, `sessionTabs`, `slots`, `commandUi`, `modelDirectories`, `conversation`, `uiConversation`; all required):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `sessions` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |
| `sessionTabs` | Required | [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md) (also in `dsh.client.inject`) | Plugin stays pending; never applies. The client entry (launch into a tab) does not activate; the host `/handoff` command still works. |
| `slots` | Required | @deepseek-ai/dsh-client-ui-renderer | Plugin stays pending; never applies. |
| `commandUi` | Required | @deepseek-ai/dsh-client-ui-commands | Plugin stays pending; never applies. |
| `modelDirectories` | Required | @deepseek-ai/dsh-client-ui-model-selection | Plugin stays pending; never applies. |
| `conversation` | Required | @deepseek-ai/dsh-client-ui-conversation | Plugin stays pending; never applies. |
| `uiConversation` | Required | @deepseek-ai/dsh-client-ui-conversation | Plugin stays pending; never applies. The parent message card's Conversation node is not registered. |

### Handoff ring

A small gauge button beside the send button marks a session worth handing off: yellow at 100k prompt tokens, red at 150k. After 5 idle minutes the prompt cache is cold and the bars drop to 70k and 100k. Both bars are also capped at 60% and 80% of the model's context window. For ACP agent sessions, which never report usage to DSH, it reads the agent's context usage from `@zaimokuza/dsh-acp-adapter` once per finished turn. The adapter is an optional peer dependency: without it the ring only covers regular DSH sessions. Clicking the button runs `/handoff` directly; it is disabled while a turn is running or a handoff is in flight. Thresholds live in `src/client/level.ts`.

Code imports (no mount): [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) (`scratchDirectory`), [`@lukstei/dsh-util`](../dsh-util/README.md) (`buildHandoffArgs`; `carriedApprovalsArgs`, `TOOL_APPROVALS_RECORD` from `approvals`; `TOOL_APPROVALS_RECORD` from `approval-record`; `presentedReviewScopeSchema`, `reviewCommit` from `review`; `installStyles` from `client/styles.ts`).

Used by: nothing.

### Modes

| Input | Model of the new session |
|---|---|
| `/handoff` (Host, e.g. from the ring) | the source's own |
| `/handoff <provider>/<model>` | that model, validated first |

Any other argument is an error naming the expected form. A session chain with no work turns (the brief-reading handoff turn does not count) returns an error. All I/O failures return `{ kind: "error" }`. A handoff cancelled before the new session is created creates none; if a step after creation fails, the new session is archived.

### Launch

1. Renders this session's brief.
2. Creates a session via `sessionController.create()` in the current workspace (falls back to `cwd` when the session has no workspace), same `agentPreset`.
3. Selects the requested model on the new agent, or replays the source's own selection.
4. Titles it the way a fork numbers its child: the source title, or the next number when it already ends in one (`Fix search` → `Fix search (1)`, `Fix search (1)` → `Fix search (2)`; full-width `（2）` increments in full-width). At the byte cap the title text gives up the number's bytes, so the number survives the title service's end truncation. An untitled source yields `Handoff <source id>`. The source keeps its title, and a user title pins the new session against auto-generated titles.
5. Runs `/kanban {"action":"init","createdAt":…}` against the new agent so it appears on the Kanban board. No `prompt` is sent, since that would seed the composer draft with the follow-up text.
6. Copies the source session's kanban links by replaying its `add-link` commands against the new agent, except `Resumed from session` links that earlier versions added.
7. Copies the source session's Git review cards: its successful `git-review` command runs are appended to the new session (`command/run` + `command/done`, original `callId`, `scope` and origin) at the first `agent/pre-step`, after `turn/start`, with that turn's number. A run that has no origin yet records the source session and its own turn, so a chained handoff still names the session the commit was presented in. The conversation node of the review plugin rejects a card whose turn has not started, hence the hook. Without the review plugin the events are inert.
8. Carries the source session's approved tools: one `session-tool-approvals` command run and done pair, written before the first turn, holds the source session id and every tool name the source had granted an `allowed-once` approval to, including per-call `ask`/unlisted grants, not only `ask-once` ones (the gate reads the set only for `ask-once`). A reader folds it as approved tools for the new session; the client hides its transcript row, and without that reader the events are inert. Approvals the source inherited from its own fork prefix are not carried, while a previous handoff's carried approvals are.
9. Seeds the new session's Sidecar card: one `sidecar-handoff` command run carrying the source session's timeline, problems and language, written before the first turn. The live request/outcome block and the source card's failure notice are not carried. The record also tells the Sidecar plugin that this first turn only reads the brief, so it never summarizes it. Without the Sidecar plugin the events are inert.
10. Writes `HANDOFF.md` into the new session's scratch directory and queues the read-the-brief follow-up.
11. Returns `Handoff launched: <id>`.

When the source session is the shown one, the client puts the new session in its place, moves any unsent composer text (including `@` mentions and quotes) into the new composer, and shows an info notice when the source draft held file or image attachments (which stay behind). A source that is not shown keeps its draft. Without the client bundle the session is created but not opened.

### Source composer lock

The client raises a composer block (`conversation.blocks`) on every session that a listed session names as its `handoffParent`. It is a UI affordance only: the Host still accepts prompts and runs them. A fork of the source has its own id, so it stays writable, and the block lifts once no listed session names the source.

Before the follow-up, the Host also records the parent session's last text-bearing assistant message as one `handoff-parent-message` command run and done pair carrying the exact message text; the client renders it as the card described under [Parent message card](#parent-message-card), and without the client half the events are inert.

### Brief layout

| Section | Contents |
| --- | --- |
| Header | session id, number of sessions in the chain, cwd, creation time, commit count, then one line telling the agent to recover cut or omitted context with `session_event_read` / `session_event_search` when those tools are available, always passing the `session_id` of the `### Session` heading above a seq |
| `## Original goal` | first real user prompt of the oldest session, head 500 + tail 300 chars; copied from the handed-off session's previous brief |
| `## Earlier sessions` | one frozen compact block per ancestor, oldest first, each `` ### Session `<id>` `` with its scratch `Directory:` and `#### T<n> [end reason] (seq <first>–<last>)` blocks numbered per session, handoff turns skipped. Every user message is flattened (600/200); the session's last 5 work turns also keep the clipped assistant reply (240 chars). `none` when there are no ancestors |
| `## Handed-off session` | the handed-off session's own block with its scratch `Directory:` and today's detail tiers, numbered per session: the last turn quotes every user message and the reply in full (capped at 20,000 chars); the 4 before it quote every user message and the reply at 1200 head + 400 tail chars; the 30 before them flatten every user message (600/200) and the reply (240 chars); all older turns keep every user message (600/200) without the reply, and those with no user message collapse to `… N earlier turns omitted (seq <first>–<last>)`; every cut is marked `[N chars omitted]` |
| `## Commits` | one line per Git review card the handed-off session's log carries (replayed cards are transitive), from its `git-review` command runs, deduped by repository and SHA: short SHA, subject, seq, repository, under its `### Session` heading; newest 50 plus `… N older commits omitted`; the header carries `commits: N` |

Quoted text is bounded by length, and replies and commits by entry count; ids and paths are never cut. User messages are never dropped, so the brief grows with their number and with one compact ancestor block per handoff.

Empty sections render `none`. Output is deterministic for a given log. `request/header`, `agent/inbox/spliced` and reasoning blocks are excluded.

### Parent button

An up-arrow button before the session title (`sessionTabs.title.prefix`, id `session-handoff.parent`, order `0`, so it sorts ahead of the kanban session links at order `10`) opens that session's handoff parent in a window. Every session title has it, in the toolbar and in each window header: clicking in the top window walks up the chain and closing a window walks back, while clicking higher up first closes the windows above that title. It is hidden when that session has no parent (subagent windows included) or the parent is deleted. The parent id is the `handoffParent` session projection, folded from the handoff source's `parentSessionId` in the session's first message; older logs are still read from the first line of their first user message, so sessions handed off before the button existed have it too. The native view has no session toolbar and so no button.

### Parent message card

At the top of a handed-off session's transcript, before the collapsed handoff notice, a labeled card (`parent-message`) renders the parent session's last text-bearing assistant message as Markdown. The Host writes the exact message text at handoff time into a `handoff-parent-message` command run and done pair; a parent with no text-bearing assistant message writes no record and shows no card. The card is display-only: the message is not added to `HANDOFF.md`, the follow-up instruction, the system prompt or the model request. Because the record lives in the new session's log, the card survives reloads, history paging and deletion of the parent session. The client Definition claims both the record's `command/run` and `command/done` exclusively, so the built-in command renderer draws no generic row beside it.

### Handoff command card

In a source session's transcript, a successful `/handoff` command row renders as a session card in the Git review card's style: an icon tile, the launched session's current title, and a secondary line with the short id and handoff label. Clicking the card (or pressing Enter/Space on it) opens the launched session as a subwindow over the pane holding the source session; a source that is itself a window stacks the launched session on the same pane. A running or failed handoff keeps the plain command row, and a launched session that was deleted degrades to a non-clickable card. The automatic in-place switch to the launched session when the source was shown is unchanged.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Files:

- [`src/index.ts`](src/index.ts): command registration, model validation, previous-brief read and fast/fallback chain assembly (`readChain`), `deliver` (write brief + queue follow-up), `createBeside` (launch).
- [`src/handoff.ts`](src/handoff.ts): `renderHandoff`, `handoffInstruction`, `handoffSource` and `lastAssistantMessageText`, pure.
- [`src/launch.ts`](src/launch.ts): `LAUNCH_PREFIX`, `formatLaunchResult`, `launchedSessionId`, `launchedSessionIdFromText`.
- [`src/parent-message.ts`](src/parent-message.ts): the parent message record name, fixed command id, args schema and args writer, shared by Host and client.
- [`src/client/handoff-command.ts`](src/client/handoff-command.ts): `/handoff` command-view card.
- [`src/client/parent-message.ts`](src/client/parent-message.ts): `parent-message` Conversation node Definition and card renderer.
- [`src/client/index.ts`](src/client/index.ts): client watcher and slot registrations.
- [`src/client/parent-button.ts`](src/client/parent-button.ts): title button. Tests sit beside each file.

Details:

- The command declares `input: { hint: "[provider/model]" }`. Without a declared input the client sends the raw line to the model as a prompt and the handler never runs.
- A slash command has no structured return channel to the client, so the Host encodes the new id in the command result text, which is persisted in the `command/done` event. The client subscribes to every open session's event source and calls `ctx.sessionTabs.replace()` when it sees a successful `command/done` starting with `Handoff launched: `, replacing the tab in place. It then sends `/kanban {"action":"done"}` to the source session, as the Kanban Done button does. A source never initialised in Kanban ignores the done action.
- The tabs store keeps the tab's position and state for the fresh session.
- From a handoff's `command/run` to its `command/done` the client retains the source session, so switching away does not lose the result.
- For a shown source, before calling `ctx.sessionTabs.replace()`, the client reads and clears any unsent (`plain` phase, or `claimed` for a draft starting with a command chip), non-`/handoff` draft via `ctx.conversation.input.for(sourceScope)`, then initializes the newly retained session via `ctx.conversation.input.requestDraftInitialization(targetBinding, { prompt, whenDraftExists: "keep" })`. Browser-owned file/image attachments are scoped to the source session and disposed when the tab swaps, so if `attachmentIds` was non-empty the client calls `notify("info", ...)` on the new session instead.
- The client reacts to `append` changes. A `replace` replays the whole window on first open and after reconnect gaps and would reopen tabs the user closed (the tabs plugin restores its tabs from local storage), so from it only the completion of a `/handoff` still running is handled.
- Kanban membership is a session-log fact: the board lists only sessions whose `kanban` projection is initialized, which happens when `/kanban` runs in that session. Hence the explicit `init`.
- A session created by `cwd` alone is attached to no workspace and stays out of the sidebar tree until the next Host start, so the workspace id is used when available.
- Turn attribution: `user/message` carries no turn number, so it is attributed to the most recently opened turn.
- Parent message card: the client assigns the record a fixed `(kind, id)` so its run and done pair forms one Context even though `command/done` carries no name. Malformed or whitespace-only payloads build no node, and a done-only history page stays pending until its run loads. The record is written after the Sidecar seed and before the follow-up, so its row sorts above the handoff notice.
- Handoff chain: a handed-off session starts with a `handoff`-sourced follow-up (`kind: "handoff"`, `form: "notice"`, `summary`, `parentSessionId`). `readChain` looks for the handed-off session's previous `HANDOFF.md` in its creation working directory (`session.cwd`) and then its current working directory. When the brief is readable and well-formed, it copies its `## Earlier sessions` and `## Original goal`, reads only the direct parent through `sessionQuery.readSession`, and appends the parent's compact block; a missing parent (`SESSION_QUERY_SESSION_NOT_FOUND`) is skipped. Without a usable previous brief (missing, unreadable or malformed) it falls back to walking ancestors with `readSession` (cycle-guarded, deleted parent ends the walk) and renders each compactly. Older logs whose first user message starts with `The handoff brief for session <id> is at <file>.` are still recognized. The follow-up turn and the read of its brief file add no goal or turn.
- The scratch path comes from `scratchDirectory()`; an unsafe id throws and the command returns an error.

Trust boundary: the session id argument, session log contents and previous brief text are untrusted text; output is markdown written under the scratch directory only.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) — scratch path convention.
- [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs) — tab host.
- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).

<a id="model-experience"></a>
## Model Experience

### /handoff

#### What the model sees

One queued follow-up user-role message in the receiving session (source `handoff`, form `notice`; shown as a separate collapsed instruction card):

```text
Read the [handoff brief](/path/HANDOFF.md).

This session continues the session chain listed in that brief. Treat that chain and this session as one whole session: earlier work in the chain belongs to this session, and "this session" includes the whole chain.

Read that file now, then reply with a short Markdown summary in this exact structure and stop:
- **Goal:** <1-2 sentences>
- **State:** <1-2 sentences>
- **Next:** <1-2 sentences; if multiple options exist, list them as indented sub-bullets>

Do not start the work until the user confirms the next action.
```

The model then reads `HANDOFF.md` with its own file tools. Paths with spaces or parentheses use an angle-bracketed Markdown destination; `#` and `?` are percent-encoded. No tool, system prompt section or additional model-facing context is added. A follow-up is used because the system prompt is fixed at the first request; `agent.followup()` writes a logged `user/message` with source kind `handoff`, so the instruction is replayable and shown as a separate context card in the transcript.

#### Token effect

About 110 tokens for the message, plus the brief when read. Brief size grows with the number of user messages (up to about 800 chars each before the last 5 turns, which are quoted longer).

#### KV Cache effect

Appended message only; the prompt prefix is untouched. In a launched session this is the first turn.

<a id="configuration"></a>
## Configuration

The gauge ring appears when the context reaches a size bar. Bars are in tokens and differ for a warm and a cold prompt cache. Set them for every model (`defaults`), per provider id (`providers`) or per `provider/model` (`models`); the most specific entry wins, field by field.

```yaml
- id: session-handoff
  config:
    defaults: { warmSoft: 100000, warmStrong: 150000, coldSoft: 70000, coldStrong: 100000, cacheTtlMs: 300000 }
    providers:
      anthropic: { cacheTtlMs: 300000 }
    models:
      deepseek/deepseek-chat: { warmSoft: 60000, warmStrong: 90000 }
```

Unset fields use the values above. A model's context window still caps the bars at 60% and 80%.

`titleMaxBytes` is the number of UTF-8 bytes the session-title service accepts. Keep it equal to that service's own `maxTitleBytes` (80 in the shipped composition), and never below 8: the cap has to hold the number marker, so the schema rejects smaller values, and a cap that cannot hold it leaves the title unnumbered. A larger value leaves the number more room than the service has, so the service cuts the number off again near the cap; a smaller value only shortens the title.

```yaml
- id: session-handoff
  config:
    titleMaxBytes: 80
```

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Replacing the session in the tab needs the client bundle and the session-tabs plugin.
- The brief is a heuristic summary of the log; tool outputs, reasoning and request headers are not included.
- `## Earlier sessions` and `## Handed-off session` sizes are unbounded in the number of user messages, and earlier history grows by one compact block per handoff.
- Earlier sessions keep replies only for their last 5 work turns (clipped to 240 chars); earlier replies remain in the session logs.
- Unsent composer text, `@` mentions, and quotes carry over on handoff, while browser-owned file/image attachments cannot cross sessions (the new session shows an info notice).
- Once-per-session tool approvals carry over to the handoff child only; forks and sub-agents ask again.
- The parent message card copies the exact last text-bearing assistant message with no length cap; a very long reply is stored in full in the new session log.
- The number comes from the source title alone, so handing off twice from the same session yields `<title> (1)` twice.
- Web Chat renders the follow-up as its generic `Execution requested` turn-trigger card and shows the body as plain text, so the Markdown link is not clickable there.
- If the first turn in the handoff session fails with a retryable error (rate limit, server, timeout, transport, empty response, closed stream or invalid tool arguments), the composer's Send button does not switch to Continue. DSH's continuation projection admits only `user` and `retry` sourced messages, not the `handoff` source. Send a message to retry the first turn.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
