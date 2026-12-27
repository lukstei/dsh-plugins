---
title: Kanban board
description: "See only the sessions that need you: running ones and ones waiting for review."
---

# Kanban board

> See only the sessions that need you: running ones and ones waiting for review.

[`@lukstei/dsh-client-kanban`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-kanban#readme)

<DemoFrame scene="dsh-client-kanban" />

## What it does

- **Main value: the sidebar shows only what needs you.** The normal sidebar lists every session, so it is hard to see which ones are running or waiting. The Kanban sidebar replaces it with a compact list of the sessions in the Active and Review lanes, grouped by workspace, with status dots and counts for running, in review and needing attention. Within a workspace, rows keep the order of when their newest turn started, so two sessions working at the same time do not swap places mid-turn. Done and On Hold sessions drop out of the list (a session you opened yourself stays listed until you close it, or it is marked done or put on hold after you opened it).
- Also gives you a board with four lanes: To Do, Active, Review and Done. A session moves lanes by itself when it starts running, stops, or waits for your approval or an answer. The board is optional and is for planning and overview.
- Lets you drag a stopped card to another lane, put it on hold, mark it done, reopen it, pin it, or remove it from the board.
- Lets you prepare a task with a prompt now and start it later.
- Shows [handed-off](/guide/dsh-session-handoff) sessions as one chain in the Done lane: the latest session on top, the older ones folded away until you open them.
- Filters the board by session title as you type.
- Searches your prompts and the agent's replies in the sessions on the board, ordered newest-first. The focused result lists its matching messages beneath it, newest first, next to a read-only preview; clicking a match scrolls the preview to it and highlights the searched words. The **Title / Messages / User / Assistant** control switches from the title filter to this search, over both sides, only your prompts, or only the agent's replies.
- Collects links (tickets, pull requests, other sessions) per session, which you open from the link icon on the board card. With the [session workspace](/guide/dsh-client-session-tabs), the icon also follows the session title, and a session link opens in a window over the session.
- With the session workspace, the session toolbar's **Scratch files** button lists the scratch directory of the shown session and of the sessions it was handed off from, grouped per session with the shown one first. Picking a file opens it as a window over the session. A group that is too long to list in full ends with **More files not shown**.

## How to use

1. Open the Kanban icon in the sidebar panel list. The sidebar switches to the Kanban list, which shows only running and waiting sessions, and the board opens as the main panel. You can keep working from the sidebar and ignore the board.
2. Click **+ Start task** to open a new session in the selected workspace, or **Prepare task**, type the prompt, and click **Save Task** (or press `Cmd/Ctrl+Enter`). The card waits in To Do.
3. Drag the To Do card to Active to send the prepared prompt. The card runs in Active and moves to Review when it stops or asks for permission or an answer.
4. Click a card to open its session. Mark it done from the prompt-bar Kanban button, or drag it to Done.
5. To bring a session onto the board that was not started there, run `/kanban` in it. `/kanban` with no argument enables the session.
6. Type in **Search sessions...** to filter the current workspace's cards by title. Pick **Messages**, **User** or **Assistant** to search their prompts and replies instead.
7. Open a session and click **Scratch files** in its toolbar to list that session's scratch files and those of its handoff parents. Pick a file to read it in a window.

## Controls & gestures

::: details Sidebar panel list and Kanban sidebar

| Where | Gesture | Result |
|---|---|---|
| Kanban sidebar header (Kanban title with badges) | click | Opens the board (`Open Kanban`) |
| Native **New Session** button | click | While Kanban is open: starts a Kanban task in the current (or selected/first) workspace, or shows it in the workspace, unless you are already on an empty Kanban session |
| Workspace | key `Cmd/Ctrl+N` | While Kanban is open: starts a Kanban task in the current (or selected/first) workspace, or shows it in the workspace, unless you are already on an empty Kanban session |
| Kanban sidebar header, `✕` | click | Closes Kanban and returns the sidebar to the workspace list |
| Header badges | hover | Tooltips: `N requiring attention`, `N in progress`, `N in review` |
| Workspace group header | click | Opens the board filtered to that workspace |
| Session row | click | Opens the session in the workspace |
| Session row | `⌘`/Ctrl + up/down arrow | Show the next/previous row while a session is on screen |
| Board card, link icon | click a session link | Switches to the linked session, and with the session workspace stacks it over the card's session |
| Link icon after the session title | click a session link | Opens the linked session in a window. Needs the session workspace |

:::

::: details Collapsed sidebar rail

| Where | Gesture | Result |
|---|---|---|
| Session status dot | click | Opens the session |
| Session status dot | hover | Tooltip with the title and status (`On Hold`, `In Progress`, `In Review`, `Done`, or the alert label) |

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
| Card | click | Opens the session |
| Card | drag | Moves it between lanes (see rules below) |

Drag rules: To Do can go to Review or Done, and to Active to start the prepared prompt. Review can go to To Do (hold) or Done. Done can go to To Do or Review (reopen). Active cards cannot be dragged, and Review and Done cannot go straight to Active.

The card footer shows a `Permission`, `Question` or `Stopped` pill for sessions waiting on you, `Running...` while the session runs, otherwise the time since the last activity, plus `On hold` for held To Do cards. The link icon in the footer opens the session's link menu.

:::

::: details Search

| Where | Gesture | Result |
|---|---|---|
| Search sessions... | type | With **Title** selected (the default), shows only the cards whose title contains the text, ignoring case |
| Search sessions..., **Messages** / **User** / **Assistant** | click | After a short pause, replaces the board with sessions whose messages match (both sides, your prompts, or the agent's replies), newest first, with a snippet each, the focused session's matching messages, and its preview. Further typing keeps searching messages |
| Search sessions... | `Down` / `Up` | Moves the focus through message search results |
| Search sessions... | `Enter` | Opens the focused message search result |
| Search sessions... | `Esc` | Clears the text, returns to **Title**, and shows the whole board |
| Search sessions..., **Title** | click | Returns from message results to the board filtered by title. The control is shown only while the query is not empty |
| Result row | double click | Opens the session |
| Focused result, `Matching messages` | click | Folds or unfolds the matching messages under the result |
| Matching message row | click | Scrolls the preview to that message with the searched words highlighted |
| Focused result, `Show more matches` | click | Loads the next batch of matching messages for that session |

:::

::: details Prompt bar and chat

| Where | Gesture | Result |
|---|---|---|
| Prompt bar Kanban button (left of the input) | click | Opens a menu for the current lane. Disabled while the session runs |
| Status dot in the workspace toolbar | hover | Tooltip with the lane or alert label. Needs the session workspace |
| **Scratch files** button in the workspace toolbar | click | Opens a menu of the scratch files of the shown session and its handoff parents, grouped per session; a file row opens the file in a window |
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

- **Session workspace** ([`@lukstei/dsh-client-session-tabs`](/guide/dsh-client-session-tabs), optional): one session in a left-aligned, capped-width workspace with the status dot in its toolbar; a session you open by hand keeps a row with a close button until you close it. Marking a session done or putting it on hold removes its row, and if it is on screen, the next listed session takes its place. Without it, clicks just open the session.
- **Favicon badge** ([`@lukstei/dsh-client-favicon`](/guide/dsh-client-favicon-notify), optional): shows the number of sessions in Review in the tab icon.
- **App badge** ([`@lukstei/dsh-client-notify`](/guide/dsh-client-favicon-notify), optional): shows the count of sessions whose last turn finished in the last 30 minutes, so a long run still counts when it lands.
- **Session search** (`sessionSearch` with a backend such as `session-search-sqlite`, plus `sessionQuery` and remote access): needed for message-text search. Without it the board and the title filter still work.

## Good to know

- Only sessions started from Kanban or enabled with `/kanban` appear. Other sessions are not shown.
- When a subagent needs an approval or an answer, its parent session's dot turns red and the card moves to Review. With nested subagents, the ones in between turn red too. Open the subagent to answer it.
- Workspaces keep the order of the normal sidebar (drag them there to change it) and never move with activity. Inside a workspace, list order is alerts first, then running, then the start of the newest turn. A running session does not move while it works; asking it something new (or a scheduled turn starting) is what moves it. The time shown on a row is that turn start.
- While the Kanban sidebar is open, the native **New Session** button and `Cmd/Ctrl+N` start a Kanban task instead of an unmanaged session (unless you are already viewing an empty Kanban session). Calls that specify a workspace or options keep the native behavior.
- When the Kanban sidebar is open and you open or resume the app after 12 hours or more without using it, the Kanban board opens instead of restoring the last session. A shorter break restores the session as usual.
- Done cards disappear from the board seven days after they were marked done unless pinned. The session is not deleted. Sending a message to a session clears its done, hold and review state.
- A handoff chain shows its latest session; `N older` opens the rest (a title filter opens every chain). A chain with at least one card in Done holds every member, including sessions older than seven days, sessions in other lanes (labelled with the lane; they also stay there) and sessions that are not on the board (labelled `Not on board`, including ones you removed). Cards that are not on the board open on click but cannot be dragged.
- The Done lane shows only its 30 topmost entries (pinned first, then newest), where a handoff chain is one entry and is never cut. The lane count and a `Showing N of M` note count Done sessions, and the title filter and message search still cover every Done session.
- Moving a card does not send a prompt, except a prepared To Do card dropped on Active, which sends its prompt; a held card only comes off hold.
- The search preview shares the session's reading position: after jumping to a match, opening the session lands there.
- Search covers only what you typed and what the agent wrote back. Injected context, scheduled and agent-to-agent messages, tool calls and reasoning are not searched.
- After a plugin update, closed sessions can be missing from the board for a moment while their status is worked out again. This happens once.
- Message search stays on the loading screen while the session index is building. If the index stops with incomplete coverage, Kanban shows a notice and withholds results.
- If an individual session's index is incomplete, its coverage notice remains visible when you fold **Matching messages**.
- Your search is kept while the page is open. Opening a result and coming back to the board brings the same results back with the same session focused, the same **Title / Messages / User / Assistant** choice and the list at the same scroll position; clearing the search or reloading the page starts fresh, and typing a new search starts the list at the top.
- Model Experience: the agent only gets a `kanban_add_link` tool (in Kanban sessions) to save links. Its schema and a short instruction text add a few hundred characters of context. Nothing else is added.

## AGENTS.md addition

None needed. The guidance for `kanban_add_link` is part of the tool description; change it with `linkTool.instructions` (see [Settings you might change](#settings-you-might-change)) instead of adding lines to `AGENTS.md`.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-kanban
```
