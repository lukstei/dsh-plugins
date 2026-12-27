---
title: YAML workflows
description: Rerun a multi-step routine from a YAML file.
---

# YAML workflows

> Rerun a multi-step routine from a YAML file.

[`@lukstei/dsh-yaml-workflow`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-yaml-workflow#readme)

<DemoFrame scene="dsh-yaml-workflow" />

::::: v-pre

## What it does

- Runs a multi-step prompt routine from a YAML file with `/wf`; each step goes to the agent in order.
- Takes typed arguments (`string`, `choice`, `bool`) so one file covers several variants.
- Supports conditionals, `print` steps that cost no tokens, and subagent steps that fan out over a list.
- Pauses at review gates until you resume, with optional feedback for the next step.
- Stops at a failed step instead of skipping ahead, and retries that step without redoing finished work.
- Keeps run state in the session, and recovers a run that a restart interrupted as paused at that step, so it can be resumed.

## How to use

1. Put a workflow file in `.agents/wf/` in your project or in `~/.agents/wf/`.
2. Run `/wf-validate <file>` to check it without running anything.
3. Start it with `/wf <file> key=value ...`. Text after the arguments becomes the `instructions` argument.
4. Follow progress in the workflow card in the chat.
5. When a gate pauses the run, optionally type feedback in the prompt box, then click **Resume**. Click **Discard** to drop the run.
6. When a step fails, the run pauses at that step. Fix the cause and click **Retry**; finished steps and finished subagents are kept.

```text
/wf review wait=true
/wf ./workflows/deploy.yaml environment=staging version="2.4.1"
```

A minimal workflow with an argument, a print step and a gate:

```yaml
name: 'Deploy to {{args.environment}}'
args: { environment: { type: choice, choices: [staging, production], default: staging } }
steps:
  - print: 'Deploying to {{args.environment}}'
  - prompt: 'Run migrations.'
    gate: 'Check the migration logs.'
  - prompt: 'Deploy.'
```

Three example workflows live in the package [`examples/`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-yaml-workflow/examples) folder. Copy one into `~/.agents/wf/` (or `.agents/wf/` in a project) and run it with `/wf <name>`:

- **[review](https://github.com/lukstei/dsh-plugins/blob/main/packages/dsh-yaml-workflow/examples/review.yaml)** (`/wf review`, `/wf review fix=false <scope>`): unified code review. Scopes the diff or folder, delegates a correctness review and an antipattern scan to subagents, triages the findings, optionally pauses at a gate (`wait=true`), then applies verified fixes (`fix=true`, default) or writes proposed PR comments (`fix=false`). Its prompts reference the optional `ponytail` and `no-ai-slop` skills.
- **[socratic](https://github.com/lukstei/dsh-plugins/blob/main/packages/dsh-yaml-workflow/examples/socratic.yaml)** (`/wf socratic`, `/wf socratic packages/foo`): context-free Socratic review. A subagent reads only the code or diff and asks up to 6 open questions, the parent agent answers them from code and history, pauses at a gate (`wait=true`, default), and applies accepted changes (`fix=true`).
- **[write](https://github.com/lukstei/dsh-plugins/blob/main/packages/dsh-yaml-workflow/examples/write.yaml)** (`/wf write <notes or draft>`): technical prose. Builds a grounded brief, drafts or extracts text, runs subagent substance and style audits, triages the edits, and writes the final text.

Step types at a glance (full schema in the [README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-yaml-workflow#readme)):

| Step | Written as | What happens |
|---|---|---|
| Prompt | `prompt: "..."` or a bare string | Sends the prompt and waits for the agent to finish |
| Print | `print: "..."` | Writes a message to the chat, no model call; long output starts collapsed to about five lines |
| Gate-only | `gate: "..."` | The gate text is the prompt, then the run pauses |
| Subagent | `subagent: true` or a model string, plus `output` | Runs the prompt in a subagent and stores its final reply; the subagent is told not to send interim messages |
| Foreach | `subagent` plus `foreach: "{{outputs.list}}"` | One subagent per list item, run concurrently |
| Conditional | `if: "{{args.flag}}"` on any step | Skips the step when false; supports `==`, `!=`, `!`, `&&`, and `||` (no parentheses; quote values containing `||` or `&&`) |

Run states shown on the workflow card:

| State | Badge | Meaning |
|---|---|---|
| `running` | Running... | A step is executing |
| `paused` | ❚❚ Paused | Stopped at a gate or interrupted; resume or discard |
| `paused` (failed) | ✕ Failed | A step failed; the card names the step and the error. Retry or discard |
| `completed` | ✓ Done | All steps finished |
| `aborted` | ✕ Aborted | Discarded or cancelled |

## Controls & gestures

::: details Slash commands

| Where | Gesture | Result |
|---|---|---|
| Composer | slash command `/wf <file> [key=value ...] [instructions]` | Starts a workflow; if the agent is busy, shows a Queued card and starts when the current turn finishes |
| Composer | slash command `/wf-resume [instructions]` | Resumes a paused workflow or retries the failed step; instructions go to the resumed step; an aborted run cannot be resumed |
| Composer | slash command `/wf-abort` | Discards the active or paused workflow, or cancels a queued `/wf` before it starts |
| Queued card | click Discard | Cancels the queued `/wf` before it starts (same as `/wf-abort`) |
| Composer | slash command `/wf-list` | Lists valid workflows in `.agents/wf` and `~/.agents/wf` with their parameters |
| Composer | slash command `/wf-validate <file> [key=value ...]` | Checks a workflow without running it |

:::

::: details Workflow UI

| Where | Gesture | Result |
|---|---|---|
| Composer toolbar **Resume** button (only while paused) | click | Sends `/wf-resume`; any text in the prompt box is sent as feedback and the draft clears once accepted |
| Composer toolbar **Resume** button | hover | Tooltip names the gate and the next step |
| Composer toolbar **Retry** button (only after a failure) | click | Sends `/wf-resume` to re-run the failed step; any text in the prompt box is sent as feedback |
| Composer toolbar **Retry** button | hover | Tooltip names the failed step and the last error |
| Workflow card, command path | hover | Tooltip shows the full path |
| Print step output in the chat (collapsed, long output) | click anywhere on it | Expands the output to full height; clicking the expanded output does not collapse it |
| Print step **Show more** / **Show less** button | click | Expands the output, or collapses it when expanded |
| Print step output | select text | A floating **Quote text** button appears and inserts the selection into the composer |
| Print step output | press `F4` | Labels its sentences and blocks for fast quoting (with the keyboard quote hints plugin) |

:::

## Settings you might change

`modelShortcuts` maps short names to full subagent model routes. It is empty by default. `subagentWith` lists the capabilities (`agents-md`, `skills`) that subagents keep; it is empty by default.

```yaml
config:
  modelShortcuts:
    fast: deepseek/deepseek-chat
    smart: acp-codex-acp/gpt-6.1-sol:high
```

A subagent step can then write `subagent: "@reviewer/fast"` or `subagent: "fast"`; the shortcut supplies the LLM provider, model and optional reasoning effort, while the step's own `model` shorthand can still add a preset (`@preset/…`) or an explicit `:thinking`, and `provider` and `with` stay on the object form. Values need a provider (`<llmProvider>/<model>[:thinking]`) and cannot set a preset or `inherit`; an invalid entry stops the plugin from loading. Explicit model routes are checked when a workflow is validated and when the step starts: if the provider advertises a model catalog, the selected model must be in it; if the catalog is empty or unavailable, validation falls back to `resolveCallConfig`, which may still accept an unlisted model. Inherited routes are not checked against the catalog. The full workflow schema (arguments, outputs, subagent shorthand, `foreach`) is in the [package README](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-yaml-workflow#readme).

## Works with

- Requires the standard DSH commands, subagent, tools and skills services; without them the plugin does not load.
- Steps whose `model` names a preset, an explicit model, or an LLM provider need the agent preset registry or LLM service, and fail validation if it is missing or if the provider advertises models and does not include the selected one.

## Subagent context

Subagents start without your global `AGENTS.md` and without skills. A workflow prompt already carries the instructions for its step, so the extra context mostly adds noise. To keep them for one step, list them in `with`:

```yaml
steps:
  - prompt: "Review the diff"
    subagent:
      model: "@lukas/deepseek-chat"
      with: [agents-md, skills]
```

`with` replaces the default, so `with: [skills]` keeps skills and drops `AGENTS.md`. To keep them everywhere, set `subagentWith: [agents-md, skills]` in the plugin config. The base is the preset the `model` names (`@lukas/…`), otherwise the session's current preset; the preset itself is not edited. A retry after a failed step continues the same subagent on the preset it started with: the failure records that preset's base and dropped capabilities, so the retry restores the same composition, and starts a new subagent on a fresh derivation of those capabilities when the base can no longer be read. `fork` subagents are unaffected because they inherit the parent session, and agent-specific loaders outside DSH (some ACP subagents) are not controlled by this.

## Good to know

- Only one workflow can be active per session: `/wf` is rejected while a workflow is running or paused, and a second `/wf` is rejected while one is already validating or queued. Resume or discard the active run first.
- **Queued while the agent is busy:** `/wf` validates right away and a Queued card appears; the run starts when the current turn finishes. It runs the document validated when you submitted it, so editing the YAML while queued takes effect only after you cancel with `/wf-abort` and run `/wf` again. Stop or `/wf-abort` during queued startup cancels it without starting a run. If the queued start fails, the card shows the error as Failed.
- **When a step fails** the run pauses instead of continuing, so no later step runs on broken input:
  - A prompt turn that ends in an error, at the output-token limit, or blocked before it ran fails the step; a turn you stopped is a pause, not a failure.
  - A subagent that ends with `error`, `max-tokens` or `refusal` fails the step, even when the step declares no outputs.
  - Missing declared outputs fail the step after the built-in retries.
- **Retry keeps progress.** The failed step runs again; earlier steps and their outputs are reused. In a parallel subagent wave, every item that finished keeps its result, so only failed items are dispatched again. A failed subagent continues in its own session when its provider allows it, so it does not start from scratch.
- **Restart recovery** pauses a run the Host process left mid-step and resumes it at that step, never past it. A subagent wave interrupted by the restart is dispatched again on resume; its earlier subagent sessions are not reused. A session you only read keeps showing Running... until you resume, stop, or send a message.
- **Discard is terminal.** `/wf-abort` or **Discard** drops the failure and the stored progress, so the **Retry** button disappears. An aborted run cannot be resumed.
- Arguments are validated before a run is accepted. An unresolved `{{args.*}}` fails validation before any step runs.
- Subagent model routes are checked at validation and step start. An explicit model missing from the provider's advertised catalog fails `/wf-validate` and `/wf` before the run starts.
- Long print output starts collapsed to about five lines. Click the collapsed output or **Show more** to expand it, and use **Show less** to collapse it; clicking the expanded output does not collapse it, and short output is shown in full without a toggle. Print output is also quotable: selecting its text shows the Quote text pill and F4 labels its sentences and blocks.
- Model Experience: each prompt step is one message with step instructions and rules; print steps and gates cost no tokens. A skill catalog entry and two tools (`wf_validate`, `save_output`) are added while relevant; a queued `/wf` does not add `wf_validate` before its run starts.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-yaml-workflow
```

:::::
