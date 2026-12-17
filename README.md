# @lukstei/dsh-plugins

[![Release](https://img.shields.io/github/v/release/lukstei/dsh-plugins?include_prereleases&label=release)](https://github.com/lukstei/dsh-plugins/releases)
[![npm](https://img.shields.io/npm/v/@lukstei/dsh-client-kanban?label=npm)](https://www.npmjs.com/search?q=%40lukstei%2Fdsh-)
[![CI](https://github.com/lukstei/dsh-plugins/actions/workflows/ci.yml/badge.svg)](https://github.com/lukstei/dsh-plugins/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Run several coding agents in parallel in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), spot which one needs you, and review their changes in the browser.**

![Sidecar card in the session workspace, showing the timeline and current turn](assets/screenshots/sidecar-card.webp)

**[Starter setup](#starter-setup)** · [User guide & demos](https://lukstei.github.io/dsh-plugins/) · [Standalone utilities](#standalone-utilities) · [Plugin catalog](#plugin-catalog)

## How it works

DeepSeek Harness (DSH) is an open-source agent harness with a web client. The starter set turns that web client into a multi-agent workspace:

1. **Focus.** The [Kanban sidebar](https://lukstei.github.io/dsh-plugins/guide/dsh-client-kanban) lists only running sessions and those waiting for you, instead of every session. The board is there when you want to plan tasks.
2. **Run in parallel.** Keep the session that needs you in focus and switch from the [Kanban sidebar](https://lukstei.github.io/dsh-plugins/guide/dsh-client-kanban); files and reviews stack on top of it.
3. **Spot attention requests.** The [tab icon and desktop notifications](https://lukstei.github.io/dsh-plugins/guide/dsh-client-favicon-notify) tell you when an agent stops or waits for approval.
4. **Review.** Inspect the [diff of a commit the agent presents](https://lukstei.github.io/dsh-plugins/guide/dsh-client-review-git) without leaving the session and quote lines back to the agent.
5. **Hand off or close.** Start a [fresh session with a brief](https://lukstei.github.io/dsh-plugins/guide/dsh-session-handoff) when context fills up, or move the card to Done.

**[Read the user guide with live demos and a gesture cheat sheet →](https://lukstei.github.io/dsh-plugins/)**

Each plugin is its own npm package. Install the full starter set below, or add standalone utilities as you need them.

## Philosophy

- **Minimal model impact.** Most of these plugins make you faster by changing the harness UI and leave the agent's context alone. Where I can, I avoid adding tools, prompt text, or instructions for the model. Keeping my agent's context small and free of conflicting instructions is one of my top priorities. Each plugin README has a "Model Experience" section that describes the text or UI the plugin adds for the model, along with its token and cache cost.
- **Unopinionated.** I built these plugins for my own setup, but I keep them generic so they don't assume a particular workload and fit your workflow too.
- **Intuitive.** If a plugin's behavior, a UI element, or a piece of text confuses you, [open an issue](https://github.com/lukstei/dsh-plugins/issues).
- **Built on DSH core.** I reuse or extend existing DSH features wherever I can. For example, `dsh-schedule-script` hooks into the native DSH scheduler and its UI and adds only the missing parts. When a DSH release fills a gap that one of my plugins covers, I plan to retire that plugin.
- **Breaking changes.** DeepSeek Harness is still in alpha, so a plugin release may change the UI or the config format. I try to avoid that. I don't break persisted session state unless an upstream DSH change forces it. I list breaking changes in the [release notes](https://github.com/lukstei/dsh-plugins/releases).

## Starter setup

You need DSH and Node 24.22.3 or 26.13.1 or newer.

Plugin versions follow `<dsh-version>.<n>`, where `<dsh-version>` is the DSH release they target and `<n>` counts plugin releases for that target (for example, `0.2.3-alpha.4.1` targets DSH `0.2.3-alpha.4`). You can update `<n>` on the same DSH version, and you should upgrade DSH and the plugins together when moving to a new DSH release.

I do not support mixing plugin and harness versions across DSH releases, though most plugins still work across nearby `0.2.x` builds. DSH changes plugin APIs between releases, so a newer plugin can fail on an older harness and an older plugin can break on a newer one. These packages declare `*` peer ranges and omit `engines.dsh`, so `dsh plugin add` does not block a mismatch at install time. Pin a matching release with `@lukstei/<package>@<dsh-version>.<n>` if you hit a conflict or your DSH install is behind `latest`.

**1. Install the Kanban workspace suite** into your profile (`web` or `desktop`):

```sh
dsh plugin --profile <web|desktop> add \
  @lukstei/dsh-client-kanban \
  @lukstei/dsh-client-session-tabs \
  @lukstei/dsh-client-review-git \
  @lukstei/dsh-client-hint-quote \
  @lukstei/dsh-client-notify \
  @lukstei/dsh-client-favicon \
  @lukstei/dsh-session-handoff
```

**2. Start DSH** (for example `dsh web`), switch the sidebar to the Kanban list, and start a task.

Each package ships a default `cordis.patch.yml`, so `dsh plugin add` mounts it with working defaults. If you want to customize Kanban link-tool instructions or handoff ring thresholds, override them in your profile `cordis.patch.yml`:

```yaml
- id: kanban
  config:
    linkTool:
      enabled: true # default
      instructions: >- # default
        Collect important links relevant to the session. Keep link labels concise and unambiguous.
        Give links directly related to the task negative priorities; give supporting context links zero or positive priorities.
        For context links, briefly explain their relevance in the label.
        Examples: "Task PR: lukstei/dsh-plugins #32", "Task Ticket: EXAMPLE-2", "EXAMPLE-333: Acceptance criteria".

- id: session-handoff
  config:
    defaults: { warmSoft: 100000, warmStrong: 150000 }
```

To remove a plugin, run `dsh plugin --profile <web|desktop> remove <package>`. The [DSH docs](https://deepseek-harness.github.io/deepseek-harness/) cover profiles and plugins in depth.

## Standalone utilities

These packages work without the Kanban workspace suite. Install any of them with `dsh plugin --profile <profile> add <package>`; each ships a default `cordis.patch.yml`, so it mounts with working defaults. Usage, examples and overrides are in the [user guide](https://lukstei.github.io/dsh-plugins/).

- **[Sidecar card](https://lukstei.github.io/dsh-plugins/guide/dsh-sidecar)** (`@lukstei/dsh-sidecar`): a cheap model keeps a status card per session. Sends nothing until you set its `model`.
- **[YAML workflows](https://lukstei.github.io/dsh-plugins/guide/dsh-yaml-workflow)** (`@lukstei/dsh-yaml-workflow`): run multi-step prompt routines from YAML with `/wf <file>`, with subagent fan-out, conditionals and approval gates. Includes example review, socratic and writing workflows.
- **[Scheduled background scripts](https://lukstei.github.io/dsh-plugins/guide/dsh-schedule-script)** (`@lukstei/dsh-schedule-script`): poll a condition on an interval without spending tokens; the agent wakes only when the script returns a prompt. Scripts run in the same sandbox as the agent's shell.
- **[Per-session scratch folders](https://lukstei.github.io/dsh-plugins/guide/dsh-scratch-dir)** (`@lukstei/dsh-scratch-dir`): a git-ignored `.agents/scratch/<session-id>` folder for plans, notes and throwaway scripts.
- **[File and stdout logger](https://lukstei.github.io/dsh-plugins/guide/dsh-log)** (`@lukstei/dsh-log`): route logger output to stdout or files with per-logger levels.

## Plugin catalog

| Plugin | Dependencies |
| --- | --- |
| [`@lukstei/dsh-client-kanban`](packages/dsh-client-kanban/README.md)<br>See only the sessions that need you: running ones and ones waiting for review | • **Optional:** `dsh-client-session-tabs` (the one-session main view + status dot)<br>• **Optional:** `dsh-client-favicon` (review ticks in tab ring)<br>• **Optional:** `dsh-client-notify` (review count in app badge) |
| [`@lukstei/dsh-client-session-tabs`](packages/dsh-client-session-tabs/README.md)<br>One session in a left-aligned, capped-width workspace, with files, reviews and related sessions stacked on top or beside it | |
| [`@lukstei/dsh-client-review-git`](packages/dsh-client-review-git/README.md)<br>Review a presented commit without leaving the session | • **Required:** `git` on host<br>• **Required to open a review:** `dsh-client-session-tabs` (review window) |
| [`@lukstei/dsh-client-notify`](packages/dsh-client-notify/README.md)<br>Get desktop alerts and a chime when an agent stops or asks | • **Optional:** `dsh-client-kanban` (includes review count in badge) |
| [`@lukstei/dsh-client-favicon`](packages/dsh-client-favicon/README.md)<br>Read agent status from a pinned tab | • **Optional:** `dsh-client-kanban` (orange review ticks) |
| [`@lukstei/dsh-client-hint-quote`](packages/dsh-client-hint-quote/README.md)<br>Quote a visible sentence into the composer with keyboard hints | |
| [`@lukstei/dsh-session-handoff`](packages/dsh-session-handoff/README.md)<br>Continue a long session in a fresh one | • **Optional:** `dsh-client-session-tabs` (handoff ring, model picker UI, the new session opens in place; `/handoff` works on host without it) |
| [`@lukstei/dsh-sidecar`](packages/dsh-sidecar/README.md)<br>See each session's goal, current request and problems at a glance | • **Required:** a model set in its config<br>• **Optional:** `dsh-client-session-tabs` (side panel; otherwise the native Session panel)<br>• **Optional:** `dsh-client-review-git` (opens presented commit diffs)<br>• **Optional:** `dsh-client-kanban` (Turn activity dot lane)<br>• **Optional:** `dsh-session-handoff` (carries timeline across handoffs) |
| [`@lukstei/dsh-yaml-workflow`](packages/dsh-yaml-workflow/README.md)<br>Rerun a multi-step routine from a YAML file | |
| [`@lukstei/dsh-schedule-script`](packages/dsh-schedule-script/README.md)<br>Poll something in the background without spending tokens | |
| [`@lukstei/dsh-scratch-dir`](packages/dsh-scratch-dir/README.md)<br>Give each session a git-ignored folder for notes and scripts | |
| [`@lukstei/dsh-log`](packages/dsh-log/README.md)<br>Write DSH logs to stdout or files per logger | |

Plugin names link to the technical README (config fields, service contracts). Each README starts with an "End user guide" section that links to the matching [user guide](https://lukstei.github.io/dsh-plugins/) entry.

## FAQ

Safety notes (scheduled scripts, scratch folders) are in the [user guide FAQ](https://lukstei.github.io/dsh-plugins/guide/faq).

## Development

```sh
pnpm install
pnpm run verify
```

Packages live in [`packages/`](packages/). This repository is generated from a private monorepo, so its history starts at the first release.

## License

[MIT](LICENSE)
