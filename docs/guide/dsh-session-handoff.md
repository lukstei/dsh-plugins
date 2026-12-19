---
title: Session handoff
description: Continue a long session in a fresh one.
---

# Session handoff

> Continue a long session in a fresh one.

[`@lukstei/dsh-session-handoff`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-session-handoff#readme)

<DemoFrame scene="dsh-session-handoff" />

## What it does

- Adds `/handoff`, which writes a short resume brief of the current session and starts a new session with it.
- Opens the new session in place of the old one, if you were looking at it, and moves any unsent text from your composer into the new session's composer. The new agent reads the brief and replies with a short Goal, State, and Next summary, then waits for you.
- Shows a gauge button beside the send button when the context grows large: yellow at about 100k tokens, red at about 150k.
- Lets you continue on a different model, including across native and ACP models.
- Numbers the new session the way a fork numbers its child (`Fix split panes` → `Fix split panes (1)`) and moves the old one to Done on the Kanban board.
- Adds an up-arrow button before the new session's title that opens the old session in a window.
- Disables the old session's message box, which then reads "Handed off, continue in the new session".
- Renders a successful `/handoff` command row as a clickable card that opens the launched session in a window.
- Shows the parent session's last agent message at the top of the new transcript as a labeled, display-only card.

### Compaction vs. handoff {#compaction-and-handoff}

DeepSeek Harness includes compaction. This plugin adds handoff. Use compaction to make room in the current session, or hand off when you reach a checkpoint and want to start a new session with a short brief.

<div class="comparison-table">

<table>
  <thead>
    <tr>
      <td></td>
      <th scope="col">DSH compaction</th>
      <th scope="col">Session handoff</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <th scope="row">When it runs</th>
      <td>DSH can compact as the session approaches the model's context limit. Run <code>/compact</code> to request it sooner.</td>
      <td>Run <code>/handoff</code> or click the gauge when you're ready to move.</td>
    </tr>
    <tr>
      <th scope="row">Where you continue</th>
      <td>In the same session.</td>
      <td>In a new session on the same model or one you choose. You can move between session types that can't switch in place, such as from a native DSH session to an ACP agent session.</td>
    </tr>
    <tr>
      <th scope="row">What the agent gets</th>
      <td>A model summarizes older messages, so the details it keeps can vary. Recent messages stay in context as written.</td>
      <td>The plugin builds the same brief from the same session log without a model call. The new agent starts by reading the brief.</td>
    </tr>
    <tr>
      <th scope="row">Earlier history</th>
      <td>DSH keeps the original messages in the session log.</td>
      <td>The original session stays one click away. The new agent can look up details omitted from the brief if it has access to the original session log.</td>
    </tr>
    <tr>
      <th scope="row">Timing cues</th>
      <td>Automatic compaction responds to context pressure.</td>
      <td>The gauge uses configurable token thresholds and idle time to estimate when the prompt cache may have expired.</td>
    </tr>
    <tr>
      <th scope="row">When to use it</th>
      <td>You're mid-task and want to keep recent exchanges in context.</td>
      <td>You've reached a checkpoint, such as finishing a subtask, and can pick up from a shorter brief.</td>
    </tr>
  </tbody>
</table>

</div>

## How to use

1. Work until the gauge appears beside the send button. Hover it to see the token count.
2. Wait for the current turn to finish, then click the gauge. A new session replaces the old one on the same model.
3. Or type `/handoff` in the composer and pick a model from the list to continue on another model.
4. Read the summary (`Goal:`, `State:`, `Next:`) and confirm or correct the next step.
5. Read the labeled last message from the parent session at the top of the new transcript if you want the exact previous reply; it is there for reference and is never sent to the model.

```text
/handoff
/handoff google/gemini-4
```

## Controls & gestures

::: details Handoff gauge

The gauge appears only above the yellow bar. Below it nothing is shown.

| Where | Gesture | Result |
|---|---|---|
| Gauge button beside send | hover | Tooltip: `Context <n>k tokens: ...` with the hint to hand off; says the cache is cold after 5 idle minutes |
| Gauge button beside send | click | Runs `/handoff` on the same model and replaces the current session in place |

:::

::: details Parent session

| Where | Gesture | Result |
|---|---|---|
| Up arrow before a session title (toolbar or window) | click | Opens the session that title's session was handed off from in a window, closing any windows above that title; click it in the new window to go further up |
| Parent window | `Escape` | Closes the top window and goes back one level |

:::

::: details Composer

| Where | Gesture | Result |
|---|---|---|
| Composer | slash command `/handoff` | Opens the model list (same as `/model`, current model highlighted); choosing a row hands off to that model |
| Model list | type | Fuzzy search by model name |
| Composer | slash command `/handoff <provider>/<model>` | Skips the list and hands off to that model; a wrong name returns an error before anything is created |
| Source transcript | click the handoff command card | Opens the launched session as a window over the source session; Enter or Space activates the focused card. Running and failed commands stay plain rows, and a deleted target is not clickable |

:::

## Settings you might change

The gauge thresholds are token counts, set per model, provider or for all models. Example for `cordis.patch.yml`:

```yaml
- id: session-handoff
  config:
    defaults: { warmSoft: 100000, warmStrong: 150000 }
```

See the [README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-session-handoff#readme) for cold-cache bars and per-model values.

## Works with

- Requires the session workspace ([`@lukstei/dsh-client-session-tabs`](/guide/dsh-client-session-tabs)) to open the new session in place of the old one; without the client part the session is created but not opened.
- Kanban ([`@lukstei/dsh-client-kanban`](/guide/dsh-client-kanban)) shows the new session on the board; the old one is marked Done.
- ACP adapter ([`@zaimokuza/dsh-acp-adapter`](https://github.com/zaimokuza-yoshiteru/dsh-acp-adapter)), optional: lets the gauge read context size for ACP agent sessions.

## Good to know

- The brief summarizes the session log (original goal, every user message, recent replies, the commits you presented) and links each session's scratch directory without listing its files. Earlier sessions keep their last 5 replies; tool output and reasoning are not included.
- The new transcript starts with the parent session's last text-bearing agent message as a labeled Markdown card, kept in full with no length cap; the message is never added to the brief, follow-up, system prompt or model request. A parent with no text reply shows no card.
- The commit cards the old session showed (from the Git review plugin) appear again in the new session, so you see which commits already happened; the [Sidecar card](/guide/dsh-sidecar) keeps each of those commits at the turn it was presented on.
- With the [Sidecar card](/guide/dsh-sidecar) plugin installed, the new session starts with the old session's card; the turn that reads the brief does not count as work there.
- Unsent text, `@` references, and quotes in the source composer move to the new session automatically when you hand off the session you are looking at; a session that is not on screen keeps its draft. File and image attachments cannot be carried over; if your draft had attachments, the new session notes that they were left behind.
- After 5 idle minutes the bars drop to 70k and 100k, and they are also capped at 60% and 80% of the model's context window.
- Handoff works when the session chain has at least one work turn; the brief-reading handoff turn does not count, so a chain without work turns returns an error.
- If a handoff fails after the new session was created, that session is archived; your current session stays as it was, so you can run `/handoff` again.
- The disabled message box in the old session is a web UI lock only: prompts sent by other means, such as agents or schedules, still run. To continue from the old session, fork it.
- Model Experience: the new session gets one handoff-sourced follow-up instruction telling the agent to read `HANDOFF.md` and to treat the brief's session chain as one whole session; nothing is added to tools or the system prompt.
- The new session starts with a separate collapsed handoff instruction card instead of a user message; expand it to see the brief link.
- If the first turn in the new session fails with a retryable error such as a timeout or rate limit, the Send button does not switch to Continue; send a message to retry the first turn.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-session-handoff
```
