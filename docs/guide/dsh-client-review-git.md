---
title: Git review
description: Review git changes without leaving the session.
---

# Git review

> Review git changes without leaving the session.

[`@lukstei/dsh-client-review-git`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-review-git#readme)

<DemoFrame scene="dsh-client-review-git" />

## What it does

- Compares a branch, a single commit, or staged and unstaged changes for the repositories a session touched.
- Shows one file tree with added and deleted line counts. Files start collapsed and expand to an inline diff numbered with the file's lines (a removed line shows its old number).
- Quotes selected diff lines, or a whole file diff, into the composer.
- Opens as the Workspace Review tab in the right sidebar, or as a window over the session you are looking at.
- Lets the agent post one review card per commit with `git_review_present`. The card shows the commit message and its branch, copies either one, and opens that commit, with its branch's commits still in the **Commit** menu.
- Only reads. It never checks out, fetches, or changes Git or GitButler state.

## How to use

1. Open the **Workspace Review** tab in the right sidebar. With the session workspace, click **Show git review** in the toolbar instead.
2. Pick a repository if the session touched more than one.
3. Open the **Scope** menu and choose a branch, **Staged changes**, or **Unstaged changes**.
4. For a branch, use the **Commit** menu to show **All commits** or one commit. A card the agent presents opens on its commit and keeps that menu.
5. Click a file row to expand its diff.
6. Select lines and click **Quote** to put them in the composer.

## Controls & gestures

::: details Toolbar

| Where | Gesture | Result |
|---|---|---|
| Repository name (one repository) | hover | Tooltip with the full path |
| Context label (for example `vs main`, `HEAD → Index`) | hover | Tooltip with the comparison |

:::

::: details File tree and diffs

| Where | Gesture | Result |
|---|---|---|
| File row | hover | Tooltip with the full path |
| Diff text | select | A floating **Quote** button appears above the selection |
| Floating **Quote** button | click | Insert the selected text with file path and the file's line numbers (`old …` for removed lines only) into the composer, or copy it to the clipboard if no composer is available |

:::

::: details Toolbar and chat card

| Where | Gesture | Result |
|---|---|---|
| Review card in chat | click | Open the review as a window. Needs the session workspace |
| Review card in chat | key `Enter` or `Space` | Same as click |
| Commit message on the card | click | Copy the commit message. Does nothing while text is selected |
| Commit message on the card | key `Enter` or `Space` | Copy the commit message |
| Branch name on the card | click | Copy the branch name. Absent when the commit has no branch anchor |
| Branch name on the card | key `Enter` or `Space` | Copy the branch name |

:::

## Settings you might change

None needed; defaults work. See the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-review-git#readme) for scope and repository rules.

## Works with

- [**dsh-client-session-tabs**](/guide/dsh-client-session-tabs) (optional): adds the toolbar button and lets chat cards open the review. Without it the card shows but cannot be clicked open; use the sidebar tab.
- **GitButler**: branches compare against the branch below them when the `but` CLI is on the host `PATH`. Plain Git works without it.
- Needs the web client with the right sidebar.

## Good to know

- Branches with no commit in the last 7 days are not listed. When GitButler is detected, its internal `gitbutler/*` refs and the target branch are hidden from the list; no branch name is hardcoded, so a project whose target is `develop` hides `develop`.
- Review cards are commit-only. The agent presents one call per commit, because a commit stays reachable when its branch is renamed or deleted. If no admissible branch owns the commit (it is on the target branch, for example), the card still opens the commit's diff, just without the branch's **Commit** menu.
- The sidebar repository list comes from the working directory and from files the agent wrote or edited with its file tools (shell edits are not added to the list, though review cards can open any repository path the agent presents).
- Binary files, non-UTF-8 files, and unresolved conflicts show a notice instead of a diff.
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
