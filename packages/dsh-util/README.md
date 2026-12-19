# @lukstei/dsh-util

## Summary

Source-only library shared by the Git review, Session Tabs, Kanban, Sidecar, hint-quote, Session Handoff and Jev approval plugins: selection quoting, session link parsing, transcript reveal helpers, the review schemas and types, the Sidecar card schemas, fold and handoff seed, typed decision-model contracts and the Jev decisions provider, and the pure path and shell helpers. Workarounds for missing upstream APIs live in [`src/hack/`](src/hack/) — one file per gap, each with a `@dsh-hack` header that names the gap, what breaks and what retires it. It has no Cordis entry and no bundle.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Install `@lukstei/dsh-util` and import from the package `exports`:

| Import | Content |
|---|---|
| `@lukstei/dsh-util/types` | Git review data contracts (`BranchReviewScope`, `CommitReviewScope`, `PresentedReviewScope`, `ReviewTarget`, `ReviewLocation`, `GitSnapshot`, `GitDiffView`, `GitRepository`, ...) |
| `@lukstei/dsh-util/review` | Zod schemas (`reviewTargetSchema`, `branchReviewScopeSchema`, `commitReviewScopeSchema`, `presentedReviewScopeSchema`, `snapshotSchema`), `GIT_REVIEW_TOOL` (`git_review_present`), `branchLabel`, `reviewCommit` (reviewed commit of a presented scope), `shortSha`, `commentLines` |
| `@lukstei/dsh-util/session-link` | `sessionLinkId`: session id of a `dsh://sessions/{id}` link |
| `@lukstei/dsh-util/client/*` | React components and hooks from [src/client/](src/client/) |
| `@lukstei/dsh-util/hack/*` | One file per upstream gap, each a compiled-in workaround rather than a stable contract: `pane-css-inline` (build plugin that inlines `GitDiffPane.module.css`), `plugin-record` (the one writer for a plugin record disguised as a `command/run` + `command/done` pair), `git-review-record` (the `git-review` record a presented card lives on), `chat-dom` (Chat markup markers and the reveal steps), `peer-address`, `session-log-refold`, `client-sessions`, `conversation-draft`, `acp-permission`, `subagent-hierarchy`, `turn-idle-debounce`, `method-override`, `link-context-menu`, `conversation-pane-phase`, `cordis-inactive-context`, `execution-harness`, `session-id-schema`, `session-title-record` and `tool-argument-slots`. The `@dsh-hack` header on line 1 is the contract. |
| `@lukstei/dsh-util/hack/chat-dom` | The private Chat DOM contract named once: flow, composer and conversation selectors, code-row and quote markers, the `hidden`/`beforematch` reveal facts, and `revealHiddenAncestors` (open collapsed Chat groups through the browser-find contract) plus `scrollIntoTranscript` (center a row in its own transcript scrollport). Shared by the Kanban search jump, the Sidecar entry jump, the quote components and hint-quote. |
| `@lukstei/dsh-util/hack/peer-address` | `peerAddress(socket)`: the transport peer address or `undefined`; an absent address is *not loopback*, never "skip login". |
| `@lukstei/dsh-util/hack/session-log-refold` | `readSessionLog(session)`: the whole append-ordered raw session log; it does not fold and does not promise a stable array identity. |
| `@lukstei/dsh-util/hack/client-sessions` | `clientSessionService(merged, members)`: the client `ctx.sessions` after proving the named members exist; throws with the missing names when the host/client merge changes. |
| `@lukstei/dsh-util/hack/conversation-draft` | `readConversationDraft`, `hasConversationDraft`, `writeConversationDraft`, `clearConversationDraft`: the conversation store's private `dsh.conversation.<id>` draft value, with "unreadable means no draft". |
| `@lukstei/dsh-util/hack/acp-permission` | `isAcpPermissionInteraction(interaction)`: whether the adapter disguised a permission request as a question with an `acp-permission:` key or question id. |
| `@lukstei/dsh-util/hack/subagent-hierarchy` | `isSubagent`, `isChildSession`, `subagentChain`, `activeSubagentParentIds`: what the flat session list means for delegated work. |
| `@lukstei/dsh-util/hack/turn-idle-debounce` | `createTurnIdleTracker(watch)`: the subagent-aware debounce that turns idle/start bursts into one settle; copy and timing stay with the caller. |
| `@lukstei/dsh-util/hack/method-override` | `interceptMethod(service, key, wrap)`: replace one service method, route while active, pass through after disposal, and restore without clobbering a later wrapper. `captureLinks(root, handle)`: call `handle(anchor)` for a plain left click on an `a[href]` in the capture phase and prevent the default when it claims the click. The replacement and the claim decision stay in the plugin. Shared by the Session Tabs navigation policy and Kanban's New-session routing. |
| `@lukstei/dsh-util/hack/link-context-menu` | `captureLinkContextMenus(root, keepNative)`: capture `contextmenu` on HTTP(S) anchors under `root` and, when `keepNative(anchor)` says the browser's own link menu should win, stop the event before upstream's trigger cancels it. The provider check and menu-close policy stay in the plugin. |
| `@lukstei/dsh-util/hack/conversation-pane-phase` | `conversationPanePhase(facts)`: derives the embedded conversation pane phase (`settling` \| `hero` \| `active`) and `hero` flag from session/conversation store facts when upstream does not export its phase helper. |
| `@lukstei/dsh-util/hack/cordis-inactive-context` | `isInactiveContextError(err)`: detects Cordis `INACTIVE_EFFECT` / `"inactive context"` errors thrown during fiber or session unload. |
| `@lukstei/dsh-util/hack/execution-harness` | `ACP_ROUTE_PREFIX`, `resolveExecutionHarness(input?)`: classifies a profile, provider, or route string into `dsh` or an `acp` harness (`agy`, `codex`, `claude`, or route suffix). |
| `@lukstei/dsh-util/hack/session-id-schema` | `sessionIdSchema`: Zod non-empty string schema branded as upstream's `SessionId`. |
| `@lukstei/dsh-util/hack/session-title-record` | `appendProviderSessionTitle(session, write)`: normalize, cap, validate and append one provider-sourced `session/title` event outside a registered title provider; no public no-change or acceptance API exists. |
| `@lukstei/dsh-util/hack/tool-argument-slots` | `COMMAND_LINE_KEYS`, `CWD_KEYS`, `FILE_PATH_KEYS`, `resolveSemanticSlot`, `resolveCommandLineSlot`, `resolveCwdSlot`, `resolveFilePathSlot`, `collapseSlot`: resolves alias keys on tool arguments and reports agreement, absence, or conflict. |
| `@lukstei/dsh-util/paths` | `expandHome`, `resolvePath`, `resolveUserPath`, `isPathWithin`, `formatDisplayPath`. Lexical only; no filesystem access. |
| `@lukstei/dsh-util/client/session-activity.ts` | `classifySessionLane`, `sessionAlertOf`, `sessionActivityOf` (lane, alert, dot state and label for one session), `subagentPendingInteraction`, `sessionAlertLabel`, `sessionLaneLabel`, `SESSION_ACTIVITY_CSS` |
| `@lukstei/dsh-util/client/SessionActivityDot.tsx` | `SessionActivityDot`: the decorative activity dot for a lane or alert, painted by `SESSION_ACTIVITY_CSS` |
| `@lukstei/dsh-util/client/styles.ts` | `installStyles(css, pluginId)`: attach a plugin stylesheet and return its removal; a no-op outside the browser. |
| `@lukstei/dsh-util/folds` | `commandRuns(events, name)` (yields each named `command/run` with its raw and parsed args, skipping unreadable ones) and `skillInvoked(rawArgs, skillName)`. |
| `@lukstei/dsh-util/approval-record` | `TOOL_APPROVALS_RECORD` (`session-tool-approvals`), the dependency-free record name a client bundle can import without the zod schemas. |
| `@lukstei/dsh-util/approvals` | `TOOL_APPROVALS_RECORD` (`session-tool-approvals`), `toolApprovalStateSchema`/`ToolApprovalState`, `foldToolApproval(state, event)` (pairs `approval/asked` with `approval/decided(allowed-once)` and merges carried tools), `carriedApprovalsArgs(events, inheritedEventCount, fromSession)` (the handoff carry payload, skipping a fork prefix). `approved` holds every allowed-once grant, including per-call asks; consumers must apply their own rule (`ask-once` in the gate). |
| `@lukstei/dsh-util/decisions` | `ChoiceQuestion`, `ScoreQuestion`, `BooleanQuestion`, `DecisionQuestion`, `DecisionResult<Q>`, `DecisionProvider`, `DecisionProviderError`, `buildDecisionRequest(model, state, questions)` (pure wire body builder; boolean questions map to Jev `noul`), `parseDecisionResponse(questions, raw)` (complete typed response validation). |
| `@lukstei/dsh-util/jev-decisions` | `createJevDecisionProvider(options)`: the Jev/OpenRouter `DecisionProvider` using the caller's API key, with timeout, bounded retry and abort handling; `JEV_MODEL`, `JEV_DECISIONS_URL` and the default timeout/retry constants. |
| `@lukstei/dsh-util/model-route` | `splitProviderModel(route)`: both halves of `"<provider>/<model>"`, or `undefined` when either is empty. ACP rejection and the failure mode stay at the call sites. |
| `@lukstei/dsh-util/time` | `formatAge(timestamp, now?)`: "just now" under a minute, then "Nm ago", "Nh ago", "Nd ago", floored; `formatCompactAge` renders the same buckets as "now"/"Nm"/"Nh"/"Nd". The review card keeps its `Intl` form. |
| `@lukstei/dsh-util/hack/plugin-record` | `appendPluginRecord(session, write)`: append a plugin record as the `command/run` + optional `command/done` pair, with the user source slot, the `<name>-<uuid>` default id and run-before-done ordering. Host-only; the record name, payload, id and done text stay at the call site. |
| `@lukstei/dsh-util/hack/git-review-record` | The `git-review` record a presented card lives on: `GIT_REVIEW_RECORD`, `gitReviewCommandId(callId)`, `gitReviewArgs(turn, callId, scope, origin?)`, `gitReviewDoneText(scope)`, `gitReviewArgsSchema`, `reviewOriginSchema`, `ReviewOrigin` (the source session and turn of a copied card). Shared by the plugin that writes the card and the one that copies it across a handoff. |
| `@lukstei/dsh-util/json` | `parseJson` (malformed text yields `undefined`, any other throw propagates), `isRecord`, `asRecord`. The persisted-`args` read every plugin repeats. |
| `@lukstei/dsh-util/scratch` | `SCRATCH_ROOT` (`.agents/scratch`), `scratchDirectory(root, sessionId)`. Pure strings with no `node:path`, so a client bundle can address a session's scratch directory. |
| `@lukstei/dsh-util/shell` | `tokenizeRange`, `tokenizeCommand`, `joinShellArgv`, `quoteShellScript`, `ShellToken`. Quote-aware tokenizing and quoting. |
| `@lukstei/dsh-util/text-cap` | `capText(text)`: the first 500 and last 1,500 characters of long message text, shared by stored Sidecar text and goal title requests. |
| `@lukstei/dsh-util/sidecar/types.ts` | Sidecar card, patch and state schemas and types, the `sidecar*` record names, and the `sidecar` session-projection augmentation |
| `@lukstei/dsh-util/sidecar/state.ts` | `initialSidecarState`, `foldSidecarEvent`, `itemKey`, `lockedLanguage` |
| `@lukstei/dsh-util/sidecar/seed.ts` | `buildHandoffArgs`: the carried card of a handed-off session as the `sidecar-handoff` `command/run` args |

