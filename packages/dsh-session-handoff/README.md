# @lukstei/dsh-session-handoff

## Summary

Adds a `/handoff` command that turns a session log into a short resume brief. `/handoff` starts a new session beside the current one with the brief loaded, on the same model or on a model picked from a list.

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

Adds `/handoff`, which starts a new session beside the current one with a resume brief loaded. A gauge by the send button tells you when the context is big enough to be worth it. Full guide with demo and controls: [lukstei.github.io/dsh-plugins/#dsh-session-handoff](https://lukstei.github.io/dsh-plugins/guide/dsh-session-handoff).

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

Required Host services (`inject`): `commands`, `llm`, `sessionQuery`, `workingDirectory`, `sessionController`, `sessionTitle`, `workspaceRegistry`. Workspace dependency: [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) (`scratchDirectory()`).

The client half needs `@deepseek-ai/dsh-api-session-controller` and [`@lukstei/dsh-client-split-view`](../dsh-client-split-view/README.md). Build it with `pnpm build` (emits `dist/client.js`); rebuild and restart after changing `src/client/`. The client bundle is marked `immediately` because no route lazily pulls it in; without stage-one prefetch its watcher would never register.

```text
/handoff
/handoff google/gemini-4
```

Typed in the composer, a bare `/handoff` opens the same provider-grouped model list as `/model`, with the current model highlighted; picking a row starts the new session on that model with the brief loaded. The argued form (`<provider>/<model>`, split at the first slash) skips the list. The Host checks the route against the registered LLM providers and the provider's own model resolution, so a typo returns an error before any session is created. Because it creates a new session, it also works across native and ACP models, where an in-place model switch is blocked. Reasoning effort is the model's default. The handoff ring sends the bare line straight to the Host, which keeps the source's model and skips the list. The client half also needs `@deepseek-ai/dsh-client-ui-commands` and `@deepseek-ai/dsh-client-ui-model-selection`.

### Plugin dependencies

Server-side and client-side entries.

**Server-side** (`inject`: `commands`, `llm`, `sessionQuery`, `workingDirectory`, `sessionController`, `sessionTitle`, `workspaceRegistry`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `commands` | Required | @deepseek-ai/dsh-commands | Plugin stays pending; never applies. No `/handoff`. |
| `llm` | Required | @deepseek-ai/dsh-llm | Plugin stays pending; never applies. |
| `sessionQuery` | Required | @deepseek-ai/dsh-session-query | Plugin stays pending; never applies. |
| `workingDirectory` | Required | @deepseek-ai/dsh-working-directory | Plugin stays pending; never applies. |
| `sessionController` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |
| `sessionTitle` | Required | @deepseek-ai/dsh-session-title | Plugin stays pending; never applies. |
| `workspaceRegistry` | Required | @deepseek-ai/dsh-workspace | Plugin stays pending; never applies. |

**Client-side** (`inject`: `sessions`, `splitView`, `slots`, `commandUi`, `modelDirectories`, `conversation`; all required):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `sessions` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |
| `splitView` | Required | [`@lukstei/dsh-client-split-view`](../dsh-client-split-view/README.md) (also in `dsh.client.inject`) | Plugin stays pending; never applies. The client entry (launch into a pane) does not activate; the host `/handoff` command still works. |

| `slots` | Required | @deepseek-ai/dsh-client-ui-renderer | Plugin stays pending; never applies. |
| `commandUi` | Required | @deepseek-ai/dsh-client-ui-commands | Plugin stays pending; never applies. |
| `modelDirectories` | Required | @deepseek-ai/dsh-client-ui-model-selection | Plugin stays pending; never applies. |
| `conversation` | Required | @deepseek-ai/dsh-client-ui-conversation | Plugin stays pending; never applies. |

### Handoff ring

A small gauge button beside the send button marks a session worth handing off: yellow at 100k prompt tokens, red at 150k. After 5 idle minutes the prompt cache is cold and the bars drop to 70k and 100k. Both bars are also capped at 60% and 80% of the model's context window. For ACP agent sessions, which never report usage to DSH, it reads the agent's context usage from `@zaimokuza/dsh-acp-adapter` once per finished turn. The adapter is an optional peer dependency: without it the ring only covers regular DSH sessions. Clicking the button runs `/handoff` directly; it is disabled while a turn is running or a handoff is in flight. Thresholds live in `src/client/level.ts`.

Code import (no mount): [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) (`scratchDirectory`).

Used by: nothing.

### Modes

| Input | Model of the new session |
|---|---|
| `/handoff` (Host, e.g. from the ring) | the source's own |
| `/handoff <provider>/<model>` | that model, validated first |

Any other argument is an error naming the expected form. A session with no turns returns an error. All I/O failures return `{ kind: "error" }`.

### Launch

1. Renders this session's brief.
2. Creates a session via `sessionController.create()` in the current workspace (falls back to `cwd` when the session has no workspace), same `agentPreset`.
3. Selects the requested model on the new agent, or replays the source's own selection.
4. Titles it with the full source title (or `Handoff <source id>` when untitled) and renames the source to `<title> (Resumed)` unless it already ends with that. A user title pins it against auto-generated titles. Adds a Kanban link `Resumed from session <first 8 id chars after the `session-` prefix> (Handoff at <YYYY-MM-DD HH:mm>)` (`dsh://sessions/<id>`, opens the source session) to record the origin. Its priority is `-1000`, or one below the lowest inherited `Resumed from session` link, so over several handoffs the parent is listed first, then its parent, and so on.
5. Runs `/kanban {"action":"init","createdAt":…}` against the new agent so it appears on the Kanban board. No `prompt` is sent, since that would seed the composer draft with the follow-up text.
6. Copies the source session's kanban links by replaying its `add-link` commands against the new agent.
7. Writes `HANDOFF.md` into the new session's scratch directory and queues the read-the-brief follow-up.
8. Returns `Handoff launched: <id>`.

The client replaces the source session in its current pane, moves any unsent composer text (including `@` mentions and quotes) into the new session's composer, and shows an info notice when the source draft held file or image attachments (which stay behind). Without the client bundle the session is created but not opened.

### Brief layout

| Section | Contents |
| --- | --- |
| Header | session id, `chain` of ancestor ids (when handed off before), cwd, creation time, event and turn counts across the chain, then one line telling the agent to recover cut or omitted context with `session_event_read` / `session_event_search` when those tools are available, always passing the `session_id` of the `### Session` heading above a seq |
| `## Original goal` | first real user prompt of the oldest ancestor, head 500 + tail 300 chars |
| `## Turns` | one `` ### Session `<id>` `` heading per session in the chain (seqs count per session log), each holding `#### T<n> [end reason] (seq <first>–<last>)` blocks numbered across the chain, handoff turns skipped. Each turn labels `**User (seq <n>):**` and `**Assistant (seq <n>):**`; the last turn quotes every user message and the reply in full (capped at 20,000 chars); the 4 before it quote every user message and the reply at 1200 head + 400 tail chars; the 30 before them flatten every user message (600/200) and the reply (240 chars); all older turns keep every user message (600/200) without the reply, and those with no user message collapse per session to `… N earlier turns omitted (seq <first>–<last>)`; every cut is marked `[N chars omitted]` |
| `## Failures` | newest 20 `tool/result` errors under the same `### Session` headings: turn, event seq, tool name, reason (120 head + 80 tail chars), plus `… N older failures omitted` |
| `## Scratch files` | top-level regular files from each session's scratch directory (skipping hidden files and `HANDOFF.md`): one `` ### Session `<id>` `` group per session with files, its `Directory:` once, then a list of bare file names; newest 100 names plus `… N files omitted` |

Quoted text is bounded by length, and replies, failures and file names by entry count; ids, paths, file names and tool names are never cut. User messages are never dropped, so the brief grows with their number.

Empty sections render `none`. Output is deterministic for a given log. `request/header`, `agent/inbox/spliced` and reasoning blocks are excluded.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Files:

- [`src/index.ts`](src/index.ts): command registration, model validation, scratch-directory file listing (`readScratchFiles`), `deliver` (write brief + queue follow-up), `createBeside` (launch).
- [`src/handoff.ts`](src/handoff.ts): `renderHandoff` and `handoffInstruction`, pure.
- [`src/launch.ts`](src/launch.ts): `LAUNCH_PREFIX`, `formatLaunchResult`, `launchedSessionId`.
- [`src/client/index.ts`](src/client/index.ts): client watcher. Tests sit beside each file.

Details:

- The command declares `input: { hint: "[provider/model]" }`. Without a declared input the client sends the raw line to the model as a prompt and the handler never runs.
- A slash command has no structured return channel to the client, so the Host encodes the new id in the command result text, which is persisted in the `command/done` event. The client subscribes to every open session's event source and calls `ctx.splitView.replaceSession()` when it sees a successful `command/done` starting with `Handoff launched: `, replacing the pane in-place atomically. It then sends `/kanban {"action":"done"}` to the source session, as the Kanban Done button does. A source never initialised in Kanban ignores the done action.
- The split store replaces the session and keeps the pane’s composer available for the fresh session.
- Before calling `ctx.splitView.replaceSession()`, the client reads and clears any plain-phase, non-`/handoff` draft via `ctx.conversation.input.for(sourceScope)`, then initializes the newly retained session via `ctx.conversation.input.requestDraftInitialization(targetBinding, { prompt, whenDraftExists: "keep" })`. Browser-owned file/image attachments are scoped to the source session and disposed when the pane swaps, so if `attachmentIds` was non-empty the client calls `notify("info", ...)` on the new session instead.
- The client reacts only to `append` changes. A `replace` replays the whole window on first open and after reconnect gaps and would reopen panes the user closed; the split view restores its panes from local storage.
- Kanban membership is a session-log fact: the board lists only sessions whose `kanban` projection is initialized, which happens when `/kanban` runs in that session. Hence the explicit `init`.
- A session created by `cwd` alone is attached to no workspace and stays out of the sidebar tree until the next Host start, so the workspace id is used when available.
- Turn attribution: `user/message` carries no turn number, so it is attributed to the most recently opened turn.
- Handoff chain: a handed-off session starts with the follow-up "The handoff brief for session <id> is at <file>." `readChain` follows that id back through `sessionQuery.readSession` (cycle-guarded; a deleted parent ends the walk) and `renderHandoff` merges the logs oldest first. The follow-up turn and the read of its brief file add no goal or turn.
- The scratch path comes from `scratchDirectory()`; an unsafe id throws and the command returns an error.

Trust boundary: the session id argument and session log contents are untrusted text; output is markdown written under the scratch directory only.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md) — scratch path convention.
- [`@lukstei/dsh-client-split-view`](../dsh-client-split-view) — pane host.
- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).

