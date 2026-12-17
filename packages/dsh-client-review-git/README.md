# @lukstei/dsh-client-review-git

## Summary

Read-only review of the commit an agent presents. `git_review_present` resolves one commit in its repository, the transcript shows a review card, and the card opens that commit's diff in a Session Tabs window. Nothing reviews the working tree, and nothing scans the session for repositories.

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

Read-only review of a presented commit, with diff lines quotable into the composer. The review opens as a window through [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md). [Full guide with demo and controls](https://lukstei.github.io/dsh-plugins/guide/dsh-client-review-git).

Install: `dsh plugin --profile <web|desktop> add @lukstei/dsh-client-review-git`

1. Ask the agent to present a commit; a review card appears in its reply.
2. Click the card to open the commit's diff next to the conversation.
3. Click a file row to expand its diff; select lines and click **Quote text**.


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

No config. The host entry injects nothing; its tool sub-plugin needs `tools`, `agents` and `workingDirectory`. Client (`platform: web`, `immediately: true`) needs `slots`, `remote` and `uiConversation`. It mounts the typed, session-addressed `workspaceReview` Remote (methods `view`, `file`). Reload host and client together after an upgrade.

### Plugin dependencies

Server-side and client-side entries. Patch row id: `dsh-client-git-diff`.

**Server-side** (no entry-level `inject`; the tool sub-plugin injects `tools`, `agents`, `workingDirectory`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `tools`, `agents` | Required for the tool | @deepseek-ai/dsh-tools, @deepseek-ai/dsh-agent | Child plugin stays pending: `git_review_present` not registered; the Remote service still runs. |
| `workingDirectory` | Required for the tool | @deepseek-ai/dsh-working-directory | Child plugin stays pending; relative `repository` arguments cannot be resolved. |

**Client-side** (`inject`: `slots`, `remote`, `uiConversation`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `slots`, `remote`, `uiConversation` | Required | @deepseek-ai/dsh-client-ui-slots, @deepseek-ai/dsh-api-gateway, @deepseek-ai/dsh-client-ui-conversation (also `-chat` in `dsh.client.inject`) | Plugin stays pending; never applies. No review UI. |
| `sessionTabs` | Optional | [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md) | Nested plugin stays pending: review cards render and copy, but cannot open the diff window (`opener` stays unset). |

Code imports (no mount): [`@lukstei/dsh-util`](../dsh-util/README.md) (`review`, `types`, the selection-quoting client modules).

Used by: nothing.

### UI

- The `gitdiff.review` slot factory renders the diff inside a Session Tabs overlay.
- The review card in the turn tail (and in the expanded tool row) copies on click: the commit message from its title line, the full commit hash from the short SHA on the `short sha · branch` line, and the branch name from that same line when the commit is branch-anchored. A commit with no branch anchor shows the repository name where the branch would be.
- The review window's title bar shows the repository, the anchor branch (when there is one) and `short sha · subject`; the pane itself has no header row. File tree and quoting: see the [end user guide](https://lukstei.github.io/dsh-plugins/guide/dsh-client-review-git). File contents load on expansion and stay cached for the life of the pane. Quoted paths are relative to the folder of the session you quote into when inside it; the diff gutter and quotes both use the file's line numbers (a removed line shows its old number). Quotes fall back to the clipboard when no composer is available.
- Layout (expanded files, scroll, wrap) is kept in `localStorage` (`dsh-client-review-git:state:v2:<sessionId>:<sha>`) for 24 hours: each commit has its own record, so reopening the same commit restores it and two open review windows never overwrite each other.
- Without a scope (a factory instance opened outside a card) the pane says “Open a review from a commit card.” and reads nothing.

### Scopes

- **Presented commit.** `git_review_present` resolves the commit once, at presentation time, and persists the resulting scope, so opening the card needs no host round-trip and survives a later branch rename or deletion. When the commit belongs to an admissible branch, the scope is anchored to it (`but` stack ownership first, otherwise the local branches containing the commit, preferring `HEAD`); the window title then shows the branch. Commits on the target branch, on a branch without a baseline, or on a GitButler-internal ref other than the workspace merge get a branch-less commit scope instead. The GitButler workspace merge commit itself is rejected because it is not a branch commit.
- **Diff of one commit.** Compares the commit with its first parent; a root commit shows its initial files. Merge commits compare with their first parent only, never with the merged branch.
- Git supplies changed-file metadata and counts. Hunks are computed client-side from both complete files, so expanding context needs no further reads. Binary or non-UTF-8 files show a notice. Reads never check out, fetch, or change Git state.
- A relative `repository` argument resolves against the calling agent's current working directory (subagents and moved workspaces resolve to their own directory); an absolute one is used as given, and a file argument resolves to its directory.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [src/index.ts](src/index.ts) | Host entry: mounts `WorkspaceReviewService`, registers the tool, persists presented cards |
| [src/review-tool.ts](src/review-tool.ts) | `createGitReviewTool` (`git_review_present`) |
| [src/workspace-review-service.ts](src/workspace-review-service.ts) | `workspaceReview` Remote: `view` and `file` over `git-service` |
| [src/git-service.ts](src/git-service.ts) | `git` and `but` calls: repository resolution, anchoring, one-commit compare, file contents |
| [src/diff.ts](src/diff.ts) | Pure unified-diff builder (`createUnifiedDiff`), shared by the host and the client |
| [src/client/index.tsx](src/client/index.tsx) | Client entry: slot factory, card slots, session-tabs sub-plugin |
| [src/client/contract.ts](src/client/contract.ts) | `gitdiff.review` factory and `tool.call.toolview` slot augmentations |
| [src/client/review-turn.ts](src/client/review-turn.ts) | Turn data node `git-review`, built from `command/run` events |
| `src/client/GitDiffPane.tsx`, `FileInspector.tsx`, `GitReviewCard.tsx`, `GitReviewRow.tsx`, `ReviewCard.tsx`, `FileList.tsx`, `FileReview.tsx`, `CodeFileView.tsx`, `useLazyFile.ts`, `useReviewViewState.ts` | UI, view state and lazy file loading |
| [scripts/gen-typert.ts](scripts/gen-typert.ts) | Generates `lib/typert.host.*` and `lib/typert.remote-client.*` (`pnpm run gen:typert`, part of build/typecheck) |

On a successful `git_review_present` result the host appends a `command/run` (`git-review`, args `{ turn, callId, scope }`) and a `command/done` event to the session, where `scope` is the resolved `PresentedReviewScope`. The client rebuilds cards from those events, so reloads and replays show the same cards, and opening one passes the persisted scope straight to the pane. Cards render in `conversation.chat.turnTail`; the tool call row renders in `tool.call.toolview`.

Each card carries three copy controls — the commit message, the short hash and the branch name. The message and branch glyphs are laid out from the start at zero opacity and revealed on hover, keyboard focus or while copied. The hash is followed by text, so a reserved slot there would read as a hole: its glyph shares one fixed-width cell with the `·` separator and crossfades with it, so the row never reflows in any state.

The host reads no session state: the tool resolves its repository from the live agent's working directory, and `view`/`file` take the persisted scope. The session id in the Remote signature is routing-only, for the Gateway's access-control resource. Schemas and the selection-quoting components come from [`@lukstei/dsh-util`](../dsh-util/README.md); the review UI (`ReviewCard`, `FileList`, `FileReview`, `CodeFileView`, `useLazyFile`, `diff`) lives in this plugin. Trust boundary: review endpoints validate the session resource and parse the `scope` (`presentedReviewScopeSchema`) or `snapshot` (`snapshotSchema`) they receive, so a malformed payload fails at the boundary instead of inside a Git read; they then open the repository named by that scope with read-only `git` and `but` calls.

Tests: unit specs beside sources; integration specs in [src/integration/](src/integration/) (`pnpm run test:integration`).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- [`@lukstei/dsh-util`](../dsh-util/README.md), [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md).

<a id="model-experience"></a>
## Model Experience

### git_review_present

#### What the model sees

Description: "Present one commit's review card in the transcript. Call it once for every commit you created, with that commit and its repository; never present a branch. Use it instead of writing the commit SHA and message in the reply when the user should inspect them." Parameters: `repository` (required absolute path, or path relative to the agent's working directory, to a file or directory inside the repo; `.` for the agent's own repository), `commit` (required SHA or a ref that resolves to one). Result text: `Git review ready: <short sha> — <subject> (<repo name>)`. There is no branch parameter: a branch can be deleted or renamed after the turn, while a commit SHA is stable.

#### Token effect

One tool schema per mounted agent and one short result line per call.

#### KV Cache effect

The schema is static for the mount lifetime. Results extend the conversation without rewriting its prefix.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The review card's open action needs Session Tabs. Without it the call succeeds and the card shows, but it has no open action.
- Only presented commits are reviewable: no branch history, no working-tree (staged/unstaged) review.
- A presented commit that is later rewritten or garbage-collected shows a Git error in the pane instead of the diff. A presented commit whose anchor branch is deleted keeps its diff and its scope.
- Branch anchoring is exact for GitButler stack commits. For plain Git it uses `HEAD`'s branch, else the most recently committed branch containing the commit; the review stays unanchored only when that branch has no baseline (or the commit sits on the target branch).
- GitButler support relies on the `but` CLI being on the host `PATH`.
- The GitButler workspace merge commit (`HEAD` in a workspace) is rejected with an error pointing at `but --json status`; a presented review must name a virtual-branch commit.
- A sandboxed agent can write `.git/config`, so every `git` call pins `core.fsmonitor`, `core.hooksPath`, `core.pager` and `protocol.ext.allow` on the command line. `but` is not hardened this way.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, typert generation and build, typecheck, unit and integration tests.

</details>
