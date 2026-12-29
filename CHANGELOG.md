# Changelog

## v0.4.0-rc.2.1 - 2026-12-29

- **General**
  - Breaking: the plugins now target DSH `0.4.0-rc.2`. Upgrade DSH and the plugins together.
- **@lukstei/dsh-client-session-tabs**
  - Markdown file links in a file window now fall back to the workspace root when the path relative to the open document does not exist, so links from scratch notes to workspace files open. The document-relative path is still tried first.

## v0.4.0-rc.1.2 - 2026-12-27

- **General**
  - The README and user guide now link to Session references from the install, handoff, session workspace and cheat-sheet pages.
  - The install guide and README clarify the supported Node.js versions: 24.22.3 or newer in the 24.x line, or 26.13.1 or newer.
- **@lukstei/dsh-session-ref**
  - The guide page and package description are rewritten in plain language, with examples of phrase and sequence links, how to move between matches, and how matches in handoff parents open in a window.
- **@lukstei/dsh-yaml-workflow**
  - The README and guide clarify retry and subagent behavior: retrying a failed step or a failed parallel subagent item starts a fresh subagent from the step prompt, file outputs are checked on disk again, and a step preset is derived from the preset named in `model` or the session's preset.

## v0.4.0-rc.1.1 - 2026-12-27

- **General**
  - Breaking: the plugins now target DSH `0.4.0-rc.1`. Upgrade DSH and the plugins together.
  - Breaking: `@lukstei/dsh-sidecar` is removed. Its Sidecar card, configuration and docs page are gone, and old sidecar records stay hidden in existing sessions.
  - The user guide has a new Session references page and documents the new notification settings.
- **@lukstei/dsh-session-ref** (new)
  - Turns `dsh://ref` Markdown links into in-app search jumps: it searches the current session first and then its handoff parent chain, scrolls the match into view and highlights it.
  - A floating match bar steps through matches (`↑` or `Shift+Enter` for older, `↓` or `Enter` for newer), returns to the clicked link, or dismisses with `Esc`.
  - Links can set `?q=`, `role=user|assistant`, and an exact `session`/`seq` hint; a match in a handoff parent opens in a window when Session Tabs is installed.
- **@lukstei/dsh-client-notify**
  - New settings toggle desktop notifications and chimes independently per event (`stop`, `permission`, `question`, `error`); all default to on and update live.
  - Clicking a notification focuses DSH and switches to that session, using Session Tabs when installed.
  - On desktop, neither the banner nor the chime fires while the DSH tab is focused and visible.
- **@lukstei/dsh-client-kanban**
  - Breaking: message search now uses the `sessionSearch` service and requires `@deepseek-ai/dsh-session-search`.
  - Search matches whitespace-separated terms and quoted phrases with Unicode case folding, keeping accents significant, and highlights the provider's match spans directly.
  - Search waits while the index is building, shows "Indexing sessions…", and withholds results with a coverage notice when the index is incomplete.
  - Scratch files now work for sessions on non-local execution hosts and open with absolute paths.
  - Card notes and links are grouped at the end of the card footer.
- **@lukstei/dsh-session-handoff**
  - The parent message card is quotable: selecting its text shows the Quote text pill and the F4 hint plugin labels its sentences.
  - Old `sidecar-handoff` seed rows from the removed Sidecar plugin stay hidden in existing handed-off sessions.
- **@lukstei/dsh-util**
  - Breaking: the `./model-route`, `./text-cap` and `./sidecar/*` exports are removed.
  - New `./ref-link`, `./phrase`, `./parent-session` and `./client/quote-match` exports provide `dsh://ref` link parsing, phrase matching, handoff-parent reading and DOM quote matching.
  - Markdown quote sources may omit `data-quote-path`; quoting such a pathless card or output produces a plain text quote.
- **@lukstei/dsh-yaml-workflow**
  - Step `if` conditions support `&&` and `||`, with `&&` binding tighter; parentheses are not supported.
  - Explicit subagent model routes are checked against the provider's advertised catalog during validation and at step start.
  - Declared string outputs now use the `save_output` tool and require a continuable subagent provider.
  - Step numbering and workflow cards count only the steps reachable for the resolved arguments.
  - Retrying a failed subagent step starts a fresh subagent instead of continuing the old child; file outputs must be written or updated by the step, so a pre-existing untouched file no longer passes verification.
  - Print output is quotable with the Quote text pill and F4 hints; clicking a collapsed long output expands it, while clicking an expanded output no longer collapses it.

## v0.3.0-rc.4.2 - 2026-12-21

- **@lukstei/dsh-client-kanban**
  - A session whose subagent is running now stays in the Active lane and hides its transition menu, including nested subagents and subagents that are not currently open.
