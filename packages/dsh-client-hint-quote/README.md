# @lukstei/dsh-client-hint-quote

## Summary

Vimium-style keyboard hints for the DSH web client. A hotkey labels the quotable sentences and file or diff lines on screen; typing a label quotes it into the composer.

## End user guide

Press `F3`, type a label, and the sentence is quoted into the composer. Full guide: <https://lukstei.github.io/dsh-plugins/guide/dsh-client-hint-quote>

```sh
dsh plugin --profile <web|desktop> add @lukstei/dsh-client-hint-quote
```

1. Press `F3`.
2. Type the label next to the sentence.
3. Send your reply with the quote attached.

## Use this package

Client-only plugin, no config. Injects `slots`.

### Plugin dependencies

Client-side only (`dsh.client`, no host entry). Client `inject`: `slots` (required; the client plugin stays pending without it). Provides the `conversation.input.right` slot. Code import (no mount): `@lukstei/util-review-ui` for the quote chip, the selection hook and the quote target splitting.

## Understand the implementation

- `targets.ts`: scans `[data-chat-flow-kind="assistant-step"]` nodes (final, intermediate and streaming agent text; user messages have other kinds) and every `[data-quote]` file view on the page that intersect the viewport (`code` and `diff` views get one verbatim target per non-empty `.line` row in both modes, except a diff's header rows and rows that hold only a marker; `markdown` views split like agent text), skipping `[data-variant]` reasoning blocks, then leaf blocks, then sentences (`Intl.Segmenter`), mapping each to a DOM `Range`. Inline `<code>` is masked with same-length filler before segmenting, so a chip is quoted whole and its punctuation never ends a sentence; a leading list/outline marker (`1.`, `I.`) is merged into the sentence it numbers, wherever it sits in the block; a file mention — the inline-code chip and the bare button a settled file link renders as — and a hyperlink are quoted as markdown links (`[name](path)`, a file path inside the session folder made relative), while a chip whose text is the URL itself stays plain; a fragment without a letter or digit is dropped. Code blocks are split by line (blank lines skipped, each line trimmed) in sentence mode, and stay one target in paragraph mode. A sentence is kept only if `elementFromPoint` at its first line hits the message, so text under the sticky header, tab bar or composer gets no label. Capped at 150 targets. Blocks that contain nested lists contribute their own text once. Labels are lowercase, sit at the top-left of the sentence at 75% opacity, and alternate between an amber and a lilac slot by position, anchored on the first target that was already on screen, so neighbours differ and a sentence keeps its colour while you scroll unless a target appears above it. Tints are drawn as one gap-free box per visual line (merged from `Range.getClientRects()`, so inline code chips do not break it). On every reposition the occlusion check re-runs and hides badges and boxes whose text is covered (header, tab bar, composer). When scrolling pauses for 150 ms, targets and labels are rebuilt so newly visible text gets labels; a label is tied to the sentence's key (chat flow key or file view element, block index, offset in the block; code and diff rows use the view and row index) and kept across rebuilds while it fits the new prefix-free pool, so labels you already read mostly keep pointing at the same sentence while you scroll. The pool is shuffled with one seed per hint session. Any non-label key, click or focus change exits.
- `labels.ts`: prefix-free label generation, seeded shuffle of the pool, labels kept per target key.
- `colors.ts`: alternating amber/lilac slots, anchored on a target that was already on screen.
- `keys.ts`: pure key transition and hotkey match.
- `index.tsx`: a slot component in `conversation.input.right` renders a hidden marker in each composer card and maps it to that session's `inputActions` (the hotkey resolves the focused card, else the only composer with layout; the whole page is scanned, and the visibility check drops hidden or covered text) and shows a Quote button for selections inside a single agent step of the same `[data-conversation-content]` via `useSelectionQuote` from `@lukstei/util-review-ui` (skipping reasoning, controls and `data-text-interaction-source`, where upstream's own popup applies); a capture-phase `keydown` listener runs hint mode with a fixed overlay of badges.
- Quoting goes through `quoteOf` and `quoteToComposer` from `util-review-ui`, which add path and lines for file views, the path relative to the composer's session folder when inside it (`captureInsertion` → newline → `insertQuote` → `persistDraft`; clipboard fallback copies it as a markdown quote). The caret is refocused with a DOM `focus()` on the card's editable.

## Model Experience

None; the plugin adds nothing to the agent's context.

## Known Limitations and Deferred Work

- Relies on upstream's `data-chat-flow-kind="assistant-step"` wrapper attribute. The selection popup quotes plain text, not upstream's rich-text quote format, and (like the file-view popups) can appear mid-drag. A review open in the right sidebar is labelled too and quotes into the active composer.
- Hint mode starts from the focused composer, or the only visible one; with several visible panes and none focused it does nothing.
- Hotkey and scope are fixed; the overlay is not covered by a demo scene.
