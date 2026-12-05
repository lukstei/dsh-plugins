---
title: Kanban board
description: "See only the sessions that need you: running ones and ones waiting for review."
---

# Kanban board

> See only the sessions that need you: running ones and ones waiting for review.

[`@lukstei/dsh-client-kanban`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-kanban#readme)

<DemoFrame scene="dsh-client-kanban" />

## What it does

- **Main value: the sidebar shows only what needs you.** The normal sidebar lists every session, so it is hard to see which ones are running or waiting. The Kanban sidebar replaces it with a compact list of the sessions in the Active and Review lanes, grouped by workspace, with status dots and counts for running, in review and needing attention. Done, On Hold and idle sessions drop out of the list (a session open in a pane stays listed).
- Also gives you a board with four lanes: To Do, Active, Review and Done. A session moves lanes by itself when it starts running, stops, or waits for your approval or an answer. The board is optional and is for planning and overview.
- Lets you drag a stopped card to another lane, put it on hold, mark it done, reopen it, pin it, or remove it from the board.
- Lets you prepare a task with a prompt now and start it later.
- Searches the message text of the sessions on the board, ordered newest-first, with matching message excerpts and a read-only preview for the focused session.
- Collects links (tickets, pull requests, other sessions) per session, which you open from the link icon on the sidebar row or on the card. With [Split view](/guide/dsh-client-split-view), a session link opens the card's session and shows the linked one as an overlay on it.

## How to use

1. Open the Kanban icon in the sidebar panel list. The sidebar switches to the Kanban list, which shows only running and waiting sessions, and the board opens as the main panel. You can keep working from the sidebar and ignore the board.
2. Click **+ Start task** to open a new session in the selected workspace, or **Prepare task**, type the prompt, and click **Save Task** (or press `Cmd/Ctrl+Enter`). The card waits in To Do.
3. Drag the To Do card to Active to send the prepared prompt. The card runs in Active and moves to Review when it stops or asks for permission or an answer.
4. Click a card to open its session. Mark it done from the prompt-bar Kanban button, or drag it to Done.
5. To bring a session onto the board that was not started there, run `/kanban` in it. `/kanban` with no argument enables the session.
6. Type in **Search sessions...** to search message text across the current workspace's cards.

## Controls & gestures

::: details Sidebar panel list and Kanban sidebar

| Where | Gesture | Result |
|---|---|---|
| Kanban sidebar header (Kanban title with badges) | click | Opens the board (`Open Kanban`) |
| Native **New Session** button | click | While Kanban is open: starts a Kanban task in the current (or selected/most recent) workspace, or adds a pane in split view, unless you are already on an empty Kanban session |
| Workspace | key `Cmd/Ctrl+N` | While Kanban is open: starts a Kanban task in the current (or selected/most recent) workspace, or adds a pane in split view, unless you are already on an empty Kanban session |
| Kanban sidebar header, `✕` | click | Closes Kanban and returns the sidebar to the workspace list |
| Header badges | hover | Tooltips: `N requiring attention`, `N in progress`, `N in review` |
| Workspace group header | click | Opens the board filtered to that workspace |
| Session row | click | Opens the session. With split view it adds or focuses the pane and keeps the other panes |
| Session row | double click | With split view: maximizes the pane, or restores the split layout if already maximized. Without split view: nothing extra |
| Session row | Cmd/Ctrl + click | With split view: adds the session to the split or removes it from it. Without split view: opens the session |
| Session row | hover | With split view and the session in a pane: highlights that pane |
| Session row or card, link icon | click a session link | Switches to the linked session. With split view: opens the row's or card's session like a click on it, then shows the linked session as an overlay on that pane |
| Session row, slot at the left | hover | Shows a close button for sessions in a split pane. The slot holds the status dot |

:::

::: details Collapsed sidebar rail

| Where | Gesture | Result |
|---|---|---|
| Session status dot | click | Opens the session. With split view it focuses the pane |
| Session status dot | Cmd/Ctrl + click | With split view: adds the session to the split or removes it. Without split view: opens the session |
| Session status dot | hover | Tooltip with the title and status (`To Do`, `In Progress`, `In Review`, `Done`, or the alert label) |

:::

::: details Board

| Where | Gesture | Result |
|---|---|---|
| Prepare Task form | `Cmd/Ctrl+Enter` | Saves the task |
| Prepare Task form | `Esc` | Cancels |
| Lane header | click | Folds or unfolds the lane (narrow screens; the fold arrow is hidden on wide screens) |
| Lane | drop a card | Moves the card, if the move is allowed for that lane. Valid targets are highlighted while you drag |
| Drop bar `Drop here to remove from board` | drop a card | Removes the session from the board. The session itself is not deleted. Shown only while dragging |

:::

::: details Cards

| Where | Gesture | Result |
|---|---|---|
| Card | click | Opens the session. With split view it adds or focuses the pane and maximizes it |
| Card | drag | Moves it between lanes (see rules below) |

Drag rules: To Do can go to Review or Done, and to Active to start the prepared prompt. Review can go to To Do (hold) or Done. Done can go to To Do or Review (reopen). Active cards cannot be dragged, and Review and Done cannot go straight to Active.

The card footer shows a `Permission`, `Question` or `Stopped` pill for sessions waiting on you, `Running...` while the session runs, otherwise the time since the last activity, plus `On hold` for held To Do cards. Footers have no gestures of their own.

:::

::: details Search

| Where | Gesture | Result |
|---|---|---|
| Search sessions... | type | After a short pause, replaces the board with matching sessions ordered newest-first, a snippet each, and a preview with the session's matching messages |
| Search sessions... | `Down` / `Up` | Moves the focus through results |
| Search sessions... | `Enter` | Opens the focused session |
| Search sessions... | `Esc` | Clears the search and shows the board |
| Result row | double click | Opens the session |
| Preview pane, `Matching messages` | click | Folds or unfolds the matching messages list above the preview |
| Preview pane, matching message row | click | Expands or collapses the full matching excerpt |
| Preview pane, `Show more matches` | click | Loads the next batch of matching messages for that session |

:::

::: details Prompt bar and chat

| Where | Gesture | Result |
|---|---|---|
| Prompt bar Kanban button (left of the input) | click | Opens a menu for the current lane. Disabled while the session runs |
| Split pane header status dot | hover | Tooltip with the lane or alert label. Needs split view |
| `/kanban` | slash command | Adds the current session to the board. Takes no argument in normal use |

:::

## Settings you might change

The agent link tool is on by default. To turn it off or change the guidance given to the agent, override `kanban` in your profile `cordis.patch.yml`. The values below are the defaults; edit `instructions` as a starting point:

```yaml
- id: kanban
  config:
    linkTool:
      enabled: true
      instructions: >-
        Collect important links relevant to the session. Keep link labels concise and unambiguous.
        Give links directly related to the task negative priorities; give supporting context links zero or positive priorities.
        For context links, briefly explain their relevance in the label.
        Examples: "Task PR: lukstei/dsh-plugins #32", "Task Ticket: EXAMPLE-2", "EXAMPLE-333: Acceptance criteria".
```

The other options are in the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-kanban#readme).

## Works with

- **Split view** ([`@lukstei/dsh-client-split-view`](/guide/dsh-client-split-view), optional): card and sidebar clicks add or focus panes, double click maximizes, and pane headers show a status dot. Closing the last pane returns to the board. Without it, clicks just open the session.
- **Favicon badge** ([`@lukstei/dsh-client-favicon`](/guide/dsh-client-favicon-notify), optional): shows the number of sessions in Review in the tab icon.
- **App badge** ([`@lukstei/dsh-client-notify`](/guide/dsh-client-favicon-notify), optional): shows the count of sessions that moved to Review in the last 30 minutes.
- **Session search** (`sessionQuery` with a backend such as SQLite, plus remote access): needed for message-text search. Without it the board still works.

## Good to know

- Only sessions started from Kanban or enabled with `/kanban` appear. Other sessions are not shown.
- While the Kanban sidebar is open, the native **New Session** button and `Cmd/Ctrl+N` start a Kanban task instead of an unmanaged session (unless you are already viewing an empty Kanban session). Calls that specify a workspace or options keep the native behavior.
- Done cards disappear from the board seven days after they were marked done unless pinned. The session is not deleted. Sending a message to a session clears its done, hold and review state.
- Moving a card does not send a prompt, except To Do to Active, which sends the prepared prompt.
- Model Experience: the agent only gets a `kanban_add_link` tool (in Kanban sessions) to save links. Its schema and a short instruction text add a few hundred characters of context. Nothing else is added.

## AGENTS.md addition

None needed. The guidance for `kanban_add_link` is part of the tool description; change it with `linkTool.instructions` (see [Settings you might change](#settings-you-might-change)) instead of adding lines to `AGENTS.md`.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-kanban
```
