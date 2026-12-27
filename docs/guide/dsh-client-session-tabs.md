---
title: Session workspace
description: One session in a left-aligned, capped-width workspace, with files, reviews and related sessions stacked on top or beside it.
---

# Session workspace

> One session in a left-aligned, capped-width workspace, with files, reviews and related sessions stacked on top or beside it.

[`@lukstei/dsh-client-session-tabs`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-session-tabs#readme)

<DemoFrame scene="dsh-client-session-tabs" />

## What it does

- Shows one conversation in a left-aligned, capped-width workspace with a toolbar row above it: status dot, workspace and title with plugin buttons beside it, subagents, background jobs, plugin actions. The frame caps at 1385px and is left aligned in the available space, with a right hairline matching the app's sidebar and header borders and the unused space right of it on the sidebar's light gray fill. Inside it the conversation pane fills the room left of the side panel, so the 860px transcript and 892px composer card center together with comfortable gutters while the side panel stays bound to the frame's right side.
- Draws the cards plugins register in a side panel beside the conversation: on a wide window the panel has its own column, so the transcript and the composer keep their room; on a narrow one the same card is a pop-up over the conversation that takes no room from it. One toolbar button, shown pressed while the card is visible, turns it on and off.
- Reports the session's background tool calls in the toolbar: a layers pill shows and lists live jobs only once they have been running for at least half a second, so short commands never flicker it, and its menu lists settled jobs at once with their state, command, kind, elapsed time and progress.
- Opens a Markdown file, image, text file, review or related session as a window stacked over that conversation, with the composer still docked below — or, when at least 700px of free space remains right of the frame border, as a column beside the frame while the host conversation keeps its transcript and composer.
- Lets a regular session window take over the workspace: one click closes the current session and its windows and shows that window's session as the root.
- Keeps each session's windows: switch away and back, or reload the page, and your diff or file is still open. Closing the browser tab forgets them.
- Follows the Kanban sidebar as the session list. A session you open by hand stays listed with a close button until you close it or mark it done or on hold, also after you switch to another one.
- Opens `dsh://sessions/<id>` links in rendered Markdown, and tells agents to write session references that way.
- Remembers the shown session across reloads and can hand the same session to the normal single-session view (**Open this session in the native view**, then **Back to sessions**).

## How to use

1. Click a session in the Kanban sidebar, the board, or a search. It fills the main view.
2. Click a file link, session link, review card, or subagent in the conversation. It opens as a window with a title bar (`Subagent`, `Session`, `File`, `Review`, or `Overlay`).
3. Clicking another link in the conversation replaces the open windows; only a link clicked inside a window stacks more. A session window shows the same title as the toolbar (status dot, workspace, title and its buttons). Click **×** on a title bar to close that window and everything above it, or press `Esc` to close the top one. Click the maximize button before **×** on a regular session window to close the current session and its windows and show that session as the root. **New Session** stays in the workspace: it shows the current workspace's empty session, with anything you already typed there.
4. To look into a finished session, open it from the sidebar or the board. Its row and the toolbar show **×** in place of the status dot. Click it when you are done: the next listed session shows, or the board when none is left.
5. With [Kanban](/guide/dsh-client-kanban), running sessions open on their own, and a session that leaves the board hands the view to the next listed one.
6. On a wide window the side panel is on unless you turn it off, and that choice is remembered. On a narrow one it stays hidden until you open it, and it closes again on `Esc`, a press outside it, or when focus leaves it. The button is the same in both cases, at the right end of the toolbar: it stays pressed while the panel is visible. A window stacked over the conversation hides the panel until you close the window; when the window moves into its side column, the panel stays visible beside the host conversation if it is on.

## Controls & gestures

::: details Workspace

| Where | Gesture | Result |
|---|---|---|
| Kanban sidebar row | click | Show that session in the workspace |
| Kanban sidebar row or toolbar (not live) | click **×** in the dot's place | Close the session; the next listed one shows if it was on screen |
| Kanban sidebar row | `⌘` (Mac) or `Ctrl` + up/down arrow | Show the next or previous row while a session is on screen |
| **Open this session in the native view** | click | Show the session in the normal single-session view. **Back to sessions** returns to the workspace |
| Session or file link in the conversation, with a window open | click | Replace the open windows with the linked one |
| Session link in a window | click | Stack the linked session over the current one |
| Jobs pill (`1 job`, `2/3 jobs`) | click | Open the menu of the session's running and finished jobs |
| Jobs pill → job row | click | Show the session in the native view, where the Background jobs panel expands that job's output and offers Stop |
| Session title (toolbar and every window title bar) | click | Copy the session name. A copy glyph appears on hover and turns into a check while copied |
| Session title | hover or keyboard focus | Highlight the title and reveal its copy glyph, the same surface the Git review card's commit message gets |
| Session title (toolbar and every window title bar) | hover or keyboard focus | Reveal the short session id right after the title |
| Short session id (revealed) | click | Copy the full session id. Its tooltip reads **Copy session ID**. In the toolbar it is hidden when the toolbar is narrow |
| Side-panel button (right end of the toolbar before the native-view button) | click | Turn the side panel on or off; the button stays pressed while the panel is visible. On a wide window the choice is remembered across reloads, on a narrow one it opens the pop-up over the conversation. It appears only while a plugin has registered a panel section |
| Side panel pop-up (narrow window) | focus leaves the card | Close the card. `Esc` and a press outside it close it too, and the toolbar button unpresses with it |
| Floating side panel (narrow window) | key `Esc` | Close the card. This press does not count towards `Esc Esc` (stop the turn), and an open dialog takes it first |
| Floating side panel (narrow window) | click outside the card | Close the card. A press on the panel button is its own toggle, so it does not close and reopen the card |

:::

::: details Windows

| Where | Gesture | Result |
|---|---|---|
| Title bar buttons (parent, session link) | click | Close the windows above that title, then open the target. From the toolbar this replaces the whole stack; from the top window it stacks |
| Regular session window title bar (before **×**) | click | Close the current root session and all its windows, then show this window's session as the new root. The old session stays in the session list without its window stack. Not shown on subagent, file or plugin windows |
| Window title bar (covered) | click **×** | Close that window and every window stacked above it |
| Workspace with a window | key `Esc` | Close the top window. This press does not count towards `Esc Esc` (stop the turn), and an open dialog takes it first |
| Composer | submit a message | File and review windows close when you send or queue a message while they are stacked in the pane; in the side column they stay open |
| Rendered Markdown or code preview | select text | A floating **Quote text** button appears. Click it to add the selection to the draft with the file path, plus line numbers in the code view. |
| File window title row, every window in the stack | click the copy icon left of the path | Copy the file's full path, ready to paste into a terminal or another tool, even when the row shows it relative to the workspace. Its tooltip reads **Copy path** |
| File window title row, front window only | click the copy icon | Copy the whole file text. It is absent for images and disabled until the file has fully loaded |

Markdown files render, images show inline, other files show as code with line numbers.

:::

## Settings you might change

None needed; defaults work. See the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-session-tabs#readme) for the service other plugins use.

## Works with

- [**dsh-client-kanban**](/guide/dsh-client-kanban) (optional but expected): the session list, the status dot, and the hand-off to the next session when one leaves the board.
- [**dsh-client-review-git**](/guide/dsh-client-review-git) (optional): opens review cards as a window.
- [**dsh-session-handoff**](/guide/dsh-session-handoff) (required there): needs this plugin on the client side; a handoff lands on the new session by itself.
- Plugins with a status card: any plugin that registers a `sessionTabs.panel.section` section draws it in the side panel.
- [Session references](/guide/dsh-session-ref) uses the workspace to open a cited passage from a handoff parent in a session window.
- The web app's job controller (built in): supplies the background-jobs pill.
- Needs the web client and the workspace file service for file windows.

## Good to know

- One host conversation is selected at a time and sessions are switched from the Kanban sidebar, not from a tab strip. An open window covers that conversation when less than 700px of free space remains right of the frame border and moves into its own column right of the border from 700px of free space (a center column of at least 2085px with the 1385px frame); the host conversation and its composer stay visible on the left in that placement. Resizing across the threshold moves the same window stack between the two placements. The stack, file scroll position, fully loaded file contents and host draft survive the move, but the window body remounts: a partially loaded file reloads its first page and plugin-local window state (such as scroll or expanded controls) resets.
- The toolbar, conversation and docked side panel share one left-aligned frame capped at 1385px, painted on the app base surface, with a clean right border into the sidebar's light gray fill. The conversation pane fills the space left of the side panel, so the transcript and composer stay centered there and the panel stays bound to the frame's right edge; overlay window title rows and file or plugin windows follow the pane. With the side panel closed the pane takes the full frame width, so the conversation stays centered in it.
- The side panel docks at the end of the pane from 1100px of pane width and pops up over the conversation below that, where the toolbar button opens and closes it. The pop-up is drawn above the page rather than inside the pane, so it never shifts the transcript or the composer, and it is placed under the toolbar button like the app's dropdowns. A panel with nothing to show draws no card, and the toolbar button stays away until a plugin has a section registered and the pane's width is measured. The card shows the section title the plugin chose and hides a section whose body renders nothing. While a window is stacked over the conversation the card is hidden; when the window sits in the side column right of the frame border, the card stays in the frame beside the host pane. Sending a host prompt closes file and review windows only while they are stacked in the pane; in the side column they stay open.
- A window that holds a session other than the one you opened — a subagent, or any session opened in a window, such as the parent you open after a handoff — is marked in orange: tinted title bar, a warm amber `Subagent` / `Session` chip with a deep amber label, a rail down the left edge of the conversation, and the orange send button. The next message goes to that window's session, not to the one underneath. The window title stays in the normal text color, because the orange marks the area rather than the words. A subagent shown as the main view (no window) keeps only the orange send button, which is enough because the composer writes to a subagent rather than to a session you opened. A session window in the side column keeps its orange marks on that side only; the host pane on the left keeps its own tone.
- The shown session is stored in the browser, not per user or host.
- Your saved view is restored when the app starts with no other panel open. If you open another panel (for example Kanban) first, that panel stays in the main view.
- Things the workspace cannot show (changed-file reviews from the sidebar, plans, web pages, scheduled tasks, compaction summaries) switch to that session's native view and open in the right sidebar.
- The jobs pill is the first toolbar action, so it appearing and disappearing does not move the other toolbar buttons. Live jobs enter the pill and menu only after half a second, so work that finishes sooner never flickers it; settled jobs appear at once, and an announced job stays counted for a second after it settles. It shows only the session's own jobs (a subagent's jobs appear on that subagent's session), and only while it has any visible jobs; expanding output and stopping a job stay in the native view.
- The gray id after the title appears only while you hover or keyboard-focus the title, so an idle toolbar shows nothing extra and the title keeps its full width. It is the session id in short: the `session-` prefix is stripped, then only the first 8 characters are shown. Clicking it copies the whole id without that prefix, ready to paste into a `dsh://sessions/<id>` link or another tool; the rest of the id is never shown on screen.
- The right-click **Open in sidebar** and **Open in floating panel** entries on a file or link in a window also switch to that session's native view first, then open there.
- Only Markdown links (`[title](dsh://sessions/<id>)` or `<dsh://sessions/<id>>`) are clickable. A bare address, inline code, tool output and your own messages stay plain text.
- A link to a session that no longer exists shows an error message.
- Model Experience: adds one sentence to the system prompt about writing session links.

## AGENTS.md addition

None needed. The plugin already adds the session link rule to the agent's system prompt.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-session-tabs
```
