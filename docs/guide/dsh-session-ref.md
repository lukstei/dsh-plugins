---
title: Session references
description: Open phrase references across a session and its handoff parents.
---

# Session references

> Open phrase references across a session and its handoff parents.

[`@lukstei/dsh-session-ref`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-session-ref#readme)

## What it does

Click a `dsh://ref` Markdown link to jump to a passage and highlight it in the transcript. You can step through the matches or use **Back to original link** to return to where you were reading. With the [session workspace](/guide/dsh-client-session-tabs), you can also open a match from a handoff parent in a window.

## How to use

1. Install `@lukstei/dsh-session-ref` and restart DSH.
2. Ask the agent to cite an earlier message, or write a reference in a prompt. Copy a phrase from the message you want to find.
3. Click the rendered link. Use **Previous match** and **Next match** in the floating bar to move between results.

| To link by | Markdown |
| --- | --- |
| The exact words in the link label | `[keep the cache bounded](dsh://ref)` |
| An exact phrase with a different label | `[cache decision](dsh://ref?q=keep+the+cache+bounded&role=assistant)` |
| A known message sequence number | `[cache decision](dsh://ref?session=89abcdef&seq=42&q=keep+the+cache+bounded)` |

Use `role=user` to search your prompts or `role=assistant` to search the agent's replies. For a sequence link, use the full session ID or a unique prefix of at least eight hex characters within the current session and its handoff parents. If DSH cannot resolve the sequence target, it searches for `q` or the link label.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Transcript message, `dsh://ref` link | click | Jump to the cited message and highlight the phrase. |
| Match bar | click **Back to original link** | Return to the link, close any parent window the jump opened, and dismiss the bar. |
| Match bar (focused) | `↑` or `Shift+Enter` | Jump to the previous (older) match. |
| Match bar (focused) | `↓` or `Enter` | Jump to the next (newer) match. |
| Match bar (focused) | `Esc` | Dismiss the bar and clear the highlight. |

## Works with

- [`dsh-session-handoff`](/guide/dsh-session-handoff): the parent chain searched by `dsh://ref` comes from handed-off sessions.
- [`dsh-client-session-tabs`](/guide/dsh-client-session-tabs) (optional): opens a parent-session match in a floating window. Without it, matches in the current session still jump, while parent-session matches report that the window cannot be opened.

## Good to know

- For a phrase link, DSH collects matches from the current session first, then from its handoff parents. You start at the oldest match among the results. A **+** after the match count means there are more results than the bar can show.
- DSH searches your prompts and assistant replies. It applies the session access rules to each session it reads. If it finds no match and could only search part of the parent chain, the notice says so.
- The plugin makes no model calls when you open a reference.

## AGENTS.md addition

```markdown
To cite a message or decision from this session or its handoff parents, prefer `dsh://ref` over `dsh://sessions/<id>`: by sequence number when known (`[label](dsh://ref?session=<8-hex-prefix-or-id>&seq=<n>)`, optional `&q=<encoded>`), or by phrase (`[exact phrase](dsh://ref)` / `[label](dsh://ref?q=URL-encoded+exact+phrase)`, optional `&role=user|assistant`; quote 3–6 consecutive verbatim words from human prompts or assistant replies, excluding tool output, reasoning, and subagent notifications). Use `dsh://sessions/<full-id>` only to link a whole session with a full ID copied verbatim.
```

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-session-ref
```