- **@lukstei/dsh-client-notify**
  - The app badge no longer counts an idle parent session while its subagent is waiting on you for an approval or an answer.
  - Notifications and active-subagent detection now follow live subagent status, so a subagent that is not currently open still keeps its parent marked as busy and suppresses a premature finished notification.
- **@lukstei/dsh-session-handoff**
  - A handoff now starts the new session with the agent preset currently selected in the source session instead of the preset it originally started with.
- **@lukstei/dsh-sidecar**
  - The session's active dot stays green while a subagent is running, including nested subagents and subagents that are not currently open.
- **@lukstei/dsh-util**
  - `activeSubagentParentIds` accepts optional live session status, which takes precedence over the session row's running flag, and now includes ancestors of a running nested subagent.

## v0.3.0-rc.4.1 - 2026-12-20

- **General**
  - Breaking: the plugins now target DSH `0.3.0-rc.4`. Upgrade DSH and the plugins together.
  - The install guide now explains DSH version compatibility and how plugin versions follow DSH releases.

## v0.3.0-rc.2.3 - 2026-12-19

- **@lukstei/dsh-client-kanban**
  - When the Kanban sidebar is active and you return after 12 hours or more without using the app, the board opens instead of restoring the last session. A shorter break restores the session as usual.
- **@lukstei/dsh-client-notify**
  - Notification titles now show the session title instead of the app name.
  - Approval notifications in Chrome and Edge have **Allow** and **Reject** buttons that answer the request without opening DSH.
  - Stop chimes now play a two-note chime for a finished session and a rising three-note chime when the last running session stops. Request and approval alerts use a new attention chime.
  - A stop banner replaces the previous stop banner for the same session, and approval banners stay until handled.
  - The app badge counts top-level sessions that are working and not waiting on you, including a parent while its subagents work. It no longer depends on Kanban.
  - Breaking: the `appBadge` client service and the `./client-contract` export are removed.
- **@lukstei/dsh-client-session-tabs**
  - The short session id is now shown on hover or focus in every window title bar, not only the toolbar, with the same copy control. In a narrow toolbar it stays hidden.
- **@lukstei/dsh-session-handoff**
  - The brief now separates **Earlier sessions** from the **Handed-off session**. Each earlier session keeps every user message and the replies of its last 5 work turns.
  - Each session in the brief links its scratch directory instead of listing the files in it.
  - A handoff is now allowed when any session in the chain has a work turn, even if the current session has none.
  - Long handoff chains are faster to prepare because earlier history is copied from the previous brief instead of rereading every ancestor.
- **@lukstei/dsh-sidecar**
  - Sidecar no longer records a problem that is already open, even when reworded, and only reopens a resolved problem when the evidence shows it happened again.
- **@lukstei/dsh-util**
  - Breaking: `capText` moved from `./sidecar/state` to the new `./text-cap` export.
  - New `./decisions` and `./jev-decisions` exports provide typed decision-model questions, response validation and a Jev/OpenRouter provider.
  - Adds `assertLosslessJson` to `./json`, the `session-title-record` hack for appending provider-sourced session titles, and `Path` as a file-path key in tool argument slots.
  - Sidecar state omits cleared pending fields instead of storing `undefined`, keeping folded state losslessly JSON-serializable.
- **@lukstei/dsh-yaml-workflow**
  - The Queued card now has a **Discard** button that cancels the queued `/wf` before it starts, like `/wf-abort`.
  - The `review` example now defaults to reviewing commits since the most recent review across the current and parent sessions, asks the brief to link relevant documents, and suggests concise comment phrasing. The `bullshit` example is renamed to `bs`.

## v0.3.0-rc.2.2 - 2026-12-17

- **General**
  - The README and the user guide home page now show a screenshot of the Sidecar card in the session workspace.
- **@lukstei/dsh-sidecar**
  - The Sidecar guide page now includes a screenshot of the card.

## v0.3.0-rc.2.1 - 2026-12-17

- **General**
  - The floating **Quote** button is now labelled **Quote text** and styled like DSH's own selection pill, in every plugin that offers it.
- **@lukstei/dsh-client-session-tabs**
  - The session workspace is now left-aligned with a capped width (1385px) instead of full width. The side panel stays bound to the right edge of that frame.
  - With at least 700px of free space right of the frame, files, reviews and related sessions open as a column beside the conversation. The conversation and composer stay visible, and the side panel stays on if it was on. On narrower windows they still stack over the conversation.
  - Clicking another link in the conversation replaces the open windows. Only a link clicked inside a window stacks more.
  - A regular session window has a new maximize button before **×**. It closes the current session and its windows and shows that session as the root.
  - Sending a message closes stacked file and review windows, but not windows in the side column.
