# @lukstei/dsh-client-review-git

## Summary

Read-only Git review for DSH sessions. A Workspace Review sidebar tab and a tab overlay compare branches, single commits, and staged or unstaged changes in the repositories a session touched. The agent posts one review card per commit with `git_review_present`; the card shows the commit message and opens that commit in its branch context.

## Table of Contents

- [End user guide](#end-user-guide)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="end-user-guide"></a>
## End user guide

Read-only review of branches, commits, and staged or unstaged changes, with diff lines quotable into the composer. Works in the Workspace Review sidebar tab or a Session Tabs pane. [Full guide with demo and controls](https://lukstei.github.io/dsh-plugins/guide/dsh-client-review-git).

Install: `dsh plugin --profile <web|desktop> add @lukstei/dsh-client-review-git`

1. Open the **Workspace Review** tab in the right sidebar.
2. Choose a branch, **Staged changes** or **Unstaged changes** in the **Scope** menu.
3. Click a file row to expand its diff; select lines and click **Quote**.


-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-client-review-git`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: dsh-client-git-diff
      name: '@lukstei/dsh-client-review-git'
      config: {}
```

No config. Host entry `inject`: `sessionController`, `workingDirectory`, `sessions`, `sessionPersistence`; the tool part also needs `tools` and `agents`. Client (`platform: web`, `immediately: true`) needs `sidebarRightTabs`, `slots`, `remote`, `uiConversation`. It mounts the typed, session-addressed `workspaceReview` Remote (methods `catalog`, `resolve`, `commits`, `view`, `file`). Reload host and client together after an upgrade.

### Plugin dependencies

Server-side and client-side entries. Patch row id: `dsh-client-git-diff`.

**Server-side** (`inject`: `sessionController`, `workingDirectory`, `sessions`, `sessionPersistence`; child plugin for the tool injects `tools`, `agents`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `sessionController` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. No `workspaceReview` Remote service and no `git_review_present` tool. |
| `workingDirectory` | Required | @deepseek-ai/dsh-working-directory | Plugin stays pending; never applies. |
| `sessions` | Required | @deepseek-ai/dsh-session | Plugin stays pending; never applies. |
| `sessionPersistence` | Required | @deepseek-ai/dsh-session-persistence | Plugin stays pending; never applies. |
| `tools`, `agents` | Required for the tool | @deepseek-ai/dsh-tools, @deepseek-ai/dsh-agent | Child plugin stays pending: `git_review_present` not registered; the Remote service still runs. |

**Client-side** (`inject`: `sidebarRightTabs`, `slots`, `remote`, `uiConversation`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `sidebarRightTabs`, `slots`, `remote`, `uiConversation` | Required | @deepseek-ai/dsh-client-ui-sidebar-right, @deepseek-ai/dsh-client-ui-slots, @deepseek-ai/dsh-api-gateway, @deepseek-ai/dsh-client-ui-conversation (also `-chat` in `dsh.client.inject`) | Plugin stays pending; never applies. No review UI. |
| `sessionTabs` | Optional | [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md) | Nested plugin stays pending: review cards cannot open the tab overlay (`opener` stays unset) and the toolbar review action is not registered. |

Code imports (no mount): [`@lukstei/util-review-ui`](../util-review-ui/README.md) (`review`, `types`, client components). Declared deps `@deepseek-ai/dsh-tool-present` are libraries; no `present` service is injected.

Used by: nothing.

### UI

- **Workspace Review** tab in the right sidebar (id `dsh-client-git-diff`), plus the `gitdiff.review` slot factory used by session tab overlays.
- With [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md), a sub-plugin adds a toolbar button (`sessionTabs.toolbar.actions`) that toggles the `gitdiff.review` overlay on the selected session.
- The review card in the turn tail (and in the expanded tool row) copies on click: the commit message from its title line, and the branch name from the copy icon on the `short sha · branch` line when the commit is branch-anchored. A commit with no branch anchor keeps the plain `short sha · repository` line.
- Toolbar, file tree and quoting: see the [end user guide](https://lukstei.github.io/dsh-plugins/guide/dsh-client-review-git). Scopes: **Branches** (default **All commits**, with a separate commit dropdown) and **Working tree** (**Staged**, **Unstaged**). File contents load on expansion and are cached until refresh. Quoted paths are relative to the folder of the session you quote into when inside it; the diff gutter and quotes both use the file's line numbers (a removed line shows its old number). Quotes fall back to the clipboard when no composer is available.
- View state (repository, scope, expanded files, scroll, wrap) is kept per session in `localStorage` (`dsh-client-review-git:state:v1:<sessionId>`) for 24 hours.

### Scopes

- **Branch vs baseline.** Ordinary Git branches compare against the merge base with the remote's recorded default branch. Without exactly one `refs/remotes/*/HEAD` target, pick a baseline manually. GitButler-managed branches compare against the branch directly below them; bottom and standalone branches use `but --json config target`. A GitButler failure is shown without blocking plain Git comparisons.
- When GitButler inspection succeeds, every ref under its internal `refs/heads/gitbutler/` namespace and the resolved target branch are hidden from the branch list but stay available as baselines. No branch name is hardcoded, so a target named `develop` or `release/2.0` is excluded instead of `main`. Branches without a commit in the last 7 days are not offered.
- **Commit.** Compares a commit with its first parent; a root commit shows its initial files. History loads 50 entries at a time.
- **Presented commit.** `git_review_present` resolves the commit once, at presentation time, and persists the resulting scope, so opening the card needs no host round-trip and survives a later branch rename or deletion. When the commit belongs to an admissible branch, the scope is anchored to it (`but` stack ownership first, otherwise the local branches containing the commit, preferring `HEAD`); the pane then opens on the commit's diff and keeps the branch's Commit dropdown. Commits on the target branch, on `gitbutler/*` refs, or on a branch without a baseline get a branch-less commit scope instead.
- **Staged** compares HEAD with the index (including before the first commit). **Unstaged** compares the index with the working tree and includes non-ignored untracked files as additions. Both cover the current checkout, including a GitButler workspace.
- Git supplies changed-file metadata and counts. Hunks are computed client-side from both complete files, so expanding context needs no further reads. Binary or non-UTF-8 files and unresolved conflicts show a notice.
- Refresh reloads the repository and branch list. Reads never check out, fetch, or change Git state.

### Repository discovery

The session's current directory repository is always included in the repository picker. Further repositories come from files written, edited, or patched through the native `write`/`edit`/`apply_patch` tools (including calls via `run_code`) after the last `workspace-root/change`, with no file-count limit. A change that only selects or leaves a tool environment (the local directory stays the same) does not restart discovery. `working-directory/change` events from older Session logs are ignored. Directory lookups are memoized. Refresh retries discovery. Shell edits and tools without path metadata are not discovered in the picker. Explicit repository targets (for example from `git_review_present` or linked worktrees) can resolve any readable Git repository on the host.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Host entry: mounts `WorkspaceReviewService`, registers the tool, persists presented cards |
| [src/review-tool.ts](src/review-tool.ts) | `createGitReviewTool` (`git_review_present`) |
| [src/workspace-review-service.ts](src/workspace-review-service.ts) | `workspaceReview` Remote: session repository discovery and methods |
| [src/git-service.ts](src/git-service.ts) | `git` and `but` calls: repositories, scopes, commits, compare, file contents |
| [src/client/index.tsx](src/client/index.tsx) | Client entry: sidebar tab, slot factory, card slots, session-tabs sub-plugin |
| [src/client/contract.ts](src/client/contract.ts) | `gitdiff.review` factory and `tool.call.toolview` slot augmentations |
| [src/client/review-turn.ts](src/client/review-turn.ts) | Turn data node `git-review`, built from `command/run` events |
| `src/client/GitDiffPane.tsx`, `ReviewToolbar.tsx`, `FileInspector.tsx`, `GitReviewCard.tsx`, `GitReviewRow.tsx`, `useReviewViewState.ts` | UI and view state |
| [scripts/gen-typert.ts](scripts/gen-typert.ts) | Generates `lib/typert.host.*` and `lib/typert.remote-client.*` (`pnpm run gen:typert`, part of build/typecheck) |

On a successful `git_review_present` result the host appends a `command/run` (`git-review`, args `{ turn, callId, scope }`) and a `command/done` event to the session, where `scope` is the resolved `PresentedReviewScope`. The client rebuilds cards from those events, so reloads and replays show the same cards, and opening one passes the persisted scope straight to the pane. Cards render in `conversation.chat.turnTail`; the tool call row renders in `tool.call.toolview`.

Shared components and schemas come from [`@lukstei/util-review-ui`](../util-review-ui/README.md). Trust boundary: catalog discovery is session-scoped; review endpoints validate the session and resolve requested repositories read-only with git and `but`.

Tests: unit specs beside sources; integration specs in [src/integration/](src/integration/) (`pnpm run test:integration`).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- [`@lukstei/util-review-ui`](../util-review-ui/README.md), [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md).

<a id="model-experience"></a>
## Model Experience

### git_review_present

#### What the model sees

Description: "Present one commit's review card in the transcript. Call it once for every commit you created, with that commit and its repository; never present a branch. Use it instead of writing the commit SHA and message in the reply when the user should inspect them." Parameters: `repository` (required absolute path, or path relative to the session working directory, to a file or directory inside the repo; `.` for the session's own repository), `commit` (required SHA or a ref that resolves to one). Result text: `Git review ready: <short sha> — <subject> (<repo name>)`. There is no branch parameter: a branch can be deleted or renamed after the turn, while a commit SHA is stable.

#### Token effect

One tool schema per mounted agent and one short result line per call.

#### KV Cache effect

The schema is static for the mount lifetime. Results extend the conversation without rewriting its prefix.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The review card's open button needs Session Tabs. Without it the call succeeds and the card shows, but it has no open action.
- A presented commit that is later rewritten or garbage-collected shows a Git error in the pane instead of the diff. A presented commit whose anchor branch is deleted keeps its diff, but the Commit dropdown loses that branch.
- Branch anchoring is exact for GitButler stack commits. For plain Git it uses `HEAD`'s branch, else the most recently committed branch containing the commit; the review stays unanchored only when that branch has no baseline (or the commit sits on the target branch).
- Repository discovery ignores shell edits and tools without file path metadata.
- GitButler support relies on the `but` CLI being on the host `PATH`.
- A sandboxed agent can write `.git/config`, so every `git` call pins `core.fsmonitor`, `core.hooksPath`, `core.pager` and `protocol.ext.allow` on the command line, and the unstaged view compares worktree bytes in Node instead of running `git diff` (which would run repo-configured clean filters). Consequence: a file that a clean filter or `autocrlf` would normalise can show as changed. `but` is not hardened this way.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, typert generation and build, typecheck, unit and integration tests. `pnpm run ladle` serves component stories.

</details>
