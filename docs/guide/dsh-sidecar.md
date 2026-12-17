---
title: Sidecar card
description: See each session's goal, current request and problems at a glance.
---

# Sidecar card

> See each session's goal, current request and problems at a glance.

[`@lukstei/dsh-sidecar`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-sidecar#readme) · [Full behavior reference](https://github.com/lukstei/dsh-plugins/blob/main/packages/dsh-sidecar/SEMANTICS.md)

![Sidecar card in the session workspace](/assets/dsh-sidecar-card.webp)

## What it does

**Timeline** keeps the current session goal visible as the conversation progresses, and by default Sidecar sets the session title from your first goal (updating it only if that first goal is renamed, never when you switch goals or rename a session yourself). When your request names a ticket or issue ID, the goal—and the session title taken from the first goal—starts with it. A **Goal refinement** records a question or direction that shapes the result you want. Expand **Show earlier** to see older timeline entries, earlier objectives and resolved problems in the order they occurred; the current goal moves to its place in that order. With **Show earlier** expanded, each row also carries a small relative-age pill at its right edge — `now`, `5m`, `2h`, `3d` — showing when that entry was recorded; the collapsed view has no age pills. The **Turn** block below the timeline shows your current request and the outcome row. While the request summary is still being written, three moving dots stand in for the text; if no summary ever arrives, the row reads **No request summary**. The outcome row carries the session's activity dot — green while the session runs, yellow when it waits for review, grey when it is on hold or done, red when it needs you — with nothing beside it while the turn is active, three moving dots once the turn stops while its outcome is still being written, **No outcome** when the turn ended without a result, or the alert name while the session waits for you. The card's own words are set in smaller, quieter text, so a placeholder never looks like a written result. Only a turn that finishes normally gets a written outcome. Below the outcome, a **Next steps** heading lists steps and optional decisions taken from the agent's answer only. Steps the agent is blocked on (it needs your answer) come first, in bolder text with a small **Required** pill at the right edge, then the optional steps and decisions. Each row leads with a reply icon: hover it to highlight the part of the agent's answer that carries the step's detail in the transcript, or click it to add that quoted passage to your reply box.

A small options button at the end of the **Timeline** title row opens a menu that switches parts of the timeline on or off. Today it offers **Commits**, shown until you hide it.

## How to use

1. Install the plugin and set a `model` (see below). Without one, nothing is sent anywhere.
2. Restart DSH and send a message in a session.
3. Read the **Timeline** section in the side panel of the [session workspace](/guide/dsh-client-session-tabs), or in DSH's own Session panel.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Sidecar card, **Show earlier** | click | Show or hide older timeline entries and earlier goals. |
| Sidecar card, a commit row (session workspace with the Git review plugin) | click | Open the commit in the Git review window. |
| Sidecar card, a goal or another row with a jump action | click | Jump to the source turn and highlight it briefly. |
| Sidecar card, a row carried from a handed-off session (session workspace only) | click | Open the previous session in a window and jump to the turn there. |
| Sidecar card, a row under **Next steps** | click | Add the agent's quoted passage to your reply box (does not scroll). |
| Sidecar card, a row under **Next steps** | hover | Highlight the passage of the agent's answer the step was taken from in the transcript (the transcript does not scroll). |
| Sidecar card, a row longer than three lines | click the chevron at its end | Expand or collapse the full text. |
| Sidecar card, a row's leading icon | hover | Name the row and, on the **Turn** outcome row, the session's activity state. |
| **Timeline** title row, the options button at its end | click | Open the menu that shows or hides a kind of timeline entry. |

## Settings you might change

In your profile `cordis.patch.yml`:

```yaml
- id: sidecar
  config:
    model: opencode-go/deepseek-v4.1-flash
    sessionTitle: true
    exclude:
      providers: []    # acp-claude-acp
      models: []       # acp-claude-acp/opus
      workspaces: []   # ~/dev/client-x (includes subfolders)
```

`model` takes any `provider/model` except ACP providers. Set `sessionTitle: false` to stop Sidecar from renaming sessions.

## Works with

- [`dsh-client-session-tabs`](/guide/dsh-client-session-tabs) (optional): shows the card in its side panel.
- [`dsh-client-review-git`](/guide/dsh-client-review-git) (optional): its presented commits appear in the card timeline.
- [`dsh-session-handoff`](/guide/dsh-session-handoff) (optional): the new session it starts continues with the old session's timeline and problems.

## Good to know

- **Privacy:** Sidecar sends recent message text and card context to the configured summarizer provider. Use the exclusion settings above to keep sessions out.
- **Session titles:** Sidecar only names a session on its first goal and renames of that first goal. It never replaces a title you or another tool set (manual renames, handoffs, forks, scheduled tasks, workflows) and ignores goal switches. If you want Sidecar to be your only LLM title source, disable `session-title-llm` in your profile so Turn 1 does not run both title models (excluded sessions will keep the built-in first-words fallback).
- If a summary fails, the card shows which summary is unavailable and when it last updated successfully. The reason stays in the session log.
- A commit row sits at the turn where the commit was presented, also after a handoff, and it appears as soon as it is presented — including in the turn that is still running. The card takes the current turn from your latest message, so a commit never waits for the summary; the brief turn of a handed-off session does not count as a message of yours.
- The options menu works on every session at once and remembers your choice in that browser; another browser starts with every kind shown.
- A handoff can show the previous session’s current request and outcome until your first local request. Carried rows can open the source turn from the session-tabs workspace. In the native Session panel they are plain text.
- A row's age is when the entry was recorded (for a commit, when it was first presented). Expanded rows without a recorded time show no pill: a commit copied by a handoff never has one, and carried entries from handoff seeds written before row times have none. Rows in older local sessions gain times when their log is replayed.
- A next step highlights its source only while that answer is on screen: a folded answer, a transcript of another session that is not open, or a quote whose words are not in the answer leaves nothing highlighted. A highlighted row keeps its click behavior, and the highlight clears when the pointer or focus leaves or when the turn block it belongs to is replaced.
- A jump can take a moment if the transcript needs to load an older turn. If the turn cannot be shown, the row can display a notice.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-sidecar
```