Client modules: `useSelectionQuote`, `QuoteSource`, `QuoteButton`, `quote` (`quoteOf`, `quoteToComposer`, `formatQuoteContent`, `displayQuotePath`), `styles` (`installStyles`), `session-activity` (`classifySessionLane`, `sessionAlertOf`, `sessionActivityOf`, `subagentPendingInteraction`, the two label maps and `SESSION_ACTIVITY_CSS`) and `SessionActivityDot`; the transcript reveal helpers live in the `chat-dom` hack and are re-used from there. The Git review UI (file list, file review, code view, review card, lazy file loading, relative time, unified diff) lives in [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md).

Client bundles that use the components must register the exported `paneCss` plugin from `@lukstei/dsh-util/hack/pane-css-inline` in their build, so the scoped CSS module ships inside the single DSH plugin script. The bundle of [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md) does this.

### Plugin dependencies

No plugin dependencies. Library; not mounted, no `inject`.

Used by (code imports): [`dsh-client-review-git`](../dsh-client-review-git/README.md), [`dsh-client-session-tabs`](../dsh-client-session-tabs/README.md), [`dsh-client-kanban`](../dsh-client-kanban/README.md), [`dsh-client-hint-quote`](../dsh-client-hint-quote/README.md), [`dsh-client-favicon`](../dsh-client-favicon/README.md), [`dsh-client-notify`](../dsh-client-notify/README.md), [`dsh-sidecar`](../dsh-sidecar/README.md), [`dsh-session-handoff`](../dsh-session-handoff/README.md), [`dsh-schedule-script`](../dsh-schedule-script/README.md), [`dsh-yaml-workflow`](../dsh-yaml-workflow/README.md), `dsh-jev-approval`, and [`dsh-scratch-dir`](../dsh-scratch-dir/README.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

- [src/types.ts](src/types.ts): plain TypeScript contracts for host Git reads and sidebar rendering.
- [src/review.ts](src/review.ts): schemas and formatting helpers.
- [src/paths.ts](src/paths.ts): lexical path resolution and containment (`~` expansion, `isPathWithin`).
- [src/folds.ts](src/folds.ts): the named `command/run` scan and the `skill` call predicate.
- [src/approval-record.ts](src/approval-record.ts): the client-safe `session-tool-approvals` record name.
- [src/approvals.ts](src/approvals.ts): the shared once-per-tool approval fold and the `session-tool-approvals` handoff carry payload.
- [src/decisions.ts](src/decisions.ts): typed decision questions, answer mapping, the `DecisionProvider` interface, the wire request builder and the pure response validator.
- [src/jev-decisions.ts](src/jev-decisions.ts): the deliberate I/O exception for the decision model — the Jev/OpenRouter HTTP provider with the caller-supplied API key, timeout and bounded retry. It imports the pure contract from `src/decisions.ts`; credential lookup, logging and thresholds stay in the plugins.
- [src/json.ts](src/json.ts): persisted-JSON parsing and the record guards.
- [src/model-route.ts](src/model-route.ts): the `provider/model` split.
- [src/time.ts](src/time.ts): the coarse age phrase the plugin surfaces share.
- [src/text-cap.ts](src/text-cap.ts): the shared 2,000-character message-text cap (first 500, last 1,500) used by Sidecar's stored text and goal title requests.
- [src/hack/](src/hack/): the workaround segment, one file per gap. [`plugin-record.ts`](src/hack/plugin-record.ts) is the one writer that appends a plugin record as a `command/run` + optional `command/done` pair; [`git-review-record.ts`](src/hack/git-review-record.ts) holds the content (record name, command id, args and done text) of a presented review card; [`pane-css-inline.ts`](src/hack/pane-css-inline.ts) is the build plugin that compiles the CSS module with `lightningcss` and exports `cssText` plus scoped class names. [`chat-dom.ts`](src/hack/chat-dom.ts) owns the Chat markup markers and the two reveal steps; [`peer-address.ts`](src/hack/peer-address.ts) reads the transport peer; [`session-log-refold.ts`](src/hack/session-log-refold.ts) reads the whole raw log; [`client-sessions.ts`](src/hack/client-sessions.ts) resolves the merged client session service; [`conversation-draft.ts`](src/hack/conversation-draft.ts) owns the private draft value; [`acp-permission.ts`](src/hack/acp-permission.ts) recognizes the adapter's permission prefix; [`subagent-hierarchy.ts`](src/hack/subagent-hierarchy.ts) defines the delegated-work facts; [`turn-idle-debounce.ts`](src/hack/turn-idle-debounce.ts) owns the stop debounce; [`method-override.ts`](src/hack/method-override.ts) owns the method capture/restore and the document link filter; [`link-context-menu.ts`](src/hack/link-context-menu.ts) captures the native link context-menu gesture; [`conversation-pane-phase.ts`](src/hack/conversation-pane-phase.ts) derives the embedded pane phase; [`cordis-inactive-context.ts`](src/hack/cordis-inactive-context.ts) detects Cordis context inactivation errors; [`execution-harness.ts`](src/hack/execution-harness.ts) resolves the `dsh` or `acp` harness from a route/provider string; [`session-id-schema.ts`](src/hack/session-id-schema.ts) provides the Zod schema for `SessionId`; [`session-title-record.ts`](src/hack/session-title-record.ts) appends one provider-sourced session title outside a registered provider; [`tool-argument-slots.ts`](src/hack/tool-argument-slots.ts) resolves aliased tool argument keys. [`catalog.spec.ts`](src/hack/catalog.spec.ts) enforces the headers and the catalog drift.
- [scripts/upstream-hacks.ts](scripts/upstream-hacks.ts): private inventory command (`pnpm --filter @lukstei/dsh-util run hacks`; `-- --comments`, `-- --json`, `-- --layer <value>`) over the `@dsh-hack` headers and `non-source.hacks.txt`; it and the non-source file are excluded from the published files (`files` negates both), and the command is not part of `verify`.
- [src/scratch.ts](src/scratch.ts): the shared scratch root and the one-segment session-directory join.
- [src/shell.ts](src/shell.ts): quote-aware tokenizing, argv joining and `quoteShellScript`.
- [src/sidecar/](src/sidecar/): the Sidecar card contract (`types.ts`: schemas, record names, projection augmentation), the pure event fold (`state.ts`) and the handoff seed (`seed.ts`). Pure: no `ctx`, no session writes, no plugin imports.
- [src/client/](src/client/): the shared selection-quoting components and hook. `useSelectionQuote` reports a selection (text, range, popup position).
- `src/hack/chat-dom.ts`: the two DOM steps that reveal a row in a transcript the consumer does not own, plus the markup facts they and the quote components depend on. Chat hides collapsed groups with `hidden="until-found"` and listens for `beforematch`, so the helper dispatches that event for every hidden ancestor; the scroll helper also dispatches it on the transcript scrollport itself when the row is mounted but off-screen, because Chat stops its tail-follow only on that reading intent, and then walks up to the scrollport and adjusts its `scrollTop` instead of calling `scrollIntoView`, which would also move a host page. Each scrollport re-reads the row's rect, so an inner scrollable block does not throw the outer centering off. Both helpers are no-ops on markup without these attributes. The same file names the flow, composer, conversation, code-row and quote markers, so a consumer imports a name instead of copying a literal.
- Quoting: `<QuoteSource kind="markdown" | "code" | "diff" path cwd>` marks a file view with `data-quote` and `data-quote-path` and adds the mouse Quote text button. Plugins are bundled separately, so these two attributes are the whole contract: the F4 hint plugin reads them. `quoteOf(range, text, cwd)` is the one place that derives path and lines: none for Markdown, row numbers for code, and for diffs the new-file lines from the hunk headers (`old a–b` for a removal-only pick), dropping the marker column when every picked row is unchanged. `diffRowLines` is the single row-to-file-line mapping: `quoteOf` uses it, F4 uses it to skip header rows, and a diff `QuoteSource` writes it to `data-file-line` so the gutter shows file lines instead of upstream's row count. `data-quote-path` is absolute; `quoteOf` shortens it with `displayQuotePath` against `cwd`, the folder of the session receiving the quote, which may differ from the folder of the view.

Persisted state: none. Runtime deps: `@deepseek-ai/dsh-typert-protocol`, `zod`; UI primitives come from `@deepseek-ai/dsh-client-ui-primitives` at the consumer.

Tests: every runtime module has a sibling spec, and `verify` enforces per-file coverage thresholds (100% on the pure and build modules, 90/85 on `src/client`). The documentation, admission, testing and coverage rules live in `AGENTS.md` in the private monorepo.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Consumer plugins in this monorepo: [`@lukstei/dsh-client-review-git`](../dsh-client-review-git/README.md), [`@lukstei/dsh-client-session-tabs`](../dsh-client-session-tabs/README.md), [`@lukstei/dsh-client-kanban`](../dsh-client-kanban/README.md), [`@lukstei/dsh-client-hint-quote`](../dsh-client-hint-quote/README.md), [`@lukstei/dsh-client-favicon`](../dsh-client-favicon/README.md), [`@lukstei/dsh-client-notify`](../dsh-client-notify/README.md), [`@lukstei/dsh-sidecar`](../dsh-sidecar/README.md), [`@lukstei/dsh-session-handoff`](../dsh-session-handoff/README.md), [`@lukstei/dsh-schedule-script`](../dsh-schedule-script/README.md), [`@lukstei/dsh-yaml-workflow`](../dsh-yaml-workflow/README.md), and [`@lukstei/dsh-scratch-dir`](../dsh-scratch-dir/README.md).

<a id="model-experience"></a>
## Model Experience

No model-visible surface. This package adds no tools, prompt text, or context to the model.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

None.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, typecheck and the coverage-thresholded tests. There is no build step.

</details>
