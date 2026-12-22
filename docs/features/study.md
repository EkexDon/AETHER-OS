# Study: flashcards from your notes

Cards live in your Markdown notes; AETHER-OS schedules them with FSRS-5 spaced repetition.

## Writing cards
The syntax is compatible with the Obsidian Spaced Repetition plugin.

| Syntax | Result |
| --- | --- |
| `Question :: Answer` | one card (`::` needs a space on both sides) |
| `Front ::: Back` | two cards, both directions |
| question lines, a line with only `?`, answer lines until a blank line | multi-line card (`??` = both directions) |
| `==hidden==` in a note or paragraph tagged `#flashcards` | cloze card, one per highlight |

- Deck: the `#flashcards/<deck>` tag, otherwise the note name.
- Front matter, fenced code, inline code and HTML comments never start a card. `study: false` in the front matter excludes a note.
- A card is identified by its question (case and spacing ignored). Moving or renaming the note and editing the answer keep progress; editing the question makes a new card. Identical questions are numbered in note-path order, so renaming one of two duplicates can swap their progress.
- For cloze cards the "question" is the whole paragraph with the gap, so editing its text resets that card.

## Using it
- **Study** view: today's count, decks, streak, 7-day forecast, 12-week heatmap, card browser (search, suspend, open note).
- Session keys: `Space`/`Enter` reveal, `1`-`4` rate, `U` undo, `S` suspend, `E` open the note at the card, `Esc` end.
- Commands: Study now (`mod+alt+g`), Add flashcard (`mod+alt+f`), Generate flashcards from current note (`mod+alt+shift+g`). Generation uses the model selected in the agent panel; you review the cards before they are appended under `## Flashcards`.
- Cards added without a note go to `Flashcards.md`.
- Status bar: "N due" (hidden at zero).
- Settings, Study: new cards per day (15), reviews per day (150), desired retention (90 %, range 80-97), learning steps (1, 10 min), relearning steps (10 min).
- A study day starts at 04:00 local time.

## Data
In the app data folder under `study/`: `states.json` (progress per card, written atomically), `reviews.jsonl` (append-only log of ratings and undos; damaged lines are skipped), `settings.json`. A damaged `states.json` is set aside as `states.corrupt-<time>.json` and rebuilt from the log.

## IPC
| Command | Arguments | Result |
| --- | --- | --- |
| `cmd_study_overview` | - | decks, counts, streak, forecast, heatmap |
| `cmd_study_queue` | `deck?` | cards in study order with interval previews |
| `cmd_study_browse` | `deck?` | all cards |
| `cmd_study_rate` | `id`, `rating` | new card state |
| `cmd_study_undo` | - | card id or null (today's ratings only) |
| `cmd_study_suspend` | `id`, `suspended` | - |
| `cmd_study_get_settings` / `cmd_study_set_settings` | `settings` | settings |
| `cmd_study_add_card` | `notePath?`, `front`, `back` | note path, count |
| `cmd_study_add_cards` | `notePath?`, `cards` | note path, count |