- **@lukstei/dsh-client-kanban**
  - New search mode: the search box filters the board by session title as you type. **Title** is the default, and **Messages**, **User** and **Assistant** switch to the message search. `Esc` clears the text and returns to **Title**.
  - Handed-off sessions show as one chain in the Done lane: the latest session on top, `N older` opens the rest. A chain counts as one entry toward the Done lane's 30-entry limit and is never cut.
  - Fixes and polish to the board's handling of handoff chains: members that sit in other lanes or are not on the board are labelled and open on click, but cannot be dragged.
- **@lukstei/dsh-session-handoff**
  - The old session's message box is disabled after a handoff and reads "Handed off, continue in the new session". It is a lock in the web UI only; other means of prompting the session still work, and a fork continues it.
  - A successful `/handoff` command row is now a clickable card that opens the new session in a window.
  - The new session shows the parent session's last agent message at the top of its transcript as a labelled, display-only card. It is never sent to the model.
  - The handoff instruction in the new session appears as a separate collapsed card instead of a user message.
  - If the first turn of the new session fails with a retryable error such as a timeout or rate limit, the Send button no longer switches to **Continue**. Send a message to retry.
- **@lukstei/dsh-sidecar**
  - When your request names a ticket or issue ID, the goal, and the session title taken from it, starts with that ID.
  - **Show earlier** lists entries, earlier goals and resolved problems in the order they happened. Each row shows a small pill with its age.
  - Sidecar never replaces a session title set by you or another tool (manual renames, handoffs, forks, scheduled tasks, workflows).
- **@lukstei/dsh-yaml-workflow**
  - `/wf` while the agent is busy now validates right away, shows a **Queued** card and starts the run when the current turn finishes. `/wf-abort` or Stop cancels a queued workflow before it starts. A failed queued start shows its error on the card.
  - A second `/wf` is rejected while one is already validating or queued.
  - A queued `/wf` runs the document as validated when you submitted it. Editing the YAML while it is queued has no effect.
- **@lukstei/dsh-util**
  - New client hack `link-context-menu` lets a plugin keep the browser's own right-click menu on web links instead of DSH's menu.

## v0.3.0-rc.1.1 - 2026-12-15

- **General**
  - Breaking: `@lukstei/dsh-yaml-workflow` stores runs in a new format, see its entry below.
  - Packages no longer ship a `ladle` script; the stories are not part of the published packages.
- **@lukstei/dsh-yaml-workflow**
  - Breaking: only one workflow can be active per session. `/wf` is rejected with an error while a workflow is running or paused, so resume or discard it first. The queue of pending requests is gone, and a request no longer returns "Workflow queued".
  - Breaking: a discarded (aborted) run is final. `/wf-resume` rejects it with "Workflow was discarded and cannot be resumed", and old runs that were stored as aborted with an error no longer offer **Retry**.
  - Breaking: runs are recorded in a new session format. A workflow that was running or paused in a session started with an earlier version is not picked up.
  - Long print output starts collapsed to about five lines. Click the output or **Show more** to expand it and **Show less** to collapse it again.
  - Retrying a failed or interrupted step keeps the string and list outputs it had already recorded; file outputs are checked on disk again.
  - The shipped `bullshit` example reads the parent session with tools that work without the search index and answers in a shorter report. The `review` example is rewritten.
- **@lukstei/dsh-session-handoff**
  - A handoff now carries over the tools you approved once in the source session, so the new session does not ask for them again. Forks and subagents still ask. The record is hidden in the chat.
  - The new session is told to treat the whole handoff chain as one session.
  - The client now also needs `@deepseek-ai/dsh-client-ui-chat`.
  - The ↑ parent button always sits first in front of the session title, ahead of the Kanban links.
- **@lukstei/dsh-client-kanban**
  - The link icon moved from after the session title to before it, right after the handoff ↑ parent button.
  - Fixes saving the board status of sessions that were never opened.
- **@lukstei/dsh-client-review-git**
  - The review window shows the repository, branch, short hash and subject in its title bar instead of a header row inside the pane.
  - `git_review_present` rejects the GitButler workspace merge commit (`HEAD` in a workspace) with an error that points at the commit SHA from `but --json status`, instead of presenting it.
- **@lukstei/dsh-client-session-tabs**
  - The breadcrumb slash between workspace, parent and title is drawn instead of using a text glyph, so it sits centred in any font.
  - The pulled-back breadcrumb button is no longer clipped on its left edge.
  - The background-jobs pill and menu list a live job only after it has run for half a second; settled jobs appear at once. Short commands no longer show up in an open menu.
- **@lukstei/dsh-sidecar**
  - Hover or keyboard-focus a row under **Next steps** to highlight the passage of the agent's answer it was taken from in the transcript. Nothing scrolls, and the highlight clears when the pointer or focus leaves.
  - Next steps now quote the passage that carries the step's detail, and each optional decision becomes its own optional step.
  - **Show earlier** now also holds earlier goals and resolved problems; the separate **Past goals** and **N resolved problems** toggles are gone.
  - The Timeline options button sits in the title row of the native Session panel too. When two or more reorderable sections are shown, DSH can hide it while the title row is hovered.
