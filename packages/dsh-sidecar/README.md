# @lukstei/dsh-sidecar

## Summary

Maintains a **Timeline** and **Turn** status card per session (and optionally syncs the session title to the first goal) using an auxiliary non-ACP summarizer model, surfacing the session's goal, refinements, open/resolved problems, presented Git commits, current request/outcome, and live activity dot in the native Session panel or the `dsh-client-session-tabs` side panel. Full observable behavior, state transitions, and visibility rules are defined in [Sidecar semantics](SEMANTICS.md).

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

Review your session's goal, refinements, problems, presented commits, and current turn in the Sidecar card. See the [user guide](https://lukstei.github.io/dsh-plugins/guide/dsh-sidecar) for the controls and [Sidecar semantics](SEMANTICS.md) for the behavior contract.

Install with `dsh plugin --profile <web|desktop> add @lukstei/dsh-sidecar`.

1. Set a `model` on the `sidecar` row in your profile.
2. Restart the harness and send a message in a session.
3. Open **Timeline** in the native Session panel or the session-tabs side panel.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <web|desktop> add @lukstei/dsh-sidecar`.

### Configuration

The shipped [profile patch](cordis.patch.yml) mounts `id: sidecar`. Set the model and exclusions in your profile's `cordis.patch.yml`.

```yaml
- id: sidecar
  name: '@lukstei/dsh-sidecar'
  config:
    model: opencode-go/deepseek-v4.1-flash
    sessionTitle: true
    exclude:
      providers: []
      models: []
      workspaces: []
