---
title: Keyboard quote hints
description: Quote a visible sentence into the composer with keyboard hints.
---

# Keyboard quote hints

> Quote a visible sentence into the composer with keyboard hints.

[`@lukstei/dsh-client-hint-quote`](https://github.com/lukstei/dsh-plugins/tree/main/packages/dsh-client-hint-quote#readme)

<DemoFrame scene="dsh-client-hint-quote" />

## What it does

- Shows a short coloured letter label left of every sentence of the agent replies currently on screen, and tints the target sentences. Labels sit at the top-left of each sentence. Labels alternate amber and lilac down the screen, and a sentence keeps its colour while you scroll.
- Typing a label inserts that sentence into the composer as a quote chip, ready to reply to.
- Also labels lines in file previews and review diffs; those quotes carry the file path and line numbers.
- Only the visible window is scanned, so it stays fast in long sessions.

## How to use

1. Press `F4`. With one prompt field on screen it is used automatically; with several, click into the one you want to quote into first. Everything quotable that is visible gets labels, and the caret returns to the prompt after a quote.
2. Type the letters shown next to the sentence you want. A label disappears once it no longer matches what you typed.
3. The sentence lands in the composer as a quote. Any other key, a mouse click or a focus change leaves hint mode without quoting.

## Controls & gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Focused prompt field, or the only visible one | `F4` | Start or stop hint mode |
| Agent text (any message, also between tool calls) | Select text | A floating Quote text button quotes the selection into that view's composer |
| Hint mode | `Tab` | Switch between sentence and paragraph targets |
| Hint mode | `Backspace` | Remove the last typed letter |
| Hint mode | Any non-label key or click | Leave hint mode |

## Settings you might change

None. The hotkey and alphabet are fixed.

## Works with

- Any conversation view, including the session workspace. Only your own messages, reasoning blocks and tool output are skipped.

## Good to know

- The hotkey does nothing when several prompt fields are visible and none is focused.
- Scrolling is fine: labels refresh once you stop, but a sentence keeps the letter it had, so one you already read still points at the same place. A half-typed label is dropped.
- Intermediate agent messages between tool calls are quotable too. For final replies the Quote text button on selection is the app's own.
- If the composer rejects the quote, the sentence is copied to the clipboard as a markdown quote.
- Code and diff views are always labelled line by line; `Tab` only changes how prose is split.
- Inline code is quoted as one piece, a leading list number (`1.`) stays with its sentence, and a code block is labelled one line at a time. A file mention or a link is quoted as a markdown link, so the quote keeps the visible name and the path or URL. Paths inside the folder of the session you quote into are written relative to it.
- Model Experience: adds nothing to the agent's context.

## Install

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-hint-quote
```
