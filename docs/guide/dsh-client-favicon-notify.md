---
title: Tab icon and notifications
description: Read agent status from a pinned tab, and get desktop alerts and a chime when an agent stops or asks.
---

# Tab icon and notifications

> Read agent status from a pinned tab, and get desktop alerts and a chime when an agent stops or asks.

[`@lukstei/dsh-client-favicon`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-favicon#readme) · [`@lukstei/dsh-client-notify`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-notify#readme)

<DemoFrame scene="dsh-client-favicon-notify" />

## What it does

- Draws the browser tab icon as a ring of eight ticks: green for running sessions, orange for sessions waiting in review, a red centre dot when an agent waits on you.
- Shows a desktop notification when an agent stops, asks a question or needs a tool approval.
- On Chrome or Edge, an approval notification also carries **Allow** and **Reject** actions so you can answer it from Notification Center.
- Plays a short chime with each alert: an attention chime for a question or approval request, a two-note chime when a session stops, and a rising three-note all-done chime when the last running session stops.
- Sets the app-icon badge of the installed app to the number of sessions in progress.
- Alerts you when a subagent asks a question or needs an approval. A subagent finishing stays quiet, as do runs that produce no chat message and tabs you are looking at.

## How to use

1. Install both packages and restart the harness.
2. Open DSH and click anywhere on the page once. The browser asks to allow notifications; choose Allow.
3. Start agents and switch to another tab. The DSH tab icon shows how many sessions run and wait.
4. When a banner appears (for example `Agent stopped` or `Tool approval requested: bash`), use **Allow** or **Reject** on an approval banner, or click the banner to return to DSH.

## Controls & gestures

::: details Tab icon

The icon has no click behaviour. It is a status display.

| Where | Gesture | Result |
|---|---|---|
| Tab icon, green ticks | look | One tick per running session, filled from the bottom |
| Tab icon, orange ticks | look | Sessions in the Kanban review lane, filled from the top into free ticks |
| Tab icon, red centre dot | look | At least one session has a pending approval, question or other request |
| Tab icon, orange centre dot | look | More review sessions than free ticks (red wins when both apply) |
| Tab icon, no ticks | look | Nothing running, nothing waiting; your normal icon is restored |

:::

::: details Desktop notification

| Where | Gesture | Result |
|---|---|---|
| Page, first interaction | click, tap or key press | Browser permission prompt for notifications, if not decided yet |
| Notification banner | click | Focuses an open DSH window, or opens a new one at `/` if none is open |
| Notification banner, **Allow** action (Chrome or Edge) | click | Answers the pending approval with `allowed-once` without focusing DSH; closes the banner |
| Notification banner, **Reject** action (Chrome or Edge) | click | Answers the pending approval with `rejected` without focusing DSH; closes the banner |
| Notification banner | dismiss (OS control) | Closes it; no other action |

The banner title is the session title (falling back to `DeepSeek Harness`) and the body is `Agent stopped`, `Tool approval requested: <tool>`, `Question: <question>` or `Action required: <kind>`. Approval actions appear in the notification's actions/options area.

:::

## Settings you might change

The favicon plugin has no options. In `@lukstei/dsh-client-notify`, you can toggle desktop banners (`notifications`) and chimes (`sound`) independently per event type (`stop`, `permission`, `question`, `error`) in your profile's `cordis.patch.yml`. All flags default to `true`. For example, to keep chimes always on while showing desktop banners only for approvals:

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

See the [favicon README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-favicon#readme) and [notify README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-notify#readme) for details.

## Works with

- Kanban ([`@lukstei/dsh-client-kanban`](/guide/dsh-client-kanban)) supplies the review count for the tab icon. The app badge counts in-progress sessions on its own, with or without Kanban.
- Installing DSH as a web app (using DSH's built-in PWA support) is needed for the app-icon badge.
- Requires the web client; the two packages work independently of each other.

## Good to know

- The favicon plugin only changes the browser tab icon, so DeepSeek Harness must run in a browser tab with the web profile for it to take effect.
- Neither the banner nor the chime fires while the DSH tab is focused and visible on desktop.
- Clicking a banner focuses the open DSH window and switches to that notification's session (if no DSH window is open, it opens `/`).
- A stop alerts only if the agent wrote a chat message in the last minute, and not if it restarts within 3 seconds. Each request alerts once.
- A stop banner replaces the previous stop banner for the same session. Approval banners replace the previous approval banner for the same session and stay until handled (macOS settings can still turn them into temporary banners).
- The all-done chime plays when no other session is still running; a session waiting for your input does not count as running.
- Only ordinary approval requests (including binary ACP permissions re-routed through DSH's approval path) have **Allow** / **Reject** actions. Question-style approvals, ACP fallback permission questions, generic questions and errors remain plain; Safari and the plain notification fallback show no actions. Clicking an action after the request has gone does nothing; if no DSH window is open, it opens DSH without applying the old answer.
- Plan reviews do not notify. Browsers differ in whether they show a changing tab icon, and the app badge needs the app installed.
- Model Experience: adds nothing to the agent's context.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-favicon @lukstei/dsh-client-notify
```