- **@lukstei/dsh-log**
  - File outputs rotate by size: `maxSize` (default 10 MiB, `0` turns it off) and `maxFiles` (default 5 backups, kept as `<file>.1` to `<file>.5`).
- **@lukstei/dsh-util**
  - New `approvals` and `approval-record` exports for the once-per-tool approval record that handoff carries over.

## v0.2.3-alpha.4.2 - 2026-12-13

- **General**
  - Breaking: `@lukstei/dsh-client-review-git` now needs `@lukstei/dsh-client-session-tabs` to open a review. See its entry below.
- **@lukstei/dsh-sidecar** (new)
  - Keeps a **Timeline** and a **Turn** card per session, written by a cheap model you choose: the session goal and its refinements, open and resolved problems, commits the agent presented, the current request and its outcome, and next steps.
  - Sends nothing until you set a `model` (any `provider/model` except ACP providers). `exclude` keeps providers, models or workspaces out. Sets the session title from your first goal unless you set `sessionTitle: false`.
  - Click a row to jump to its source turn, open a presented commit in the Git review window, or quote a next step into your reply. An options menu in the **Timeline** title row hides kinds of entries, for example **Commits**.
  - Shows in the side panel of the session workspace, or in DSH's own Session panel without it. A handed-off session starts with the old session's card.
- **@lukstei/dsh-client-session-tabs**
  - New side panel beside the conversation for cards that plugins register, such as the Sidecar card. It has its own column on wide windows and is a pop-up on narrow ones. A toolbar button turns it on and off. `Esc`, a press outside it, or leaving it closes the pop-up.
  - Click the session title to copy the session name. Hover or focus it to see the short session id and click that to copy the full id.
  - The file window's copy button now copies the full path even when the row shows a workspace-relative one.
  - Open windows now survive a page reload. Closing the browser tab still forgets them.
  - The background-jobs pill counts only jobs that ran for at least half a second, so short commands no longer make it flicker.
  - The **Show git review** toolbar button is gone, together with the review plugin's change below.
- **@lukstei/dsh-client-review-git**
  - Breaking: the plugin now reviews only commits the agent presents with `git_review_present`. The Workspace Review sidebar tab, the branch, staged and unstaged scopes, and the repository, scope and commit menus are removed.
  - Breaking: opening a review needs `@lukstei/dsh-client-session-tabs`. A card opens the commit's diff as a window over the session. Without it the card is shown and can be copied but not opened.
  - The review card shows the commit message, short hash and branch, and each of them copies on click or with `Enter` or `Space`.
  - Expanded files, scroll position and line wrapping are remembered per session for 24 hours.
  - A relative repository path resolves from the working directory of the agent that presented the commit, so subagent commits open correctly.
- **@lukstei/dsh-client-hint-quote**
  - Breaking: the hint key is now `F4` instead of `F3`.
  - Labels are placed more accurately on file previews and review diffs.
- **@lukstei/dsh-client-kanban**
  - The search has an **All / User / Assistant** control to search both sides, only your prompts, or only the agent's replies. The choice is kept when you return to the board and cleared with `Esc`.
  - When a subagent needs an approval or an answer, its parent session's dot turns red and the card moves to Review. Intermediate subagents in a nest turn red too.
- **@lukstei/dsh-client-favicon-notify**
  - Approvals and questions from subagents now notify and count in the badge. A subagent that merely finishes stays quiet.
  - The app badge is cleared at startup, so a count from the previous run no longer sticks.
- **@lukstei/dsh-schedule-script**
  - Breaking: scheduled scripts now run through the same shell and sandbox as the agent's commands, instead of as an unsandboxed process. In a full-access session they stay unrestricted.
  - Environment variables with `KEY`, `PASSWORD`, `SECRET` or `TOKEN` in their name are no longer passed to scripts.
  - Scripts need a writable temp directory, so they fail in a read-only session. They need a bash shell (macOS or Linux); Windows is not supported.
- **@lukstei/dsh-yaml-workflow**
  - Subagents now start without your global `AGENTS.md` and without skills. Keep them for a step with `subagent: { model: ..., with: [agents-md, skills] }`, or for every step with the `subagentWith` setting.
  - Breaking: a subagent step object takes only `provider`, `model` and `with`. The separate `llmProvider`, `preset` and `thinking` keys are gone: put a preset (`@preset/...`), provider and reasoning effort (`:thinking`) into `model`.
  - A run interrupted by a restart is now recovered as paused at its current step and can be resumed or discarded. An interrupted subagent wave is dispatched again on resume.
- **@lukstei/dsh-session-handoff**
  - The new session starts with the old session's Sidecar card when the Sidecar plugin is installed. Commit cards copied from the old session stay at the turn they were presented on.
