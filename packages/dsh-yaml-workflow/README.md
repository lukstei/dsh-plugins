# @lukstei/dsh-yaml-workflow

## Summary

Runs multi-step prompt workflows defined in YAML files. Users start them with `/wf`; each step is sent to the agent in order, with typed arguments, human review gates, zero-token `print` steps, and subagent steps with captured outputs. Agents can also author and validate workflows through a skill and tools.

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

Define multi-step prompt routines in YAML and run them with `/wf`, with typed arguments, subagent steps, zero-token print steps and review gates. Full guide with demo and controls: https://lukstei.github.io/dsh-plugins/guide/dsh-yaml-workflow

Install: `dsh plugin --profile <profile> add @lukstei/dsh-yaml-workflow`

1. Put a workflow file in `.agents/wf/` or `~/.agents/wf/`.
2. Check it with `/wf-validate <file>`.
3. Run it with `/wf <file> key=value`; use **Resume** or **Discard** in the prompt toolbar at a gate.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-yaml-workflow`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: dsh-workflow-runner
      name: '@lukstei/dsh-yaml-workflow'
      config: {}
```

Required services (`inject`): `commands`, `subagents`, `tools`, `skills`, `agents`, `workingDirectory`. The web client bundle (`./client`) renders the workflow card, step, print, error, and list nodes in the chat.

### Config

