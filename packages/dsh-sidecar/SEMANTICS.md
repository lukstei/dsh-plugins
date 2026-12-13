# Sidecar semantics

Sidecar maintains a live session overview card and, when `sessionTitle` is enabled, keeps the DSH session title aligned with the first goal. The transcript and session log provide the source material. The card displays durable timeline entries and one live turn. The [updater prompts and tool descriptions](src/update.ts) specify how the summarizer writes and selects entries. The host enforces patch structure, state transitions, and display rules. Semantic classification depends on the model and on the evidence it receives.

## Availability and data sharing

- The card appears under **Timeline** in the native Session panel and, when installed, in the session-tabs workspace. Its projection is excluded from session-list summaries. An empty view renders no card.
- An unset model sends no requests and leaves the updater idle. Existing saved cards can still be displayed. Malformed routes and ACP providers fail at load.
- Sessions with a session origin, such as a subagent or side session, are excluded. A session that ever used an excluded provider or model route stays excluded. An excluded starting workspace or current workspace also excludes the session. Workspace matching includes subdirectories and uses lexical paths after expanding the home directory, so a symlink alias can require a separate exclusion.
- The configured summarizer provider receives the target turn, the current goal and earlier goals with their turns, the card language, the saved current turn block, open problems, and up to five recent exchanges in oldest-first order. An exchange contains up to five recent human messages and the latest nonempty visible agent text for that turn. Long exchange text is bounded to the first 500 and last 1,500 characters. Synthetic user messages, reasoning blocks, and tool calls do not contribute exchange text. Older goal refinements, resolved problems, and commit history are outside the model payload.

## Updates and failures

1. A human message can trigger the instruction call. A turn that ends `completed` can trigger the outcome call; a turn that stopped, was blocked or failed triggers no call at all, so it records no outcome, problem, resolution or failure notice. Both triggers require a matching exchange with human text. Synthetic user messages and agent questions do not trigger either call.
2. The runner checks exclusions and binds the target turn and human message revision. It allows one model call in flight per session. A newer instruction supersedes older pending work. An outcome for the same revision follows the instruction, and superseded results are discarded. An outcome stays with the turn that ended even when the next turn has already started; only a newer revision of that same turn supersedes it.
3. An admitted revision is marked in the session log without copying message text into the marker. While that turn still runs, or its outcome call is still writing after the turn ended, and no failure is recorded for its instruction, the Request row shows a loading indicator in place of the summary; a matching instruction summary takes its place. The outcome call of a completed turn is marked the same way, so once the turn stops running its Outcome row shows the loading indicator while that summary is still being written. A turn that ends without a summary and without a failure shows **No request summary** in the card's own style. Human message text is never copied onto the card. A newer revision drops stale summaries and failures from the visible turn. A marker whose call can never settle, for example because the host stopped while the call ran, keeps its indicator until a newer human turn takes over the live block.
4. A call has a 30-second budget. A failed call records a notice for that trigger, turn, and revision. The notice names the unavailable summary; the cause stays in the log. A call that finishes normally but yields no usable patch is not a failure: it records a marker with a reason (no tool call, arguments not JSON, or a rejected field) that ends the loading indicator and leaves the row on its **No request summary** or **No outcome** copy. A valid update clears the matching notice and updates the success timestamp. A failed Request leaves no Request row. The first failure can produce a card with no saved entries. Removing a session or disposing the updater prevents obsolete updates from being published.

The instruction tool requires a Request and, when missing, a Goal and a language. The outcome tool requires an Outcome. Either can resolve open problems. The update can ignore an inapplicable field, such as an unknown problem ID or a goal move the saved state cannot express. A malformed response or unusable required text can reject the patch. The host reduces new text to one plain line. The prompts ask for ideally 3–6 words and never more than 8, including for Requests and Outcomes. The host applies no word-count truncation. The first saved language tag stays in force and is hidden from the card.

## Entries and state changes