- **@lukstei/dsh-scratch-dir**
  - Session ids that are not a single path segment are rejected, so the scratch folder can never resolve outside `.agents/scratch`.

## v0.2.3-alpha.4.1 - 2026-12-09

- **General**
  - Breaking: the plugins now target DSH `0.2.3-alpha.4`. Upgrade DSH and the plugins together.
  - Breaking: `@lukstei/dsh-client-split-view` is replaced by `@lukstei/dsh-client-session-tabs`. Remove the old plugin and install the new one. There are no side-by-side panes any more.
  - Breaking: `@lukstei/dsh-client-pwa` is removed without a replacement. Installing DSH as a web app relies on DSH's built-in PWA support. Its login through a trusted reverse proxy (header and IP checks) is gone.
  - Breaking: `@lukstei/dsh-debug` is no longer published.
  - DSH requires Node 24.22.3 or a newer 24.x, or Node 26.13.1 or newer. The install guide says so.
- **@lukstei/dsh-client-session-tabs** (new, replaces `dsh-client-split-view`)
  - Shows one session at full width with a toolbar above it holding the session title, a subagent menu and other plugins' actions.
  - Files, images, related sessions and reviews open as windows stacked over the session. Each window has its own title bar, and `Esc` closes the top one. Windows are kept per session.
  - The toolbar shows a background-jobs pill with a menu of live and finished jobs.
  - A session you open by hand keeps a row in the Kanban sidebar with a close button.
  - **Back to sessions** returns from the native view.
- **@lukstei/dsh-client-hint-quote** (new)
  - Press `F3` to label every sentence of the agent's replies on screen, and every line of file previews and review diffs. Typing a label quotes it into the composer. `Tab` switches between sentence and paragraph targets.
  - Selecting agent text shows a Quote button. Quotes from files and diffs carry the path and line numbers.
- **@lukstei/dsh-client-kanban**
  - Works with the session workspace: sidebar clicks open a session at full width, and the toolbar shows its status dot.
  - Sessions in the sidebar are ordered by the start of their newest turn, so a running session no longer jumps around. Workspaces follow the order of the normal sidebar.
  - A session you opened by hand stays listed with a close button. Marking a session Done or On Hold closes it and shows the next listed one.
  - New **Scratch files** button in the session toolbar. It lists the scratch files of the shown session and of the sessions it was handed off from, and opens a file as a window.
  - The link icon also appears after the session title. A session link opens in a window over the session.
  - Search covers only your prompts and the agent's replies. Matching messages are listed under the focused result, and clicking one scrolls the preview to it and highlights the searched words. The search and the focused result are kept when you come back to the board.
  - The Done lane shows its 30 topmost cards, with a `Showing 30 of N` note, so a long Done history stays fast.
  - Sessions that lost their status after an update are filled in once, so they reappear on the board.
  - The transition dropdown lists only lane moves. A held To Do card dropped on Active comes off hold without sending a prompt.
  - New Session uses the first workspace instead of the most recently used one when no workspace is selected.
- **@lukstei/dsh-client-review-git**
  - The agent posts one review card per commit. The card shows the commit message and branch, copies either one on click, and opens that commit with its branch's commits still in the **Commit** menu.
  - Reviews open as windows over the session, and the toolbar has a **Show git review** button.
  - Diffs are numbered with the file's own lines. Quoted lines carry the file's line numbers.
  - When GitButler is detected, its internal refs and the target branch are hidden from the branch list. No branch name is hardcoded.
  - Hardening: git calls ignore repository-configured fsmonitor, hooks, pager and external protocols, and the unstaged view compares file contents without running repository-configured filters. A file that a clean filter or `autocrlf` would normalise can show as changed.
- **@lukstei/dsh-session-handoff**
  - The new session opens in place of the old one, and your unsent composer text moves over.
  - The new session is numbered like a fork (`Fix search` becomes `Fix search (1)`) and the old one keeps its title. New config field `titleMaxBytes` (default 80) sets the title size limit.
  - An up-arrow button before the new session's title opens the session it was handed off from, as a window.
  - Git review cards of the old session appear again in the new one, and the brief lists the commits that were presented.
  - If a handoff fails after the new session was created, that session is archived and your current session is unchanged.
- **@lukstei/dsh-yaml-workflow**
  - A failed step now pauses the workflow instead of continuing. Failures are a prompt turn that ends in an error, hits the output limit or is blocked, a subagent that ends with an error, a token limit or a refusal, and declared outputs that are still missing after the retries.
  - The composer button reads **Retry** after a failure. `/wf-resume` retries the failed step, and finished steps and finished subagents are kept. A failed subagent continues in its own session when its provider allows it.
  - Discarding a run clears its failure and the Retry button.
  - New config `modelShortcuts` maps short names to `<llmProvider>/<model>[:thinking]`, so a step can write `subagent: "fast"`.
  - Subagents are told not to send interim messages. Their final reply is the result.
