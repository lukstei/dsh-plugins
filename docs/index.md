---
layout: home
title: "@lukstei/dsh-plugins user guide"
hero:
  name: "@lukstei/dsh-plugins"
  text: Run several coding agents in parallel
  tagline: Plugins for DeepSeek Harness that add a Kanban board, a focused session workspace, git review and deterministic workflows and schedules.
  image:
    src: /assets/hero-sidecar.webp
    alt: Sidecar card in the session workspace, showing the timeline and current turn
  actions:
    - theme: brand
      text: Install
      link: /guide/install
    - theme: alt
      text: Gesture cheat sheet
      link: /guide/cheat-sheet
    - theme: alt
      text: GitHub
      link: https://github.com/lukstei/dsh-plugins
features:
  - title: Kanban board
    details: The sidebar lists only running sessions and those waiting for you, not every session. The board plans tasks.
    link: /guide/dsh-client-kanban
  - title: Session workspace
    details: One session in a left-aligned, capped-width workspace, with files, reviews and related sessions stacked on top or beside it.
    link: /guide/dsh-client-session-tabs
  - title: Git review
    details: Review a presented commit without leaving the session and quote lines back to the agent.
    link: /guide/dsh-client-review-git
  - title: Tab icon and notifications
    details: Read agent status from a pinned tab and get alerts when an agent stops or asks.
    link: /guide/dsh-client-favicon-notify
  - title: Session handoff
    details: Continue a long session in a fresh one with a brief.
    link: /guide/dsh-session-handoff
  - title: Sidecar card
    details: See each session's goal, current request and problems at a glance.
    link: /guide/dsh-sidecar
  - title: YAML workflows
    details: Rerun a multi-step routine from a YAML file.
    link: /guide/dsh-yaml-workflow
  - title: Scheduled scripts
    details: Poll something in the background without spending tokens.
    link: /guide/dsh-schedule-script
  - title: Scratch folders and logger
    details: Small utilities for notes and logs.
    link: /guide/dsh-scratch-dir
---
