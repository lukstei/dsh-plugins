---
title: Transcript and session ID copy
description: Copy a session transcript or id for a bug report.
---

# Transcript and session ID copy

> Copy a session transcript or id for a bug report.

[`@lukstei/dsh-debug`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-debug#readme)

## What it does

Use `/copy-transcript` to copy the session's events as JSON Lines for a bug report. Use `/copy-session-id` to copy its ID.

## How to use

1. Install the plugin.
2. Run `/copy-transcript` in the session you want to report.
3. Click **Copy transcript** in the result card, then paste into your report. For the session ID, run `/copy-session-id` and click **Copy session ID**.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Composer | slash command `/copy-transcript` | Opens a result card for copying the transcript as JSON Lines |
| Composer | slash command `/copy-session-id` | Opens a result card for copying the session ID |

## Settings you might change

None needed; defaults work.

## Works with

The clipboard belongs to the device where you open DSH. HTTPS and localhost support the browser Clipboard API. On other HTTP pages, clipboard access depends on the browser's support for the fallback.

## Good to know

- If the transcript is empty or you lose permission to read it, the result card shows a message and leaves your clipboard untouched.
- If a previous transcript card shows **Prepare transcript**, click it to load the session's current transcript.
- The transcript can contain prompts, file contents and secrets. Review it before sharing.
- Model Experience: adds nothing to the agent's context.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-debug
```
