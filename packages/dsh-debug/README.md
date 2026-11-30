# @lukstei/dsh-debug

## Summary

Adds two slash commands that copy the current session's transcript or ID to the clipboard. Use them to attach a session to a bug report.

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

Use `/copy-transcript` and `/copy-session-id` to copy debug details from the DSH client. See the [end user guide](https://lukstei.github.io/dsh-plugins/guide/dsh-debug).

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-debug
```

First use:

1. Run `/copy-transcript` in the session you want to report.
2. Click **Copy transcript** on the command result.
3. Paste the transcript into your report.

-----

<a id="use-this-package"></a>
## Use this package

Install with `dsh plugin --profile <profile> add @lukstei/dsh-debug`. The shipped [`cordis.patch.yml`](cordis.patch.yml) mounts:

```yaml
- insert:
    - id: debug
      name: '@lukstei/dsh-debug'
      config: {}
```

### Plugin dependencies

The host uses `commands` for slash command registration. The transcript endpoint uses `sessionQuery`, `remoteAccess`, and `typert`. The client uses the gateway and the `conversation.chat.commandview` slot. The plugin has no configuration fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

- The [command handlers](src/index.ts) return the originating session ID without opening the transcript. The command card handles an empty result after the transcript read.
- The [transcript endpoint](src/transcript-host.ts) checks access to the session and calls `sessionQuery.readSession` for its live-preferred event log. It sends JSONL with a trailing newline to the client.
- The [command card](src/client/index.tsx) keeps the prepared transcript in component state. It uses `copy-to-clipboard` for the browser write and reports the result in the card.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- Upstream: [DSH module graph](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/module-graph.md).

<a id="model-experience"></a>
## Model Experience

No model-visible surface. This package adds no tools, prompt text, or context to the model.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Clipboard writes require an interactive client and browser permission. Headless command invocations return their result without a clipboard write.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
