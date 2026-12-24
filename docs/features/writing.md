# AI writing tools

Select text in a note and press **AI** in the editor toolbar, press `mod+alt+A`, or run an
**AI:** command from the palette.

Actions: improve writing, fix spelling and grammar, shorter, longer, change tone,
translate (German, English, French, Spanish, Turkish), summarise, turn into a task list,
explain, continue writing (uses the text before the caret) and a free instruction.

Nothing changes by itself. The result appears in a panel with **Replace**, **Insert
below**, **Copy**, **Try again** and **Discard**; a running request can be cancelled.
Replace is one undo step. If the text changed in the meantime, Replace is not offered.
A selection across several paragraphs or list items is widened to whole blocks. Only the
edited lines of the file change.

## Model and data

The request goes to the provider and model chosen in the agent panel (`cmd_intel_complete`).
With Ollama it stays on your computer; with Claude or OpenRouter the selected text (or up to 4000
characters before the caret) is sent to api.anthropic.com or openrouter.ai. AETHER stores nothing.

## IPC

| Command | Arguments | Result |
| --- | --- | --- |
| `cmd_intel_complete` | `system`, `user`, `model`, `provider` | `string` |
