# @lukstei/dsh-session-ref

## Summary

Opens `dsh://ref` Markdown links in a session transcript: resolves the linked phrase in the current session first and then in its handoff parent chain, scrolls the matching message into view, highlights the phrase, and opens a parent session in a Session Tabs subwindow.

## Table of Contents

- [End user guide](#end-user-guide)
- [Use this package](#use-this-package)
- [Plugin dependencies](#plugin-dependencies)
- [Link formats](#link-formats)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="end-user-guide"></a>
## End user guide

Reference older context from a handoff chain without searching for it by hand. A Markdown link to `dsh://ref` jumps to its phrase, cycles through matches in a floating match bar, and opens the handoff parent session as a window when the match lives there. Full guide with the controls: [lukstei.github.io/dsh-plugins/guide/dsh-session-ref](https://lukstei.github.io/dsh-plugins/guide/dsh-session-ref).

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-session-ref
```

1. Install the package into the profile and restart the harness.
2. Open a session containing a `dsh://ref` link (or write one in a prompt or reply).
3. Click the link; use the floating bar's **Prev** (older) and **Next** (newer) buttons, or its keyboard shortcuts, to move between matches.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-session-ref`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts `id: session-ref` with no configuration.

The Host plugin registers the `sessionRef.resolve` Typert Remote method. The Client plugin mounts that contract, intercepts `dsh://ref` links in the capture phase, and drives the match bar. The optional Session Tabs service (`@lukstei/dsh-client-session-tabs`) opens a parent session; without it, jumps within the current session still work and a parent-session match reports that its window cannot be opened.

### Plugin dependencies

Host (`inject`): `sessionQuery`, `remoteAccess`, `typert`.

Client (`platform: web`, `immediately: true`): declares `dsh.client.inject` for `@deepseek-ai/dsh-api-gateway`, `@deepseek-ai/dsh-api-remotes`, `@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-client-ui-chat`, and `@deepseek-ai/dsh-client-ui-conversation`.

| Side | Required `inject` | Optional / Runtime |
| --- | --- | --- |
| Host | `sessionQuery`, `remoteAccess`, `typert` | None |
| Client (root) | `sessions`, `remote`, `uiConversation` | `sessionTabs` in a nested sub-plugin (`@lukstei/dsh-client-session-tabs`) for opening handoff parents in windows; the `chat` target of `uiConversation` supplies best-effort `beforeSeq` and row lookup |

Code imports (no mount): [`@lukstei/dsh-util`](../dsh-util/README.md) (`hack/session-id-schema`, `ref-link`, `phrase`, `parent-session`, `hack/chat-dom`, `hack/client-sessions`, `hack/method-override`, `client/quote-match.ts`, `client/styles.ts`), plus a type-only import of `@lukstei/dsh-client-session-tabs/client-contract`.

### Link formats

Upstream Markdown rendering passes `dsh://` URLs through; the Client plugin parses them as follows.

| Format | Meaning |
| --- | --- |
| `[exact snippet](dsh://ref)` | The label text, trimmed, is the phrase to find. |
| `[label](dsh://ref?q=<encoded>)` | The `q` parameter is the phrase; the label is display text. |
| `[label](dsh://ref?q=<encoded>&role=assistant)` | Restrict matches to `user` or `assistant` messages. |
| `[label](dsh://ref?session=<id-or-prefix>&seq=<n>&q=<optional>)` | Optional session/seq jump target; `<id-or-prefix>` accepts a full `SessionId` or a unique 8+ hex prefix (optional `session-` prefix) matched strictly within this session and its handoff parents. A non-message `seq` snaps deterministically to the previous searchable message (or the first message if before it). Verified for access before falling back to phrase search. |

Malformed optional fields are ignored; a link with neither a non-empty phrase nor a valid session/seq pair is not treated as a reference link.

### Behavior

- Walks from `originSessionId` through handoff parents (`source.kind === "handoff"`, with the legacy instruction-line fallback), using a visited set and a `maxParents` bound (default 10, max 20). A missing, unauthorized, cyclic or over-depth parent stops the walk and sets `truncatedLineage`.
- Calls `ctx.remoteAccess.allows({ kind: "session", id })` for every session it inspects: origin, each parent, and a direct target. Unauthorized parents are not read.
- Reads each session's append-origin `user/message` (`source.kind === "user"`) and `assistant/message` text (the current and shadowed model surface, excluding replacement copies), matching whole words with the same FTS5 `unicode61` folding as session search (diacritics and Greek final sigma folded, punctuation between words ignored). Tool calls, reasoning and injected context are excluded.
- Returns hits newest-first within each session, then older parents outward, with `limit` (default 50, max 100) and `hasMore`.
- Applies `beforeSeq` only to the origin session (`event.seq < beforeSeq`), so a phrase repeated later does not pull the jump past the clicked message.
- Reads sessions directly through `sessionQuery.observeSession` (which owns the bounded revision-keyed cold-session LRU cache) without keeping an unbounded text cache of its own.
- The Client uses a generation token and an `AbortController` per click, so a newer click supersedes an older RPC and jump cleanly. `event.preventDefault()` runs before the RPC so a failure never falls through to the browser.
- Paints matches with wrapped text spans (`[data-session-ref-match]` with `start`/`end` outer corner rounding and opaque pre-blended tint), reveals collapsed Chat ancestors, and centers the range in the transcript scrollport. On click, it jumps to the earliest match in the returned hits (or the explicit target when `session`/`seq` is given). The floating bar anchors near the active match (clamped inside the transcript scrollport), shows `1 / N` (earliest to latest, with `+` while `hasMore`), icon buttons for **Previous** (older, `↑` / `Shift+Enter`), **Next** (newer, `↓` / `Enter`), **Back to original link** (closes any parent window opened by the jump, centers the clicked link in the transcript, and dismisses the bar), and **Dismiss** (`Esc`). Zero hits show `No match found for "…"` and mention truncated lineage when applicable.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
| --- | --- |
| [src/index.ts](src/index.ts) | Host entry: mounts `SessionRefService`. |
| [src/host-service.ts](src/host-service.ts) | Lineage walk, access checks, beforeSeq/role filtering, snippets and direct target hits. |
| [src/remote.ts](src/remote.ts) | Strict request/result Zod schemas, `sessionRef.resolve` Typert descriptor and Client namespace augmentation. |
| [src/client/index.ts](src/client/index.ts) | Client entry: mounts the Remote contract, wires sessions, `uiConversation`, optional `sessionTabs`, styles and the navigator. |
| [src/client/navigator.ts](src/client/navigator.ts) | Capture-phase link handling, resolution, generation/abort control, subwindow switching, retry loop, highlight and scrolling. |
| [src/client/bar.ts](src/client/bar.ts) | Floating match bar DOM, parent badge, buttons and keyboard shortcuts. |
| [src/client/ref-jump.ts](src/client/ref-jump.ts) | Chat node and transcript row lookup, wrapped-span match highlight. |
| [src/client/styles.ts](src/client/styles.ts) | Plugin-scoped stylesheet registered through `installStyles`. |
| [Shared ref link parser](../dsh-util/src/ref-link.ts) | `parseRefLink(href, labelText)` restores branded session/seq values at the URL boundary. |
| [Shared phrase matcher](../dsh-util/src/phrase.ts) | `findPhrase(text, query)` used by the Host resolver and Kanban search. |
| [Shared handoff parent fold](../dsh-util/src/parent-session.ts) | `foldParent`, `parentSessionId` and the legacy instruction check shared with Handoff. |
| [Shared quote/DOM matcher](../dsh-util/src/client/quote-match.ts) | `quoteWords`, `phraseRanges` and chrome detection used by the match highlighter. |

</details>

-----

<a id="model-experience"></a>
## Model Experience

- **Main session agent:** Zero tools, zero system-prompt text, and no model calls. The plugin only resolves links clicked by the user through the host-side session reader.
- **Context cost:** None. Session content is read on demand for a clicked reference and is not added to model context.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Opening a handoff parent in a floating subwindow requires `@lukstei/dsh-client-session-tabs`; the native host Session panel has no subwindows and reports that the parent window cannot be opened.
- `beforeSeq` is best-effort: it is sent only when the clicked link sits in a row whose Chat node key resolves to an integer `anchorSeq` in the mounted Chat snapshot.
- A phrase search matches only human `user/message` events (`source.kind === "user"`) and `assistant/message` text; handoff notices, tool calls and reasoning are intentionally excluded.
- Lineage traversal stops at the first missing, denied, cyclic, or beyond-`maxParents` parent and reports `truncatedLineage` rather than failing the request.
- Matching is phrase-only (whole words in order with punctuation ignored); there is no fuzzy or regex syntax. An exact `session`/`seq` hint is a hint: an unavailable or unauthorized target falls back to phrase search when `q` is present.
- The plugin is not auto-mounted into a user profile by installing this package in the workspace; add it to the profile (or accept its `cordis.patch.yml`) as usual.
