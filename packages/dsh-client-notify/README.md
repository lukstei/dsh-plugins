# @lukstei/dsh-client-notify

## Summary

Alerts you when an agent stops or needs input. It shows a desktop notification, plays a short synthesized chime, and sets the installed PWA's app-icon badge. For anyone who leaves the DSH tab in the background.

## Table of Contents

- [End user guide](#end-user-guide)
- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="end-user-guide"></a>
## End user guide

Alerts you when an agent stops or needs input, with a desktop notification, a chime and an app-icon badge. Useful when DSH sits in a background tab. Full guide with demo and controls: [lukstei.github.io/dsh-plugins/guide/dsh-client-favicon-notify](https://lukstei.github.io/dsh-plugins/guide/dsh-client-favicon-notify).

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-notify
```

1. Install and restart the harness.
2. Open DSH, click anywhere and allow notifications.
3. Start an agent and switch tabs; use Allow/Reject on an approval banner, or click the banner to focus that session.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-client-notify`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: client-notify
      name: '@lukstei/dsh-client-notify'
```

The package has a host part and a client part:

- Host (`inject: webServer`): serves the Service Worker script at `/sw.js` and `/tsctl/sw.js` with `service-worker-allowed: /` and `cache-control: no-cache`. Both routes declare `auth: anonymous`: the script is static and holds no session data.
- Client (`platform: web`, `immediately: true`): needs `remote`, `remote.session`, `sessions`, `uiSession`, `uiSession.sessionStatus`, `uiWorkspace`.

### Configuration

Both `notifications` (desktop banners) and `sound` (synthesized chimes) are volatile synced config objects with the same four event flags, all defaulting to `true`. Changes update live without remounting the client plugin.

```yaml
- id: client-notify
  config:
    notifications:
      stop: false
      permission: true
      question: false
      error: false
    sound:
      stop: true
      permission: true
      question: true
      error: true
```

| Key | Type | Default | Event |
|---|---|---|---|
| `notifications.<event>` | `boolean` | `true` | Show a browser/desktop notification for `<event>` (`stop`, `permission`, `question`, `error`). |
| `sound.<event>` | `boolean` | `true` | Play the synthesized chime for `<event>` (`stop`, `permission`, `question`, `error`). |

If a Host build sends no synced config value, each channel falls back to `true` for every event.

### Plugin dependencies

Server-side and client-side entries.

**Server-side** (`inject: webServer`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `webServer` | Required | @deepseek-ai/dsh-host-webserver | Plugin stays pending; never applies. `/sw.js` and `/tsctl/sw.js` are not served, so the Service Worker cannot register. |

**Client-side** (`inject`: `remote`, `remote.session`, `sessions`, `uiSession`, `uiSession.sessionStatus`, `uiWorkspace`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `remote`, `remote.session` | Required | @deepseek-ai/dsh-api-remotes / @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. No notifications. |
| `sessions`, `uiSession`, `uiSession.sessionStatus` | Required | @deepseek-ai/dsh-api-session-controller, @deepseek-ai/dsh-client-ui-session, @deepseek-ai/dsh-client-ui-session-status | Plugin stays pending; never applies. |
| `uiWorkspace` | Required | @deepseek-ai/dsh-client-ui-workspace | Plugin stays pending; never applies. Used to focus the session when clicking a notification. |
| `sessionTabs` | Optional | @lukstei/dsh-client-session-tabs | When mounted, notification clicks call `sessionTabs.select(sessionId)` to switch tabs instead of opening a side window via the intercepted `uiWorkspace.openSession`. |

### Triggers

| Event | Notification text | Sound |
|---|---|---|
| Session stops running | Title: session `displayTitle`; body: `Agent stopped` | `sessionDone`, or `allDone` when no other session is running |
| Pending typed approval (`kind: "approval"`) | Title: session `displayTitle`; body: `Tool approval requested: <tool name>`; **Allow** / **Reject** actions | `attention` |
| Pending ACP permission question or approval-intent question | Title: session `displayTitle`; body: `Tool approval requested: <tool name or first question>`; no actions | `attention` |
| Pending question | `Question: <first question>` | `attention` |
| Any other pending interaction kind except `plan-review` | `Action required: <kind>` | `attention` |

Rules:

- Stop notifications are debounced by 3 s. A session that starts running again inside that window stays silent, so workflow steps and chained turns do not alert.
- A stop plays `allDone` instead of `sessionDone` when no other session has `running === true`. A session waiting for input does not count as running. The reporting session itself is excluded.
- A stop notifies only if the session appended a `user/message` or `assistant/message` within the last 60 s. Runs that append no chat message (command-driven work) stay silent. A failed events read fails open and notifies.
- A session with running subagents does not notify. When the last subagent stops, the parent is checked with the same debounce.
- Approvals and questions notify from any session, subagents included. Each interaction key notifies once.
- On desktop, neither the banner nor the chime fires while the tab has focus and is visible (`document.hasFocus() && !document.hidden`). On touch devices (`pointer: coarse` or `maxTouchPoints > 0`) this check is skipped.
- A notification needs `Notification.permission === 'granted'`. The chime plays whenever `sound.<event>` is `true` (and the desktop focus check passes).
- Only typed `PendingApproval` interactions get action buttons: ordinary tool approvals and binary ACP permissions re-routed through `approval/request`. **Allow** answers `allowed-once`; **Reject** answers `rejected`. An action click answers without focusing DSH and is ignored if that interaction is no longer current. If no DSH window is open, it opens `/` instead of replaying the stale approval.
- Question-style approval intents, generic questions, plan reviews, ACP fallback permission questions, and errors get no action buttons. Existing plain alerts stay as they are.
- Stop alerts use `tag: "stop:<sessionId>"` with `renotify: true`; approval alerts use `tag: "approval:<sessionId>"` with `renotify: true` and `requireInteraction: true`. The notification title is the session's `displayTitle`, falling back to `DeepSeek Harness`.
- Action buttons and rich options require the Service Worker path and Chromium/Edge on macOS (shown in the notification's actions/options area). Safari receives a plain notification; the `new Notification()` fallback is always plain.

### Permission and Service Worker

On start the client registers `/sw.js` (scope `/`, falling back to `sw.js`). If notification permission is `default`, it requests permission on the first `click`, `touchend` or `keydown`. Notifications go through the Service Worker registration (`showNotification`) when one is ready within 300 ms, else `new Notification()`. Clicking a notification focuses an existing DSH window and switches to that notification's session via `uiWorkspace.openSession(sessionId)` (or opens `/` when no window is open). Approval actions post a validated decision message from the Service Worker to open window clients.

### App icon badge

The badge (`navigator.setAppBadge`) shows top-level sessions that are working and not waiting on the user. A session with a pending interaction is excluded, child sessions are not counted directly, and a parent counts once while any of its subagents is active. It is independent of Kanban. It is cleared at 0 (including at startup, so a number from the previous run does not stick) and on unload. The browser rejects the call when the app is not installed or permission is missing; the error is ignored. iOS shows the badge only after notification permission is granted.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [src/config.ts](src/config.ts) | Shared `NotifyConfig` / `NotifyEventsConfig` types and `DEFAULT_NOTIFY_EVENTS` |
| [src/index.ts](src/index.ts) | Host: `Config` schema (`notifications` and `sound`), `SERVICE_WORKER_SCRIPT`, and the two exact routes |
| [src/client/index.ts](src/client/index.ts) | Client: stop debounce, interaction watcher, in-progress app-icon badge |
| [src/client/notify.ts](src/client/notify.ts) | Service Worker registration, permission lifecycle, notification display and plain fallback |
| [src/client/approval-actions.ts](src/client/approval-actions.ts) | Typed approval detection and action-message/decision mapping |
| [src/client/sound.ts](src/client/sound.ts) | Web Audio chimes |
| [src/client/badge.ts](src/client/badge.ts) | In-progress session count and `syncAppBadge` |

Chimes are oscillators, no audio files. `attention` plays two descending triangle notes (880 Hz then 523.25 Hz). `sessionDone` plays two ascending sine notes (329.63 Hz then 493.88 Hz) with a gentler 35 ms attack; the other notes attack over 15 ms. `allDone` plays three rising sine notes (523.25, 659.25 and 783.99 Hz). Each note sweeps up 1% into its pitch and decays to silence at its end. Note volumes are scaled by a 30% master volume (`DEFAULT_VOLUME = 0.3`). One `AudioContext` is created lazily, reused, and resumed when suspended. Audio errors are swallowed.

Stop detection listens to `api-session/status` on `remote`. Pending interactions come from `uiSession.sessionStatus`. Notification icon is `/favicon.svg`. The client listens on `navigator.serviceWorker` for `dsh-notify:action` messages, validates the current interaction key, and calls the approval's `answer` once.

The stop debounce and its subagent fan-in live in the shared `turn-idle-debounce` hack; the `acp-permission` predicate and the subagent hierarchy facts come from [`@lukstei/dsh-util`](../dsh-util/README.md) as code imports (no mount).

The Service Worker script handles `install` (`skipWaiting`), `activate` (`clients.claim`) and `notificationclick`. Default clicks focus an existing window or open `/`. An `approve` or `reject` click with valid `data.interactionKey` and `data.sessionId` posts a `dsh-notify:action` message to every window client without focusing; with no clients it opens `/`. Malformed data and unknown actions are ignored. Persisted state: none.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- DSH built-in PWA support: provides the PWA manifest and icons for installed-app badges.
- [`@lukstei/dsh-client-favicon`](../dsh-client-favicon/README.md): tab favicon status.

<a id="model-experience"></a>
## Model Experience

No model-visible surface. This package adds no tools, prompt text, or context to the model.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The Service Worker routes are fixed to `/sw.js` and `/tsctl/sw.js`. Other reverse-proxy prefixes are not served.
- Notification permission needs a user gesture, so no notification is shown before the first click, tap or key press.
- `plan-review` interactions do not notify.
- Action buttons only appear on typed `PendingApproval` interactions and only on the Service Worker path in Chromium/Edge; Safari and the constructor fallback show plain notifications. Question-style approvals and ACP fallback permission questions stay plain by design.
- A closed PWA cannot answer a pending approval; an action click opens DSH instead of replaying it. Stale or withdrawn approval actions are ignored.
- macOS presents Chromium notification actions through the notification's actions/options area; exact presentation follows macOS notification settings.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`pnpm run verify` runs Biome, build, typecheck and tests (specs live beside the sources in `src/`).

</details>
