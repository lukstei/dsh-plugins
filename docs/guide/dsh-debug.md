---
title: Transcript and session ID copy
description: Copy a session transcript or id for a bug report.
---

# Transcript and session ID copy

> Copy a session transcript or id for a bug report.

[`@lukstei/dsh-debug`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-debug#readme)

## What it does

- `/copy-transcript` copies every event of the current session to your clipboard as JSON Lines.
- `/copy-session-id` copies the session id.
- Use them to attach a session to a bug report.

## How to use

1. Install the plugin.
2. In the session you want to report, type `/copy-transcript` in the composer and send it.
3. Paste the result into your bug report. Run `/copy-session-id` if you also need the id.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Composer | slash command `/copy-transcript` | Copies all session events as JSON Lines and reports `Copied <n> session events to clipboard` |
| Composer | slash command `/copy-session-id` | Copies the session id and reports `Copied session ID to clipboard` |

## Settings you might change

None needed; defaults work.

## Works with

Needs macOS, because the default clipboard writer uses `pbcopy`. On other platforms the commands report an error and copy nothing.

## Good to know

- With no events the transcript command reports an error and leaves your clipboard untouched.
- The transcript is the live in-memory session, not the persisted log. It can contain prompts, file contents and secrets, so review it before sharing.
- Model Experience: adds nothing to the agent's context.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-debug
```