```

| Field | Default | Value |
| --- | --- | --- |
| `model` | Unset | Summarizer route in `provider/model` form. ACP routes are unsupported. |
| `sessionTitle` | `true` | Set the DSH session title on the first goal and renames of that first goal. |
| `exclude.providers` | `[]` | Provider IDs. |
| `exclude.models` | `[]` | Routes in `provider/model` form. |
| `exclude.workspaces` | `[]` | Absolute directories or paths starting with `~/`. |

### Plugin dependencies

Client (`platform: web`, `immediately: true`): declares `dsh.client.inject` for `@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-client-ui-chat`, `@deepseek-ai/dsh-client-ui-session`, `@deepseek-ai/dsh-client-ui-session-panel`, `@deepseek-ai/dsh-client-ui-slots`, and `@deepseek-ai/dsh-client-ui-session-status`.

| Side | Required `inject` | Optional / Runtime |
| --- | --- | --- |
| Host | `llm`, `sessionProjections`, `sessionTitle`, `workingDirectory` | Reads `@deepseek-ai/dsh-working-directory`, `@deepseek-ai/dsh-session-projection` (`stateVersion: 8`, `summary: false`), `@deepseek-ai/dsh-session-title`, `@deepseek-ai/dsh-llm` |
| Client (root) | `slots`, `remote`, `sessions` | Uses `uiSession.sessionStatus` (`@deepseek-ai/dsh-client-ui-session-status`) for live turn alert state |
| Client (`sessionTabs` sub-plugin) | `slots`, `sessionTabs`, `sessions` | `remote.workspaceReview` (`@lukstei/dsh-client-review-git/remote`) for opening presented commits in a review window; falls back to source-turn jump when absent |

The host injects `llm`, `sessionProjections`, `sessionTitle`, and `workingDirectory`. The client injects `slots`, `remote`, `sessions` and `uiSession.sessionStatus` for the native panel. Its session-tabs integration adds `sessionTabs`, and the optional `remote.workspaceReview` service enables Git review windows. Both panels draw the options button in the Timeline title row through their section action slots (`conversation.session.panel.section.actions` and `sessionTabs.panel.section.actions`, keyed `sidecar`). Transcript reveals use the host's `turnOutline` projection and the [shared Chat DOM helpers](../dsh-util/README.md).

The Turn row's activity dot comes from the shared [`session-activity`](../dsh-util/README.md) fold and [`SessionActivityDot`](../dsh-util/src/client/SessionActivityDot.tsx). The lane needs the Kanban board's lifecycle marks, which the card reads through the type-only `@lukstei/dsh-client-kanban/client-contract` when that board is installed; without it a session at rest reads Review, so the dot only distinguishes running, waiting and blocked.

[Session Handoff](../dsh-session-handoff/README.md) writes the `sidecar-handoff` record using the shared [seed builder](../dsh-util/src/sidecar/seed.ts). [Git Review](../dsh-client-review-git/README.md) writes `git-review` records using the shared review schema.

Code imports (no mount): [`@lukstei/dsh-util`](../dsh-util/README.md) (`appendPluginRecord`, `splitProviderModel`, `clientSessionService`, `reviewCommit`, `shortSha`, `chat-dom`, `session-activity`, `SessionActivityDot`, `installStyles`, `sidecar/*`), plus type-only imports of `@lukstei/dsh-client-kanban/client-contract`, `@lukstei/dsh-client-review-git/client-contract`, `@lukstei/dsh-client-review-git/remote`, and `@lukstei/dsh-client-session-tabs/client-contract`.

### Behavior

- Registers the `sidecar` session projection (`stateVersion: 8`, `summary: false`) on the host, mounts the **Timeline** (`order: 50`) section in `conversation.session.panel.section` and `sessionTabs.panel.section`, and registers the options button in both panel title rows through their section action slots.
- Timeline rows carry an optional `at` session-log time stamped when the creating record is folded (goal, refinement and problem patches; the first `git-review` record). While **Show earlier** is expanded, rows with `at` show a compact relative-age pill (`now`, `5m`, `2h`, `3d`) at the right edge; collapsed rows, copied review records and older rows without `at` show none.
- When `sessionTitle` is `true`, syncs the session title via `ctx.sessionTitle.rename` on the first goal (`set`) and its renames. It never replaces a `user` title it did not write (manual, handoff, fork, scheduled task, workflow) and never renames on goal switches.
- On turn end the outcome call may add `next_steps` (`required` or `optional`, with a verbatim `quote` capped at 400 characters holding the passage that carries the step's supporting information rather than the bare ask) extracted only from the target turn's agent text, including each optional decision as its own `optional` entry; the Turn block lists them, a click quotes the passage into the composer through `quoteToComposer`, and hovering or keyboard-focusing a row paints the quoted passage in the transcript by wrapping its text nodes in one marked region per block (`quote-highlight.ts`, matched by `quote-match.ts`).
- Hides `sidecar`, `sidecar-dismiss`, and `sidecar-handoff` plugin records from the chat transcript via `conversation.chat.commandview`.
- Stores browser-wide row visibility preferences (such as hiding commit rows) in `localStorage` under `dsh-sidecar:rows:v1` without altering saved session logs.
- For full state transitions, triggers, retry/failure notices, layout order, row clamping, reveal jumps, and handoff replay semantics, see [Sidecar semantics](SEMANTICS.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
| --- | --- |
| [src/index.ts](src/index.ts) | Configuration, projection registration, runner, and command record writes. |
| [src/exclude.ts](src/exclude.ts) | Exclusion checks and client projection view. |
| [src/update.ts](src/update.ts) | Prompts, trigger tool schemas, model payload, stream assembly, and patch validation. |
| [src/client/index.tsx](src/client/index.tsx) | Panel and review integrations, plus transcript record filtering. |
| [src/client/SidecarSection.tsx](src/client/SidecarSection.tsx) | Shared Timeline and Turn renderer: the hidden-kind filter, the pending-request loading dots and the Outcome row, which shows only the activity dot while the session is active and loading dots while a finished turn's outcome call is in flight. |
| [src/client/RowOptionsMenu.tsx](src/client/RowOptionsMenu.tsx) | The options button and its menu of row kinds, drawn in the section title row, and the preference it reads. |
| [src/client/row-visibility.ts](src/client/row-visibility.ts) | The row choice: the stored preference, its observable snapshot, and the setter. |
| [src/client/reveal.ts](src/client/reveal.ts) | Transcript lookup and navigation. It scopes the host DOM selectors to the source session and the visible conversation. |
| [src/client/quote-match.ts](src/client/quote-match.ts) | Finds a stored quote in a rendered agent answer: Markdown and ellipses removed, whole words folded and compared in order, DOM ranges returned across inline markup and blocks. |
| [src/client/quote-highlight.ts](src/client/quote-highlight.ts) | Paints the found passage by wrapping its text nodes in marked spans, one region per block, and unwraps them on clear; the spans carry the background, the corner attributes and the padding that turn the passage into one region, it never scrolls or navigates, and a missing transcript, turn or match paints nothing. |
| [src/client/styles.ts](src/client/styles.ts) | Registers the card stylesheet and transcript record-hiding rules via `installStyles`. |
| [Shared Sidecar fold](../dsh-util/src/sidecar/state.ts) | Session event replay, card patches, handoff seeds, and commit records. |

`SidecarRunner` allows at most one LLM call in flight per session with a 30-second budget (`purpose: "sidecar"`, lowest supported reasoning effort, `maxTokens: 2000`), coalescing newer events and discarding superseded responses. Saved patches are written via `appendPluginRecord` as `command/run` + `command/done` pairs, and `sidecarView` caches projection views in a `WeakMap`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Sidecar semantics](SEMANTICS.md): authoritative behavior contract for availability, triggers, patch rules, layout, and handoff replay.
- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- [`@lukstei/dsh-util`](../dsh-util/README.md): shared `sidecar/*` fold, types, handoff seed, and client `session-activity` / `chat-dom` helpers.
- [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md): side panel container, `sessionTabs.panel.section.actions`, and subwindows for foreign/review jumps.
- [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md): writes `git-review` records and opens presented commit diffs.
- [`@lukstei/dsh-session-handoff`](../dsh-session-handoff/README.md): seeds carried goals, refinements, problems, commits, and live turn into fresh sessions.
- [`@lukstei/dsh-client-kanban`](../dsh-client-kanban/README.md): provides lifecycle marks used to refine the Turn activity dot.

<a id="model-experience"></a>
## Model Experience

- **Main session agent:** Zero tools, zero system-prompt text, and zero extra tokens or KV-cache impact.
- **Auxiliary summarizer (`config.model`, `purpose: "sidecar"`):** Runs one-shot requests (`maxTokens: 2000`, lowest available reasoning effort, 30s timeout) with two single-tool calls:
  - `capture_instruction` (`user/message` with `source.kind === "user"`): captures the current request summary, goal actions (`set`/`rename`/`replace`/`resume`), optional turn refinement, and problem resolutions.
  - `update_card` (`turn/end` with `reason.kind === "completed"`): summarizes the turn outcome, records next steps and optional decisions from the agent answer, and optionally records/resolves open problems.
  - **Context sent:** `targetTurn`, `currentGoal`, `earlierGoals` with turns, `language` tag, saved `current` turn block, `open` problems, and up to 5 recent exchanges oldest-first (each with up to 5 human messages and the latest nonempty visible agent text, bounded to 500 head + 1,500 tail characters). Synthetic user messages, reasoning blocks, tool calls, older goal refinements, resolved problems, and commit history are omitted.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Unset `config.model` leaves the updater idle (existing saved cards still render); malformed routes or `acp-*` providers throw at plugin load.
- Only turns ending `completed` trigger an outcome/problem update; stopped, blocked, or failed turns keep no Outcome text.
- A pending-request or pending-outcome marker left unfinished by a host stop stays on its loading indicator until a newer human turn arrives.
- In the native Session panel, carried rows from another session are plain text (no subwindows). Upstream hides a section's title-row actions while the title row is hovered when two or more reorderable sections are shown, which can hide the options button until only one reorderable section remains.
- Workspace exclusions match lexical paths after `~` expansion, so symlink aliases need separate entries.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Run `pnpm run verify` in this package for Biome, the build, type-checking, and tests.

</details>