- **@lukstei/dsh-client-notify**
  - The app badge counts sessions whose last turn finished in the last 30 minutes.
  - The service worker script is served without login.
- **@lukstei/dsh-client-favicon**
  - The favicon badge follows the session status service of DSH.
- **@lukstei/dsh-schedule-script**
  - The scheduling tools appear from the model step after the skill loads, not only on the next turn.
- **@lukstei/util-review-ui**
  - Quotes from Markdown, code and diff views now carry the path and the file's line numbers, and paths inside the session folder are shown relative to it.

## v0.2.2-rc.5.21 - 2026-12-05

- **@lukstei/dsh-client-kanban**
  - A session link in a card's or row's link list opens that session. With Split View, the card's session opens first and the linked session appears as an overlay on its pane.
- **@lukstei/dsh-client-review-git**
  - The review toolbar is reorganized. Repository, branch, commit and baseline sit on one line separated by `/` and `·`, the baseline is labelled **vs**, and the refresh button sits at the end of the toolbar.
  - Review cards can open any repository the agent presents, not only the ones listed in the sidebar.
- **@lukstei/dsh-client-split-view**
  - Session links (`dsh://sessions/<id>`) in rendered Markdown open the session as an overlay on the pane. Bare addresses and code stay plain text.
  - The agent is told to write session references as these links.
  - Overlay tabs show a badge: **Session**, **Subagent** or **File**, or a label such as **Artifact** or **Review**.
  - A back button returns one overlay level. The close button closes the whole stack when overlays are stacked.
  - File links with a line range (`#L12-L34` or `:12-34`) highlight the whole range in the preview.

## v0.2.2-rc.5.20 - 2026-12-04

- **@lukstei/dsh-session-handoff**
  - The brief keeps every user message, not only the first one in each turn. Older turns list their user messages without the reply. Turns with no user message are still counted as omitted.
  - Replies, failures and scratch file names stay capped at the newest entries, so the brief grows with the number of messages you sent.
  - The goal section is titled **Original goal**.

## v0.2.2-rc.5.19 - 2026-12-02

- **@lukstei/dsh-client-review-git**
  - Quotes added to the composer start on a new line when there is text before them.
- **@lukstei/dsh-client-split-view**
  - Clicking a local file link inside a Markdown file or a session overlay opens that file on top of it. **×** or `Esc` goes back one level. Relative links resolve against the open document's folder.
  - Links with a line (`#L...` or `:line`) scroll a code preview to that line.
  - Sending a message closes the file and review overlays on that pane, including stacked ones. Session overlays stay open.
  - Quotes added to the composer start on a new line when there is text before them.
- **@lukstei/dsh-debug**
  - The `/copy-transcript` and `/copy-session-id` cards match the chat's command rows: command name, status line and copy button.
- **@lukstei/dsh-session-handoff**
  - The Kanban link back to the source session reads `Resumed from session <first 8 characters of the id> (Handoff at <date and time>)`.
  - Over several handoffs, the direct parent is listed first, then its parent, and so on.
- **General**
  - The Git review and scratch directory guide pages say which line to add to `AGENTS.md`.

## v0.2.2-rc.5.18 - 2026-11-30

- **@lukstei/dsh-client-review-git**
  - The quote button appears next to the selected text when the file view is scrolled.
- **@lukstei/dsh-client-split-view**
  - Quotes from Markdown files no longer include a line range. Code quotes keep it.
  - The quote button appears next to the selected text when the file pane is scrolled.
- **@lukstei/dsh-debug**
  - Breaking: `/copy-transcript` and `/copy-session-id` no longer copy on their own. Each opens a card in the chat with a **Copy transcript** or **Copy session ID** button. Copying works wherever the browser allows clipboard writes, not only on macOS.
  - Breaking: the programmatic `copy` option is removed.
  - The transcript is read from the session's event log, not the in-memory snapshot. An empty session shows "Session contains no events to copy" on the card.
- **@lukstei/dsh-session-handoff**
  - The brief lists the top-level files in each session's scratch directory under **Scratch files**, so deliverables mentioned only in chat carry forward. Hidden files and `HANDOFF.md` are skipped. This replaces the Artifacts section.
  - Each turn, message and failure in the brief shows its event sequence number. The brief tells the agent how to read cut-off context with the session event tools.
  - The last turn and the four before it quote every message you sent, not only the first.
  - Session ids are shown in full, including in the title of an untitled handoff.
  - Long tool errors keep both their start and their end.
  - A partly typed `/handoff` in the composer no longer carries over into the new session's composer.

## v0.2.2-rc.5.17 - 2026-11-29