<a id="model-experience"></a>
## Model Experience

### /handoff

#### What the model sees

One queued follow-up user message in the receiving session:

```text
The handoff brief for session <id> is at <path>/HANDOFF.md.

Read that file now, then reply with a short Markdown summary in this exact structure and stop:
- **Goal:** <1-2 sentences>
- **State:** <1-2 sentences>
- **Next:** <1-2 sentences; if multiple options exist, list them as indented sub-bullets>

Do not start the work until the user confirms the next action.
```

The model then reads `HANDOFF.md` with its own file tools. It gets no tool, system prompt section or other injected context from this package. A follow-up is used because the system prompt is fixed at the first request; `agent.followup()` writes a logged `user/message`, so the instruction is replayable and visible in the transcript.

#### Token effect

About 60 tokens for the message, plus the brief when read. Brief size grows with the number of user messages (up to about 800 chars each before the last 5 turns, which are quoted longer).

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

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Replacing the session in the pane needs the client bundle and the split-view plugin.
- The brief is a heuristic summary of the log; tool outputs, reasoning and request headers are not included.
- `## Turns` size is unbounded in the number of user messages.
- Unsent composer text, `@` mentions, and quotes carry over on handoff, while browser-owned file/image attachments cannot cross sessions (the new session shows an info notice).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