| Entry | Admission and lifetime |
| --- | --- |
| Goal | The instruction call describes the wanted outcome of the whole session. The newest saved goal is active and stays visible at the top of the Timeline, below the past-goals disclosure when present. |
| Goal refinement | The instruction call can save one goal refinement per turn when the user's question or direction affects the wanted result, scope, constraints or success criteria. The line stands on its own under the current goal. An actual user question is written as a direct question ending with a question mark. A direction is written as a concise statement, preserving uncertainty when the user suggests rather than decides. The row is anchored to the target turn and is replaced by a later instruction for that same turn. The row uses the outlined queue icon. |
| Problem | The outcome call can add one problem when a goal exists; only a completed turn ends with that call, so a stopped or failed turn adds none. The prompt requires a major issue that remains unresolved and that the agent cannot fix. Either call can resolve an open problem by ID when evidence supports resolution. The fold retains the original entry and source turn. A later addition with the same normalized text reopens the original row. |
| Commit | A valid presented Git review record adds a row at its source turn, last among that turn's rows. The first presentation of a SHA wins. A replayed record carries its origin session and turn as metadata, so the row names the turn it was presented on. The row carries the commit subject and presented review scope. An ordinary commit without a presented review adds no row. |
| Request | The instruction call summarizes the current human request. A newer request takes over the live block. Request text from earlier turns is available in the transcript. |
| Outcome | The outcome call summarizes what the current turn delivered or established, and runs only when the turn ends `completed`. A turn that stopped, was blocked or failed leaves no Outcome, so its live block keeps the placeholder. An older Outcome leaves the live block when a newer request takes over. |
| Next step | The outcome call can list next steps taken only from the target turn's agent answer: an explicitly named step or an obvious one, never an invented one. Each is `required` (the agent is blocked until the user answers a mandatory question or gives a clarification with no default) or `optional`, with a short line and a verbatim quote of at most 400 characters (the prompt asks for under 250). The host accepts the quote without checking it against the answer, and offers the field only when the turn has agent text. Required steps come first. A newer request clears them with the Outcome. |

| Goal action | Current policy and effect |
| --- | --- |
| Omit | Keep the current goal. This is the default once a goal exists and whenever a change is uncertain. |
| Set | Required while the card has no goal. Append the overall session objective at the broadest level the user's messages support. |
| Rename | Use only when the user's messages show that the label materially misstates or misses the overall objective. Change the latest goal's text in place and keep its source turn and session. A carried goal is renamed only in the receiving card. |
| Replace | Use only when several substantive user turns show that a substantial, unrelated objective has become the session's main focus. A one-turn detour, brief approval, or status check is insufficient. Append a new goal and retain the former one. |
| Resume | Use when the user clearly returns to pursuing an earlier saved goal. Append its exact text at the new turn. The newest goal's text is ineligible as a resume target. |

## Session title

When `sessionTitle` is enabled (the default), Sidecar updates the DSH session title through `ctx.sessionTitle.rename` on two goal transitions:

- **First goal (`set`):** Sets the session title to the goal text unless the session already has a `user`-sourced title (such as a manual rename, `/title`, handoff, fork, or scheduled task title).
- **First goal rename (`rename`):** Updates the session title only when the card still has a single goal and the current `session/title` snapshot still matches the title and event sequence Sidecar last applied. If the user manually renamed or refreshed the title in the meantime, Sidecar leaves it alone.
- **Goal switches (`replace`, `resume`, and later renames):** Never rename the session.

A title rename failure (for example, goal text that normalizes to empty) logs a warning and still saves the Sidecar card patch. Because `ctx.sessionTitle.rename` pins the session title (`source.kind === "user"`), native DSH title providers stop scheduling updates for subsequent prompts; disable `session-title-llm` in the profile to avoid duplicate Turn-1 generation.

## Layout and visibility

The card renders the following blocks in order. Timeline is omitted when it has no rows. Turn is omitted when there is no live block.