- **@lukstei/dsh-client-kanban**
  - Board search covers up to 50 sessions, ordered newest first.
  - Focusing a search result loads its matching messages in the preview, five at a time, with a **Show more matches** button. Each matching message expands to its full excerpt.
  - Search is optional. Without the search services the search box is hidden and the board still works.
  - The preview shows the chat view of the session.
  - While the Kanban sidebar is open, the native **New Session** button and `Cmd/Ctrl+N` start a Kanban task in the current workspace. If you are already on an empty Kanban session, nothing new starts. Calls that pass a workspace or options keep the native behaviour.
- **@lukstei/dsh-session-handoff**
  - After a handoff, unsent composer text, `@` mentions and quotes move into the new session's composer.
  - File and image attachments do not carry over. The new session shows an info notice when the source draft had any.
  - The new agent replies with a short Markdown summary of **Goal**, **State** and **Next**, instead of three plain lines.
  - The plugin also requires the conversation, command UI and model selection services. Without them it stays pending.

## v0.2.2-rc.5.16 - 2026-11-28

- **@lukstei/dsh-client-split-view**
  - Pressing Escape in a maximized pane restores the split.
- **@lukstei/dsh-session-handoff**
  - The context ring follows live token usage for ACP agent sessions while a turn runs, instead of reading it once after the turn ends.
  - The ring picks up ACP usage again after the ACP connection reconnects.
  - Reopening an idle session shows the prompt cache as cold straight away, based on the time of its last prompt.
  - The ring no longer shows the previous session's usage or limits while you switch sessions.
- **General**
  - Adds a user guide site with one page per plugin, with embedded demos where available.
  - Each package README opens with a short end user guide section that links to its guide page.

## v0.2.2-rc.5.15 - 2026-11-28

- **@lukstei/dsh-session-handoff**
  - The plugin no longer requires the web server service, so it loads in shells that do not provide one.
  - The handoff ring falls back to the built-in limits when its configuration is not injected, such as after a hot reload, instead of failing.
  - The ring keeps the built-in limits when its model lookup fails, for example for subagent sessions.
- **@lukstei/dsh-yaml-workflow**
  - Ships three example workflows in `examples/`: `review` (unified code review with an optional gate and either fixes or proposed PR comments), `socratic` (a context-free review that asks up to six questions) and `write` (technical prose drafting with substance and style audits).
- **General**
  - The README lists the example workflows, the command for each and what it does.

## v0.2.2-rc.5.14 - 2026-11-28

- **General**
  - The README is reworked around installing with `dsh plugin add`. Each package ships a default `cordis.patch.yml`, so installing mounts it with working defaults. Add entries to your profile's `cordis.patch.yml` only to override config. The per-package install sections now show the same `dsh plugin add` step.
  - The README explains plugin versioning. Plugin versions follow `<dsh-version>.<n>`, so `0.2.2-rc.5.1` targets DSH `0.2.2-rc.5`. Upgrade DSH and the plugins together across DSH releases. Mixing versions across releases is not supported.
  - The PWA example for localhost no longer needs a `cordis.patch.yml` entry after install.

## v0.2.2-rc.5.13 - 2026-11-28

- **@lukstei/dsh-client-kanban**
  - Breaking: the link tool settings are nested under `linkTool`. Replace `kanban_add_link_tool_enabled` with `linkTool.enabled` and `kanban_add_link_tool_instructions` with `linkTool.instructions` in your profile's `cordis.patch.yml`.
- **General**
  - The README adds a Philosophy section describing the plugins' design goals and how breaking changes are handled.

## v0.2.2-rc.5.12 - 2026-11-28

- **@lukstei/dsh-client-pwa**
  - Breaking: the shipped default no longer turns on trusted reverse-proxy login. Installing DSH as an app on `localhost` keeps normal token login. If you relied on the old default, set the `auth` options (`userHeader`, `trustedCidrs`, `authRoutes`, `loginRedirectPath`) in your profile's `cordis.patch.yml`.
- **@lukstei/dsh-session-handoff**
  - The ring's warning thresholds can be set for all models, per provider, or per provider and model. The most specific setting wins for each value. Unset values keep the built-in bars: 100k and 150k tokens with a warm cache, 70k and 100k with a cold one.
  - The idle time after which the prompt cache counts as cold can also be set.
  - The ring reads the session's current model after each turn, so switching models applies that model's thresholds. The 60% and 80% window-share caps still apply.
- **General**
  - The README is reorganized into a starter setup, workspace features, standalone utilities and the plugin catalog. It adds a mobile screenshot.

## v0.2.2-rc.5.11 - 2026-11-27