| Field | Type | Default | Meaning |
|---|---|---|---|
| `modelShortcuts` | mapping of short name to `<llmProvider>/<model>[:thinking]` | `{}` | Short names usable wherever a subagent step names a model. |
| `subagentWith` | list of `agents-md`, `skills` | `[]` | Capabilities subagents keep by default. See [Subagent context](#subagent-context). |

```yaml
- insert:
    - id: dsh-workflow-runner
      name: '@lukstei/dsh-yaml-workflow'
      config:
        modelShortcuts:
          fast: deepseek/deepseek-chat
          smart: acp-codex-acp/gpt-6.1-sol:high
```

- A shortcut replaces the model token: `subagent: "fast"`, `subagent: "@reviewer/fast"`, `subagent: "fast:low"`, or `subagent: { model: fast }`. It supplies the LLM provider, model, and (when the value has one) the reasoning effort.
- Values must name an LLM provider and a model. They cannot set an agent `preset` or use the reserved `inherit` route. Shortcut names use letters, digits, `.`, `_`, or `-`, and cannot be `inherit`, `fork`, or `spawn`.
- A shortcut fills in the model route; the step's own `model` shorthand still supplies the preset (`@preset/…`) and an explicit reasoning effort (`:thinking`). The `provider` (`spawn`, `fork`, `acp`) and `with` stay on the step object.
- An unknown short name is treated as a plain model id, so workflows that use no shortcuts behave as before. Explicit model ids are still checked against the provider's advertised catalog during validation and step start; see [Validation rules](#validation-rules).
- Shortcuts resolve when a step starts, so a config edit affects paused and resumed runs.
- Invalid config fails the plugin load with one error listing every bad entry: the plugin does not start, so its commands, tools, and skill are absent.

### Plugin dependencies

Server-side and client-side entries.

**Server-side** (`inject`: `commands`, `subagents`, `tools`, `skills`, `agents`, `workingDirectory`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `commands` | Required | @deepseek-ai/dsh-commands | Plugin stays pending; never applies. No `/wf*` commands. |
| `subagents` | Required | @deepseek-ai/dsh-subagent | Plugin stays pending; never applies. |
| `tools`, `skills` | Required | @deepseek-ai/dsh-tools, @deepseek-ai/dsh-skill | Plugin stays pending; never applies. |
| `agents` | Required | @deepseek-ai/dsh-agent | Plugin stays pending; never applies. |
| `workingDirectory` | Required | @deepseek-ai/dsh-working-directory | Plugin stays pending; never applies. |
| `agentPresets` | Optional | @deepseek-ai/dsh-agent-preset-registry | `ctx.get('agentPresets')` at validation and to derive subagent presets. Absent: a step whose `model` names a preset (`@preset/…`) fails validation (`'agentPresets' service is unavailable`), and subagents keep `AGENTS.md` and skills because nothing can be derived. Other steps run normally. |
| `llm` | Optional | @deepseek-ai/dsh-llm | `ctx.get('llm')` at validation. Absent: a step whose `model` names an LLM provider, an explicit model, or a reasoning effort fails validation (`'llm' service is unavailable`); other steps unaffected. When present, explicit model/provider routes are also checked against the provider's advertised catalog (`llm.listModels`). |

**Client-side** (`inject`: `slots`, `conversation`, `uiConversation`, `sessions`):

| Plugin / service | Required? | Provided by | Effect without it |
|---|---|---|---|
| `slots`, `conversation`, `uiConversation` | Required | @deepseek-ai/dsh-client-ui-slots, @deepseek-ai/dsh-client-ui-conversation (also `-chat` in `dsh.client.inject`) | Plugin stays pending; never applies. No run cards. |
| `sessions` | Required | @deepseek-ai/dsh-api-session-controller | Plugin stays pending; never applies. |

Used by: nothing.

### Commands

| Command | Purpose |
|---|---|
| `/wf <workflow.yaml> [key=value ...] [instructions]` | Run a workflow. |
| `/wf-resume [instructions]` | Resume a paused workflow, or retry the step that failed. |
| `/wf-abort` | Discard the active or paused workflow, or cancel a queued `/wf` before it starts. |
| `/wf-list` | List workflows in project and user directories. |
| `/wf-validate <workflow.yaml> [key=value ...] [instructions]` | Validate without running. |

#### `/wf`

- **Path resolution**, first match wins: path relative to the session working directory (or absolute), `.agents/wf/<target>` in the session working directory, `~/.agents/wf/<target>`. `.yaml` and `.yml` are tried when the extension is omitted.
- **Arguments:** `key=value`, quoted when the value has whitespace (`env=production tag="v1.0.0"`).
- **Trailing text** after the path and arguments maps to the `instructions` argument. If the workflow declares no `instructions` argument, trailing text is an argument error.
- **Validation up front:** file existence, YAML syntax, required arguments, choice options, template coverage, and subagent model routes are checked before the command is accepted. Invalid requests return an error immediately.
- **One active run:** an accepted command returns "Workflow starting" and the run begins after the command finishes. While a workflow is running or paused, `/wf` returns an error; resume or discard the active run first.
- **Queued while the agent is busy:** if the agent is running a turn, `/wf` validates immediately, returns "Workflow queued; starts when the current turn finishes", appends a `queued` presentation record, and shows a Queued card. The run waits for the agent to be idle before it records its definition and starts. A second `/wf` while one is validating or queued is rejected with "A workflow is already queued in this session".
- **Queued snapshot and cancellation:** the queued run executes the document validated at `/wf` time, so editing or removing the YAML while it waits does not change or invalidate it; cancel and re-run `/wf` to pick up edits. `/wf-abort` or pressing Stop while `/wf` is validating or the queued run is waiting for idle cancels it with a Cancelled card and no run starts. The Queued card also has a Discard button that dispatches `/wf-abort` (no optimistic run event). A pre-start failure (for example a rejected idle wait) shows a Failed card with the error. After a restart, an orphan queued card becomes failed ("Workflow was not started before the harness restarted").
- **Session title:** the workflow `title` (or `name` when no `title`) sets the session title if unset. `{{args.*}}` is supported.
- **Copy:** the workflow card copies the original invocation without inserted defaults or derived arguments. Copy is disabled for historical runs whose input was not recorded.

```text
/wf deploy
/wf ./workflows/deploy.yaml environment=staging version="2.4.1"
/wf ./workflows/build.yaml target=release Run extra lint checks before building
```

#### `/wf-resume`

- Rebuilds the workflow document, invocation arguments, and step index from session events.
- A run left `running` by a previous process (a Host restart during a step) is resumed at its current step, never past it. The repair happens inside the claimed resume, so concurrent resumptions cannot pause a run another admission just started. A resumed subagent wave re-runs its subagents, because their child sessions are not adopted.
- After an interruption or a failure, the resumed step gets a `<workflow-resume>` notice telling the agent to inspect existing state and not redo completed work. Resuming from a review gate does not add it.
- A failed step is retried at the same index, so completed earlier steps and their recorded outputs are reused. String and list outputs already recorded during a failed or interrupted attempt of the retried step are kept too and count as fulfilled on retry; file outputs are re-verified on disk. Finished subagents of a parallel wave are not re-run; a failed subagent continues in its own child session when its provider allows it, and starts over otherwise.
- Optional trailing instructions are passed to the resumed step.
- If a prompt is in progress, resumption waits until the agent is idle.
- An aborted run is terminal: `/wf-resume` rejects it with "Workflow was discarded and cannot be resumed".
- Returns "Workflow resume accepted" and the workflow continues; follow it in the workflow card. Cancelling the submitting request after acceptance does not cancel the workflow. Use Stop to pause or `/wf-abort` to discard.
- Resume button: see the [guide](https://lukstei.github.io/dsh-plugins/guide/dsh-yaml-workflow) for the toolbar controls.

```text
/wf-resume
/wf-resume Re-run tests with verbose flags enabled
```

#### `/wf-abort`

For a queued `/wf` that has not started, it appends a `cancelled` queue update and returns "Queued workflow cancelled"; no run is recorded. For an active run, it marks the workflow `aborted` in the session event log, including a run a previous process left `running` (no pause is recorded first), appends a discarded `wf-step` notice to the chat, shows the discarded status on the command card, and removes the Retry and Discard buttons from the composer toolbar. An explicit abort drops the stored failure payload and wave progress, so the Retry button disappears and the run offers no further retry control. An aborted run is terminal and cannot be resumed with `/wf-resume`.

#### `/wf-list`

Scans `.agents/wf` and `~/.agents/wf` for `.yaml` and `.yml` files, parses each, and lists name, description, and parameters (names and descriptions) for valid ones. Files with invalid YAML or schema errors are skipped. Output is a Markdown command view, expanded by default, and works in a fresh session before any model turn, including after reload.

#### `/wf-validate`

Checks syntax, step schema, output wiring, and template bindings. It emits no session events, does not change the title, and does not need an idle runner.

- **Static check** (no arguments): YAML syntax, schema, output wiring, unused outputs, subagent restrictions, concrete subagent model routes, and that every `{{args.<name>}}` matches a declared argument.
- **Invocation check** (with arguments): static checks plus explicit values, required arguments, choice options, interpolation, and the model routes those values produce.
- On success it prints a summary of steps, outputs, and parameters. On failure it prints the exact error, rendered as a code block to keep indentation.

```text
/wf-validate deploy
/wf-validate ./workflows/deploy.yaml environment=staging version="2.4.1"
```

### Agent skill and tools

| Name | Purpose |
|---|---|
| `yaml-workflow` skill | Registered in the skills catalog. Describes commands, tools, and a workflow file schema. |
| `wf_validate` | Same checks as `/wf-validate`. Params: `target` (required), `args` (optional string of `key=value` pairs or trailing instructions). Returns `{ success, message }`. |
| `save_output` | Records a declared `string` or `list` output for the running step. Params: `name`, `value` (both required strings; `list` values must be a JSON array string within `min`/`max`). Returns `{ success, message }`. |

`save_output` is only visible while a workflow is `running`. `wf_validate` is visible once a workflow has started in the session or the skill was invoked; a queued `/wf` (a queue record) does not offer it before the run starts.

### Workflow file

Files are YAML (`.yaml` or `.yml`). Unknown top-level keys are rejected.

```yaml
name: "Workflow Name"         # Optional
title: "Workflow Title"       # Optional. Session title if unset; supports {{args.*}}
description: "Workflow goal"  # Optional
args:                         # Optional
  <arg_name>: <ArgDefinition>
steps:                        # Required, non-empty
  - <StepDefinition>
```

#### Arguments

Arguments validate `/wf` input and feed `{{args.<name>}}`.

```yaml
args:
  version:
    type: string          # string | choice | bool
    description: "Semantic version tag"
    default: "1.0.0"
    required: true
```

- `string`: free text, optional `default` and `required`.
- `choice`: `choices` list (non-empty strings), `default` must be one of them. Optional `mapping` or `mappings` (not both).
- `bool`: `true` or `false`; the default may be a boolean or the string `true`/`false`.
- An argument named `instructions` receives the unflagged trailing text of `/wf`.

Choice `mappings` (flat) replaces the value with an expanded one:

```yaml
args:
  effort:
    type: choice
    choices: [low, high]
    default: high
    mappings:
      low: "acp-codex-acp/gpt-6-luna:xhigh"
      high: "acp-codex-acp/gpt-6.1-sol:medium"
```

`{{args.effort}}` resolves to `acp-codex-acp/gpt-6.1-sol:medium` when `effort` is `high`.

Choice `mapping` (nested) derives extra arguments and keeps the original choice:

```yaml
args:
  environment:
    type: choice
    choices: [staging, production]
    default: staging
    mapping:
      cluster_url:
        staging: "https://staging.internal"
        production: "https://prod.internal"
```

`{{args.cluster_url}}` becomes available to later prompts, conditions, and titles. Derived keys are checked exhaustively at parse time and cannot be overridden on the command line.

#### Steps

Step forms:

```yaml
steps:
  - "Run the test suite"                       # bare string: prompt step
  - name: "Migrate"                            # prompt step
    prompt: "Run migrations for {{args.environment}}."
    gate: "Check the migration logs."          # optional review gate
  - print: "Done: {{outputs.summary}}"         # print step, no model call
  - gate: "Check the coverage report"          # gate-only: gate text is also the prompt
```

- **Prompt step** (`prompt`, also accepts `kind: prompt`): sends the prompt and waits for the agent to be idle.
- **Print step** (`print:`, or `kind: print` with `text:`): writes a message to the session without model inference. Long print output starts collapsed to about five lines in the chat; click the collapsed output or **Show more** to expand it, and use **Show less** to collapse it again. Print output is quotable: select its text for the app's Quote text pill, or use the F4 hint plugin to quote its sentences and blocks.
- **Gate-only step** (`gate` without `prompt`): the gate string (or the step name when `gate: true`) is used as the prompt.
- `name` is optional and defaults to `Step N` (1-based).
- `if` skips the step when false. Forms: `"{{args.flag}}"`, `"!{{args.flag}}"`, `'{{args.mode}} == "review"'`, `'{{args.mode}} != "smell"'`, and compound `||` / `&&` expressions (`&&` binds tighter than `||`; parentheses are not supported; quote string operands that contain `||` or `&&`). A bare value is true only when it equals `true`.
- `gate` is a boolean or string. After the step completes, the run pauses until `/wf-resume` or the Resume button. `false`, empty, or a template resolving to `"false"` means no pause; `true` pauses with the step name; a template can inject a flag, e.g. `gate: "{{args.wait}}"`.
- `subagent`, `output`, `outputs`, `foreach`: see the details below.

Templates `{{args.<name>}}` and `{{outputs.<name>}}` are interpolated in the workflow `name` and `title`, step `name`, `prompt`, `gate`, `print`/`text`, `if`, `subagent`, and `foreach`. `{{item}}` is available inside `foreach` subagent steps. An unresolved `{{args.*}}` fails validation before any step runs.

#### Examples

Sequential prompt and print:

```yaml
name: "Code Audit"
steps:
  - print: "Starting linting and static analysis..."
  - name: "Lint Check"
    prompt: "Run biome check on all source files and fix any formatting violations."
  - name: "Type Check"
    prompt: "Run tsc --noEmit and report any type errors."
  - print: "Audit complete."
```

Parametrized deployment:

```yaml
name: "Deploy to {{args.environment}}"
args:
  environment:
    type: choice
    choices: [staging, production]
    default: staging
    description: "Target deployment tier"
  version:
    type: string
    description: "Version string to publish"
  instructions:
    type: string
    description: "Additional operational notes"
    default: "Follow standard release protocols"
steps:
  - name: "Notify Release"
    print: "Deploying version {{args.version}} to {{args.environment}}"
  - name: "Execute Deployment"
    prompt: "Deploy version {{args.version}} to {{args.environment}}. Notes: {{args.instructions}}"
```

Review gate:

```yaml
name: "Production Release with Gate"
steps:
  - name: "Run Database Migrations"
    prompt: "Run pending database schema migrations."
    gate: "Check database migration logs in PostgreSQL console before proceeding."
  - name: "Deploy Service"
    prompt: "Switch traffic router to the newly deployed container instance."
```

Subagent delegation:

```yaml
name: "Parallel Architecture Review"
steps:
  - name: "Review Security"
    prompt: "Review authentication boundaries in src/auth for potential token leakage."
    subagent: "@security-auditor/deepseek-coder"
    output: security_findings
  - name: "Synthesize Findings"
    prompt: "Summarize findings: {{outputs.security_findings}} and propose actionable fixes."
```

More: [examples/](https://github.com/lukstei/dsh-plugins/tree/master/packages/dsh-yaml-workflow/examples).

#### Run states

The client card shows the state recorded in the session log:

- `running`: a step is executing.
- `paused`: stopped at a `gate`, interrupted, or failed. Continue with `/wf-resume` or the toolbar button. A failure keeps `pauseReason: "failed"` and the error text; the button reads **Retry**. An interruption keeps `pauseReason: "interrupted"`.
- `completed`: all steps finished.
- `aborted`: discarded with `/wf-abort` or the Discard button, or cancelled by signal. Terminal: `/wf-resume` rejects an aborted run.

**Failure handling.** A step that fails stops the workflow at that step instead of continuing:

- A prompt turn that ends in an error, at the output-token limit, or blocked before it ran fails the step. An interrupted turn is not a failure.
- A subagent that ends with `error`, `max-tokens`, or `refusal` fails the step, even when the step declares no outputs.
- Missing or unwritten declared outputs fail the step after the usual retries.
- The failed step is retried in place; earlier steps and their outputs stay. Parallel subagent steps keep the results of every item that finished, so a retry re-runs only the failed items.

**Restart recovery.** Run state lives in the session log, but the executor does not survive a Host process. When an agent is created for a session whose folded run is still `running`, the plugin records `paused` with `pauseReason: "interrupted"` at the current step before the agent takes new input. The card then offers Resume; the interrupted step is retried. A session that is only read (opened without creating an agent) keeps showing `Running...` until its first Resume, Stop, or message.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Architecture

Functional core, imperative shell. Pure modules (`state/`, `runner/`, `types.ts`, `parser.ts`, `boolean.ts`, `rules.ts`, `config.ts`) compute state, validation and prompts from their inputs. The shell (`adapter/`, `effects.ts`, `index.ts`) performs I/O against the agent, subagents, session, and filesystem.

| File | Role |
|---|---|
| `src/index.ts` | Plugin entry: skill, tools, five commands, per-Agent tool offers (`AgentToolRegistry`), `/wf` admission reservation, and `session/event` listener that starts a queued run on its own `command/done`. |
| `src/config.ts` | Plugin config schema (`modelShortcuts`, `subagentWith`) and startup validation. |
| `src/adapter/commands.ts` | Validation and listing for `/wf`, `/wf-validate`, `/wf-list`, and `wf_validate`. |
| `src/adapter/entry.ts` | Admission, queued-start cancellation/failure, resume, discard, attach repair (including orphan queue records), and `save_output` on top of the effects layer. |
| `src/adapter/ports.ts` | Maps the runner's ports onto `effects.ts` and writes `wf-run` records. |
| `src/runner/` | Thin step loop, subagent waves, outcome-to-event mapping, driver registry, and the `wf-run` record format. |
| `src/state/` | Pure state core: event schemas, reducer, owner-scoped fold, selectors, liveness repair. |
| `src/effects.ts` | `DshWorkflowEffectContext`: workflow lookup, file reads, scratch dir, agent/subagent dispatch, event append. |
| `src/parser.ts` | YAML parsing, preprocessing, argument resolution, prompt formatting, list/summary formatting. |
| `src/rules.ts` | Static validation rules. |
| `src/client/` | Web client (store, cards, slots). |

### Persisted state

Workflow runs are stored as `command/run` + `command/done` pairs named `wf-run`: `def` (the immutable workflow document and invocation), `event` (state facts folded by the owner-scoped `state/` core), `display` (step banner and print text, tagged with run id and step) and `queue` (presentation-only queued/failed/cancelled state for a `/wf` waiting for idle, ignored by the state fold and superseded by its run `def`). Title changes use `session/title`. Resume reconstructs everything from these records. The client folds the same records with the same core (`client/run.ts`) and renders queue records as the queue card; the resume/discard buttons show a hypothetical `resumed`/`aborted` event on top of the logged state and drop it by re-folding when the dispatch fails or the log moves on.

### Validation rules

Run by `/wf`, `/wf-validate` and `wf_validate`:

- Output names are globally unique, referenced outputs exist and are not forward references, and every declared output is referenced at least once in the workflow. Unused outputs fail static validation.
- Workflow `name`/`title` cannot reference outputs.
- `{{args.*}}` placeholders resolve to declared or derived arguments.
- Subagent steps must declare at least one output, cannot declare `list` outputs, and cannot reference outputs of earlier subagent steps (they run concurrently).
- `foreach` must reference a declared `list` output.
- Choice mappings are exhaustive, reference valid choices, and do not collide.
- A step cannot declare both `output` and `outputs`; `output` and `foreach` are subagent-only.
- Configured `modelShortcuts` are validated when the plugin loads: every value must be `<llmProvider>/<model>[:thinking]`, without a preset and without `inherit`.
- Explicit subagent model routes (a step-level `model` or `llmProvider`, after shortcut expansion) are checked at workflow validation and again when the step starts: the LLM provider must be registered; when `llm.listModels(provider)` returns a non-empty catalog, the effective model must be in it; and `resolveCallConfig` must accept the route and reasoning effort. If the provider advertises no models or the catalog lookup fails, validation falls back to `resolveCallConfig`. Inherited routes (`inherit`, an omitted model, or a `:thinking`-only shorthand) skip the catalog check.

### Outputs

- **`output: <name>`** (subagent steps only): the subagent's last message is captured into `{{outputs.<name>}}`. No schema is enforced. Non-subagent prompt steps keep their context in the conversation and cannot use it.
- **`outputs:`** typed outputs, `string`, `list`, or `file`:
  - `string`: filled by the `save_output` tool. On subagent steps, requires a continuable subagent provider so `save_output` can be wired into the child session (non-continuable providers are rejected during route validation).
  - `list`: array of strings, validated at write time (valid JSON array, strings only). Optional `min` and `max` (`min <= max`). Not allowed on subagent steps.
  - `file`: `path` plus optional `base` (`scratch` default, or `workspace`). `scratch` resolves to `<cwd>/.agents/scratch/<sessionId>/<path>` (the scratch dir is created with a `.gitignore` of `*`); `workspace` resolves against the session working directory. The step prompt tells the agent the resolved path. The file must exist and be non-empty; other filesystem errors (for example permissions) stop the run with the original diagnostic.
- Output verification retries the step up to 3 times (`Output Retry n/3`), then fails.
- A `list` output interpolated outside `foreach` renders as a Markdown bullet list (`- a\n- b`), empty string when empty.
- A step cannot declare both `output` and `outputs`.

### Subagent steps

`subagent` is `true`, a shorthand string, or an object.

- `true`: default subagent using the parent's provider, model, reasoning effort, and max tokens.
- Shorthand: `[@preset/][llmProvider/]model[:thinking] | :thinking | inherit[:thinking]`:
  - `deepseek-reasoner`, `deepseek-reasoner:high`, `:high`
  - `inherit`, `inherit:high` (same provider, model, effort, and max tokens as the parent)
  - `acp-codex-acp/gpt-6.1-sol`, `acp-codex-acp/gpt-6.1-sol:medium`
  - `@reviewer/deepseek-reasoner`, `@reviewer/deepseek-reasoner:high`, `@reviewer/acp-codex-acp/gpt-6.1-sol:medium`
  - templated: `"{{args.effort}}"`, `"@reviewer/{{args.model}}:{{args.thinking}}"`
- Object: `{ provider?, model?, with? }`. `model` takes the same shorthand as the string form, including `@preset/…`, `provider/model`, `:thinking`, `inherit`, shortcut names and templates; there are no separate `llmProvider`, `preset` or `thinking` keys (unknown keys fail validation). `provider` (`spawn`, `fork`, `acp`) and `with` are not part of the shorthand and stay on the object. Omitting `model` inherits the parent's provider and model.
- Shortcuts from the plugin config stand in for `[llmProvider/]model[:thinking]`: `subagent: "@reviewer/fast"`, `subagent: "fast"`, or `subagent: { model: fast }` expands to the configured provider, model, and reasoning effort.
- An explicit model route must be advertised by its provider when the provider advertises models; see [Validation rules](#validation-rules).
- Subagents run autonomously. Their output is not injected into later prompt steps unless referenced with `{{outputs.<name>}}`.
- Every subagent prompt carries a `<rules>` block that forbids intermediate messages (no progress updates, partial results, questions, or acknowledgements) and tells the subagent to put the complete result in its final reply. The result is taken from that reply and the declared outputs only. This is an instruction, not enforcement.

#### Subagent context

Subagents start **without** the global `AGENTS.md` and without skills. A workflow prompt already carries the concrete instructions for the step, and the extra context mostly adds noise and cost, so keeping it is the opt-in.

- **Opt in per step:** `subagent: { model: "…", with: [agents-md, skills] }` keeps those capabilities for that step. `with` replaces the default, so list everything the step should keep. `with: [skills]` keeps skills and drops `AGENTS.md`.
- **Opt in for everything:** the plugin config `subagentWith: [agents-md, skills]` sets the default for every step; a step's `with` still overrides it. The default is `[]`.
- `agents-md` is `@deepseek-ai/dsh-agent-instructions`; `skills` is `@deepseek-ai/dsh-skill-filesystem`, `-skill-office`, `-tool-skill` and `-upstream-skills`. Rows match by package name, at top level or inside `group: true` rows, whatever their row id.
- **How:** the plugin reads the base preset — named in the `model` shorthand as `@preset/…`, otherwise the session's current preset, otherwise the registry default — through `agentPresets.readDocument`, parses it with `parseEntryYaml` (so `!!js` conditions survive), filters the rows, and registers the result as `<base>~<token>-<n>`. A child therefore differs from its parent session only by the requested capabilities; a workflow running inside a workflow child derives one link deeper from that child's preset. One derived preset serves every step with the same base and capability set in a run, and is unregistered when the run ends; running children keep their revision. A failed subagent attempt records the derived preset it started on together with the base preset and dropped capabilities it was built from, and a retry that continues that child re-registers the same id from that composition. When the recorded base can no longer be read, the retry starts a new subagent on a fresh derivation of the same capabilities and logs why.
- **Where it does not apply, and what is logged:** `fork` subagents inherit the parent session, so nothing is dropped; providers without preset support are never touched; both are silent. Without the `agentPresets` service, or without a base preset, the subagent keeps its defaults and the step logs a warning — as it does when a requested capability matches no row in the preset (rows match by exact package name). ACP subagents may load `AGENTS.md` and skills themselves. A plugin mounted at Host level stays, and a preset that already lacks a capability is used unchanged.

#### `foreach`

`foreach: "{{outputs.<list_name>}}"` runs one subagent per list item, concurrently in one wave. Rejected on non-subagent steps and non-list targets. Inside the prompt, `{{item}}` is the current item. Foreach subagent steps only support `string` outputs.

- With `output: <name>`, all subagent results are lifted into a list of strings.
- With `outputs: { ... }`, each declared property is lifted into a list of strings.
- An empty input list skips subagent execution and records `[]`.

```yaml
- name: "Discover Microservices"
  prompt: "Find candidate services to review"
  outputs:
    services:
      type: list
      min: 1
      max: 5
      description: "List of service directories"
- name: "Inspect Services"
  subagent: true
  foreach: "{{outputs.services}}"
  prompt: "Inspect service {{item}} and provide a status summary"
  output: service_summaries
- name: "Report"
  print: "{{outputs.service_summaries}}"
```

### Trust boundaries

Workflow files, arguments, and model output (via `save_output`) are untrusted input: they are schema-validated at the boundary (zod) before reaching the pure core. Workflow lookup reads only the three locations above.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).
- Sibling: [@lukstei/dsh-schedule-script](https://github.com/lukstei/dsh-plugins/blob/master/packages/dsh-schedule-script/README.md)

<a id="model-experience"></a>
## Model Experience

### Step prompt

#### What the model sees

Each prompt step is sent as one message: a `[STEP n OF m: <name>]` header, a `<workflow-info>` block (workflow name, step number), optional `<workflow-resume>`, optional `<user-instructions>`, optional `<output-requirements>`, `<step-instructions>` with the interpolated prompt, and `<rules>` (do only this step, conclude when done, do not anticipate later steps). Output requirements name each output and how to produce it: file path to write, or `save_output` with `name` and value (JSON array string for lists). Failed output verification sends a retry prompt, up to 3 times. `print` steps are not sent to the model. A subagent step instead sends the interpolated prompt, a `<rules>` block (work as an autonomous step, send no intermediate messages, deliver the complete result in the final reply), and then the optional `<output-requirements>` block. Retrying a failed subagent sends only a `<workflow-continuation>` block (the previous stop reason and the diagnostic) to the same child session when the provider supports continuable children, so it continues instead of repeating finished work; otherwise the step's original prompt starts a fresh child.

#### Token effect

One message per prompt step, plus up to 3 retry messages per step when outputs are missing. Subagent steps send one message per activation. Print steps and gates cost nothing.

#### KV Cache effect

Messages are appended; earlier history is not rewritten.

### yaml-workflow skill

#### What the model sees

A catalog entry (`yaml-workflow`: "Author, validate, and execute declarative multi-step YAML prompt workflows in DSH."). The body is returned only when the model loads the skill.

#### Token effect

Catalog entry always; body on load.

#### KV Cache effect

Static catalog entry; the body extends the conversation.

### wf_validate, save_output

#### What the model sees

Two tools with `{ success, message }` results. `save_output` appears only while a workflow is `running`; `wf_validate` once a non-queue `wf-run` record exists (a run has started) or the skill was loaded; queued `/wf` records and workflow commands do not offer it. The plugin updates each Agent's tool offer when the Agent is created and on every Session event, so the next model step sees it; a tool withdrawn while a step runs fails that step's unstarted calls to it.

#### Token effect

One schema per visible tool; one short result per call.

#### KV Cache effect

The tool list changes when a workflow starts or ends and when the skill is loaded, which invalidates the cached prefix at those points.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Input and output file checks as declared step fields are not implemented. File outputs exist (`outputs` with `type: file`), but there is no prerequisite-file check before a step.
- Subagent steps cannot use `list` outputs or depend on other subagent steps' outputs.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

- `pnpm run verify` runs check, build, typecheck, and unit tests.
- This README must be updated when commands or schema change.

</details>
