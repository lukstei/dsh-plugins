---
title: Install and workflow
---

# Install and workflow

Plugins that turn the DeepSeek Harness (DSH) web client into a multi-agent workspace, plus a few standalone utilities. This page is the user guide: what each plugin does, how to use it, and which click or key does what. Package READMEs hold the technical reference (config fields, services, internals).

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

Then start DSH (for example `dsh web`), switch the sidebar to the Kanban list, and start a task. You need DSH and Node 24.22.3 or 26.13.1 or newer. Plugin versions follow `<dsh-version>.<n>`; upgrade DSH and the plugins together. Utilities and the [Sidecar card](/guide/dsh-sidecar) (`@lukstei/dsh-sidecar`) install the same way and work on their own.

## The workflow in five steps

1. **Focus.** The [Kanban sidebar](/guide/dsh-client-kanban) lists only running sessions and those waiting for you, instead of every session. The board is there when you want to plan tasks.
2. **Run in parallel.** Move between running sessions from the [Kanban sidebar](/guide/dsh-client-kanban); each one fills the view, with files and reviews stacked on top.
3. **Spot attention requests.** The [tab icon and desktop notifications](/guide/dsh-client-favicon-notify) tell you when an agent stops or waits for approval.
4. **Review.** Inspect the [diff of a commit the agent presents](/guide/dsh-client-review-git) without leaving the session and quote lines back to the agent.
5. **Hand off or close.** Start a [fresh session with a brief](/guide/dsh-session-handoff) when context fills up, or move the card to Done.

See the [gesture cheat sheet](/guide/cheat-sheet) and the [FAQ](/guide/faq).
