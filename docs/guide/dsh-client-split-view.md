---
title: Split view
description: View sessions, files, and reviews side by side.
---

# Split view

> View sessions, files, and reviews side by side.

[`@lukstei/dsh-client-split-view`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-split-view#readme)

<DemoFrame scene="dsh-client-split-view" />

## What it does

- Shows several sessions as equal-width columns instead of one chat, each with its own header and composer.
- Opens a Markdown file, image, text file, or related session as an overlay inside a pane, with the composer still docked below.
- Opens `dsh://sessions/<id>` links in rendered Markdown as a session overlay, and tells agents to write session references that way.
- Maximizes one pane to full width and restores the split.
- Lets you reorder panes by dragging their headers.
- Remembers open panes, focus, and overlays across reloads.
- Switches any pane to the normal single-session view and back with one button.

## How to use

1. Add a session to the split from the Kanban sidebar (needs [Kanban](/guide/dsh-client-kanban)), or start a new session while the split is open. The sessions show as columns.
2. Click inside a pane to focus it. The focused pane has the highlighted header.
3. Click a file link, session link or related session inside a pane. It opens as an overlay in that pane, with a tinted tab row and a type badge (`Subagent`, `Session`, `Artifact`, or `Review`) above it.
4. Click file or session links inside an overlay to stack them on top; code previews jump to `#L...` line references.
5. When overlays are stacked, click **Back to previous overlay** (or press `Esc` while focused) to pop back one level, or click **Close overlay** (**x**) to close all stacked overlays.
6. Double click a pane header to maximize it. Double click again to restore the columns.
7. Click **Close pane** in the header to remove a session from the split. Closing the last pane returns you to the normal view.

## Controls & gestures

::: details Panes and header

| Where | Gesture | Result |
|---|---|---|
| Pane | click or focus inside | Focus the pane. Links opened from it land in its overlay |
| Pane header | double click (not on a button) | Toggle full screen for the pane |
| Pane header | drag onto another pane | Reorder the panes. Needs two or more panes and no maximized pane |
| Pane header | drag over a pane | The target pane shows a drop highlight |
| Maximized pane | `Esc` | Restore the split layout. Closes an open overlay first |
| Open this session in the native view button | click | Leave the split and show this session in the normal view. The split is kept |
| Session link in a pane | click | Show the linked session as an overlay on that pane. Outside a pane, or without an open split, it switches to that session |
| Subagent pill | hover | Tooltip with how many are active or finished |
| Breadcrumb segment | hover | Tooltip with the full workspace or session title |

:::

::: details Overlays

| Where | Gesture | Result |
|---|---|---|
| Pane with an overlay | key `Esc` | Pop back through stacked overlays, or close the overlay, if that pane is focused |
| Composer | submit a message | File and review overlays close when you send or queue a message |
| Rendered Markdown or code preview | select text | A floating **Quote** button appears. Click it to add the selection to that pane's draft. |

Markdown files render, images show inline, other files show as code with line numbers.

:::

## Settings you might change

None needed; defaults work. See the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-split-view#readme) for the service other plugins use.

## Works with

- [**dsh-client-review-git**](/guide/dsh-client-review-git) (optional): adds a **Show git review** button to every pane header and opens review cards as a pane overlay. Its gestures are listed in its own guide.
- [**dsh-client-kanban**](/guide/dsh-client-kanban) (optional): uses the split for navigation and status.
- [**dsh-session-handoff**](/guide/dsh-session-handoff) (required there): needs this plugin on the client side.
- Needs the web client with the right sidebar and workspace file services.

## Good to know

- Below 768 px wide only one pane shows. Opening a session replaces the current one and maximize is disabled.
- Pane state is stored in the browser, not per user or host.
- A link only opens in a pane overlay when you last clicked inside that pane. Otherwise it opens in the usual place, such as the right sidebar.
- Only Markdown links (`[title](dsh://sessions/<id>)` or `<dsh://sessions/<id>>`) are clickable. A bare address, inline code, tool output and your own messages stay plain text.
- A link to a session that no longer exists shows an error message.
- Model Experience: adds one sentence to the system prompt about writing session links.

## AGENTS.md addition

None needed. The plugin already adds the session link rule to the agent's system prompt.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-split-view
```
