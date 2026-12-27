---
title: Session references
description: Open phrase references across a session and its handoff parents.
---

# Session references

> Open phrase references across a session and its handoff parents.

[`@lukstei/dsh-session-ref`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-session-ref#readme)

## What it does

Turns `dsh://ref` Markdown links into in-app search jumps. Clicking a link searches for its phrase in the current session first and then in its handoff parent chain, jumping to the earliest match first (or the exact target when `session`/`seq` is specified). The matching passage scrolls into view with a rounded highlight; when the match lives in a parent session, it opens in a floating window over the current one. A compact icon toolbar anchors near the match (staying inside the transcript bounds) with the chronological position (`1 / N`, or `1 / N+` when more matches exist), **Previous** / **Next** chevrons, a **Back** button to return to the link you clicked, and **Dismiss**.

```md
See [the pool teardown notes](dsh://ref).

See [teardown details](dsh://ref?q=pool+teardown&role=assistant).
```

A link may also include an exact hint, `dsh://ref?session=<id>&seq=<n>&q=<optional>`, which is checked first and falls back to phrase search when it cannot be shown.

## How to use

1. Install `@lukstei/dsh-session-ref` and restart DSH.
2. Open a session that contains a `dsh://ref` link (in a prompt or a reply).
3. Click the link; use the floating bar to move between matches, or press `Esc` to dismiss it and clear the highlight.

A link without `?q=` uses its label text as the phrase. A missing parent, an unauthorized session, a cycle, or the parent limit can stop the handoff-chain search; the bar mentions truncated lineage when no match was found.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Transcript message, `dsh://ref` link | click | Resolve the phrase, scroll and highlight the match, and open a parent session in a window if needed. |
| Match bar | **▲** button | Jump to the older match (higher up in the transcript). |
| Match bar | **▼** button | Jump to the newer match (lower down in the transcript). |
| Match bar | **↩** button | Return to the original link location (closes any parent window opened for the jump) and dismiss the bar. |
| Match bar (focused) | `↑` or `Shift+Enter` | Jump to the older match. |
| Match bar (focused) | `↓` or `Enter` | Jump to the newer match. |
| Match bar (focused) | `Esc` | Dismiss the bar and clear the highlight. |
| Match bar | **×** button | Dismiss the bar and clear the highlight. |

## Works with

- [`dsh-session-handoff`](/guide/dsh-session-handoff): the parent chain searched by `dsh://ref` comes from handed-off sessions.
- [`dsh-client-session-tabs`](/guide/dsh-client-session-tabs) (optional): opens a parent-session match in a floating window. Without it, matches in the current session still jump, while parent-session matches report that the window cannot be opened.

## Good to know

- Only human prompts (`user`) and assistant reply text are searched; tool calls, reasoning, injected context and handoff notices are skipped.
- `role=user` or `role=assistant` narrows a search to one side of the conversation.
- The parent chain stops cleanly at a missing or unauthorized parent, a cycle, or the configured depth limit (`10` parents by default) and searches only what it could verify.
- Session access rules apply to every session inspected, including each handoff parent and a direct session hint.
- The bar sits above the session workspace and is removed as soon as the page reloads or the plugin is disabled.

## AGENTS.md addition

```markdown
To cite a message or decision from this session or its handoff parents, prefer `dsh://ref` over `dsh://sessions/<id>`: by sequence number when known (`[label](dsh://ref?session=<8-hex-prefix-or-id>&seq=<n>)`, optional `&q=<encoded>`), or by phrase (`[exact phrase](dsh://ref)` / `[label](dsh://ref?q=URL-encoded+exact+phrase)`, optional `&role=user|assistant`; quote 3–6 consecutive verbatim words from human prompts or assistant replies, excluding tool output, reasoning, and subagent notifications). Use `dsh://sessions/<full-id>` only to link a whole session with a full ID copied verbatim.
```

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-session-ref
```