- **@lukstei/dsh-session-handoff**
  - The brief quotes the last turn in full, up to 20,000 characters, so the most recent exchange carries over intact. The four turns before it keep the shorter quotes.
  - The last turn keeps every message you sent in it, not just the first. Earlier turns still keep only their first message.
  - Each turn labels its messages **User** and **Assistant**, so an unanswered message is no longer mistaken for a reply. A turn without a reply says so.
  - Where text is cut, the brief states how many characters were left out instead of showing a bare ellipsis.

## v0.2.2-rc.5.10 - 2026-11-26

- **General**
  - The README now opens with what a DSH workspace gives you and a three-step quick start. It then describes each workflow, the plugin catalog and an FAQ.

## v0.2.2-rc.5.9 - 2026-11-26

- **@lukstei/dsh-session-handoff**
  - Typing a bare `/handoff` in the composer opens the same model list as `/model`. Picking a model starts the new session on that model with the brief loaded. Works across native and ACP models.
  - `/handoff <provider>/<model>` starts the new session on that model directly. The model is checked before the session is created, so a typo returns an error instead of a broken session.
  - The handoff ring is unchanged and keeps the source session's model.
  - Breaking: `/handoff <session-id>` is removed. It used to write another session's brief into the current session. Use bare `/handoff` or the ring instead.

## v0.2.2-rc.5.8 - 2026-11-26

- **@lukstei/dsh-client-kanban**
  - Workspace tab counts for running, needs-attention and in-review sessions sit inline after the workspace name instead of overlapping the tab's edge. The counts are slightly larger.
- **@lukstei/dsh-resilient-persistence**
  - Retired and removed. Sessions with corrupt logs are no longer hidden from the session list, so one corrupt log can break session listing again. Remove the package from any profile that lists it.
- **@lukstei/dsh-session-handoff**
  - Handing off a session that was itself handed off now carries the earlier history into the brief. The brief lists the chain of session ids and merges the turns, failures and file paths of every earlier session, oldest first.
  - Briefs stay a bounded size however long the chain gets. Only the newest turns, failures and file paths are kept in full, and the rest are counted as omitted.
  - The handoff button is disabled while a turn is running or a handoff is already starting. Its tooltip says to wait for the turn to finish, and reads "Handing off…" while the handoff runs.

## v0.2.2-rc.5.7 - 2026-11-25

- **@lukstei/dsh-session-handoff**
  - Fixes the published package missing its server-side entry point. `dist/index.js` is now built and shipped, so the plugin's server half loads after install.

## v0.2.2-rc.5.6 - 2026-11-25

- **@lukstei/dsh-client-review-git**
  - Fixes the git review view failing to load from the published package. Its shared review UI code is now bundled into the plugin.
- **General**
  - Pre-release versions are now published to npm's `latest` tag instead of `next`, so `npm install` without a version can pick up a pre-release.

## v0.2.2-rc.5.5 - 2026-11-25

- **@lukstei/dsh-client-kanban**
  - Searching the board shows a ranked list of matching sessions beside a live preview of the focused one. Arrow keys move through results, Enter opens the session, and Escape clears the search. Double-clicking a result also opens it.
  - The preview has an "Open session" button.
  - Session links can point to another DSH session (`dsh://sessions/<id>`). Opening one switches to that session in the app instead of a browser tab.
  - The session menu has a "Close pane" entry that closes the pane without changing the session's Kanban lane.
- **@lukstei/dsh-client-split-view**
  - Adds `replaceSession(oldId, newId)` to swap the session in a pane for another one in place, keeping the pane's position.
- **@lukstei/dsh-session-handoff**
  - The context ring is now a clickable gauge button. Clicking it runs `/handoff` in the session.
  - Warning thresholds are higher: yellow at 100k prompt tokens and red at 150k when the cache is warm. After 5 idle minutes they are 70k and 100k. The window-share caps still apply.
  - The handoff session keeps the source title. The source session is renamed to `<title> (Resumed)`, unless it already has that suffix.
  - The new session gets a Kanban link back to the source session, labelled "Resumed from <id>".
  - After `/handoff`, the new session takes over the source's pane in the split view instead of opening beside it. The source is marked done in Kanban.

## v0.2.2-rc.5.4 - 2026-11-23

- **@lukstei/dsh-session-handoff**
  - Adds a handoff ring beside the send button. It appears at 70k prompt tokens (yellow) and turns red at 100k. It is a display-only hint: run `/handoff` yourself.
  - After 5 idle minutes the prompt cache is cold, so the thresholds drop to 40k and 70k.
  - Both thresholds are capped at 60% and 80% of the model's context window, so small-window models warn before compaction.
  - ACP agent sessions get the ring too. Their context usage is read from the optional ACP adapter peer dependency once per finished turn. Without the adapter, only regular DSH sessions show it.
  - `/handoff` now marks the source session done in Kanban and closes its pane once the new session opens. A source that was never initialised in Kanban still loses its pane.
  - The plugin now requires the UI slots service. Without it the plugin stays pending and does not activate.