| Position | Content and default state |
| --- | --- |
| 1 | **Past goals (N)** starts collapsed and appears when at least one earlier goal is saved. Expanding it shows earlier saved goal entries in order, including earlier periods of a resumed goal. |
| 2 | The current goal, whenever a goal is saved, regardless of its source turn. |
| 3 | **Show earlier** starts collapsed and appears when earlier rows remain. It contains unlocated goal refinements and problems and the remaining rows from historical turn groups beyond the most recent five. When collapsed, the label includes the number of open problems in that group when the count is positive. When expanded, the control reads **Hide earlier**. |
| 4 | **N resolved problems** starts collapsed and appears when there is at least one resolved problem. It collects resolved problems from all turns and shows their original rows struck through when expanded. The label uses the singular form for one problem. |
| 5 | Recent historical rows, oldest first. Turn groups use source session order first, then turn number within that session. Within a turn, goal refinements precede problems, which precede commits. Turns with only a goal or resolved problem still count toward the five-turn window. |
| 6 | Goal refinements, open problems and commits of the live local turn. Its turn group is outside the five historical turn groups. The card identifies the live turn from the session's newest human message, so a row joins this group as soon as it is recorded, independently of the summarizer; the handoff brief turn never counts as a human turn. Commit rows in this group keep their review or source-turn action. |
| 7 | **Turn**, with the Request summary, the loading indicator or **No request summary** first, then the Outcome row, then, under a **Next steps** heading, any next steps (required first; each leads with a reply icon, required steps in stronger text and icon, plus a small **Required** pill at the row's right edge; clicking one appends its quote to the reply box). The Outcome row exists whenever the turn block does: it carries the session's activity dot and shows nothing beside the dot while the turn is active, the loading indicator once the turn stops while its outcome is still being written, the outcome text when written, the alert label in secondary ink while the session waits for the user, or **No outcome** in secondary ink when the turn ended without one. A stopped, blocked or failed turn generates no outcome text. The dot is green while the session runs, yellow while it waits for review, grey when it is on hold or done, and red when it needs the user. |
| 8 | Update notices, when present. The card shows the affected summary and the age of the last successful update, or says that there has been no successful update. Older generic failures retain their generic notice. |

The Timeline title row carries one small options button at its end; a panel that keeps controls out of its title rows draws the button at the top of the card instead. Pressing it opens a menu of row kinds that can be shown or hidden; only commits has a row today, and it is shown until the reader hides it. A hidden commits row leaves the other rows, the Turn block, the notices and every heading untouched, and a turn that held only commits no longer counts toward the recent turn window. The card keeps its options button when nothing else is left to show. One browser preference covers every session and both panels, and it changes no saved card and sends nothing to the model.

Goal, refinement, and problem text wraps to three lines by default. When text overflows, **Show full text** expands it and **Show less** restores the clamp. Replacing the text folds it again. Commit rows show the subject in up to two lines with an ellipsis and have no text expander. Request and Outcome text is shown in full.

## Row actions

- A timeline row with a usable local turn reveals that turn's user input in the transcript, including rows from the current turn. A carried row can open its source session and reveal the turn in the session-tabs workspace. The native Session panel displays foreign rows as plain text because it has no source-session window.
- Unlocated rows have no jump action.
- In the session-tabs workspace with Git review available, pressing a commit opens its presented review scope. The short SHA is shown in the review action's hover title. Where review is unavailable, the commit uses the source-turn jump.
- Ending a text selection inside a row suppresses navigation. A jump pages in the turn if needed, reveals hidden transcript groups, and briefly highlights the transcript row. The jump needs the host turn outline and a transcript it can show. When the card is still mounted and a turn cannot be shown, the row displays a notice. A newer jump supersedes an older one.

## Replay and handoff

The card is reconstructed from valid records in the session log. Replay accepts older saved forms and does not ask the model to regenerate existing entries. Historical live-block details retired from the current schema are ignored.

A handoff seeds the receiving card with the source goals, refinements, problems, language, last successful update time, and live block as a snapshot. Failure notices stay in the source session. A replayed review record keeps the new session's turn for its review card and records the source session and turn as origin metadata; the Sidecar row uses that origin. A tagged entry keeps its original source session across chained handoffs. Inherited source order precedes local turns even when turn numbers overlap. Legacy unlocated entries remain readable without a jump.

The first turn of a seeded session is reserved for its handoff brief and is excluded from summarization. The carried live block stays separate from local turns and remains visible until the first local request takes over. Sessions handed off before a seed was written do not receive a retroactive card.
