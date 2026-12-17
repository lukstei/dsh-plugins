---
title: Git review
description: Review a presented commit without leaving the session.
---

# Git review

> Review a presented commit without leaving the session.

[`@lukstei/dsh-client-review-git`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-review-git#readme)

<DemoFrame scene="dsh-client-review-git" />

## What it does

- Shows the diff of one commit the agent presents, including the file's line numbers (a removed line shows its old number).
- Shows one file tree with added and deleted line counts. Files start collapsed and expand to an inline diff.
- Quotes selected diff lines, or a whole file diff, into the composer.
- Opens as a window over the session you are looking at.
- Lets the agent post one review card per commit with `git_review_present`. The card shows the commit message, its hash and its branch, copies any of them, and opens that commit's diff.
- Only reads. It never checks out, fetches, or changes Git or GitButler state.

## How to use

1. Ask the agent to present a commit. A review card appears in its reply.
2. Click the card to open the diff as a window.
3. Click a file row to expand its diff.
4. Select lines and click **Quote text** to put them in the composer.

## Controls & gestures

::: details Diff pane

| Where | Gesture | Result |
|---|---|---|
| File row | hover | Tooltip with the full path |
| Diff text | select | A floating **Quote text** button appears above the selection |
| Floating **Quote text** button | click | Insert the selected text with file path and the file's line numbers (`old …` for removed lines only) into the composer, or copy it to the clipboard if no composer is available |

:::

::: details Chat card

| Where | Gesture | Result |
|---|---|---|
| Review card in chat | click | Open the review as a window. Needs the session workspace |
| Review card in chat | key `Enter` or `Space` | Same as click |
| Commit message on the card | click | Copy the commit message. Does nothing while text is selected |
| Commit message on the card | key `Enter` or `Space` | Copy the commit message |
| Commit hash on the card | click | Copy the full commit hash. The card shows the short form |
| Commit hash on the card | key `Enter` or `Space` | Copy the full commit hash |
| Branch name on the card | click | Copy the branch name. Absent when the commit has no branch anchor, which leaves the repository name in its place |
| Branch name on the card | key `Enter` or `Space` | Copy the branch name |
| Commit message, hash and branch on the card | hover or keyboard focus | Reveal that control's copy glyph in place. The hash's glyph takes the place of the `·` between hash and branch, so the row does not move |

:::

## Settings you might change

None needed; defaults work. See the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-review-git#readme) for the anchoring rules.

## Works with

- [**dsh-client-session-tabs**](/guide/dsh-client-session-tabs) (required to open a review): chat cards open the diff as a window. Without it the card shows and copies but has no open action.
- **GitButler**: a presented commit is labeled with the stack branch that owns it when the `but` CLI is on the host `PATH`. Plain Git works without it.
- Needs the web client.

## Good to know

- Review cards are commit-only. The agent presents one call per commit, because a commit stays reachable when its branch is renamed or deleted. If no admissible branch owns the commit (it is on the target branch, for example), the pane still shows the commit's diff, just without a branch name in the window title.
- In a GitButler workspace `HEAD` is the workspace merge commit rather than your branch commit; `git_review_present` rejects it and asks for the branch commit instead.
- A relative repository path is resolved from the calling agent's working directory, so a subagent's commits resolve in the directory that agent ran in.
- Expanded files, scroll position and line wrapping are remembered per session for the same commit for 24 hours.
- Binary files and non-UTF-8 files show a notice instead of a diff.
- Model Experience: adds the `git_review_present` tool and one short result line per call.

## AGENTS.md addition

Agents rarely call `git_review_present` unless told to. To get one review card per commit instead of commit SHAs in the reply, add this line to your project `AGENTS.md` or the global `~/.dsh/AGENTS.md`:

```md
- After every commit you create, call `git_review_present` once for that commit with its SHA and repository instead of writing the commit SHA or branch names in the reply.
```

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-review-git
```
