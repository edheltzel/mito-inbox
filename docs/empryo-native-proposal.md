# Proposal: native Empryo support for an agent inbox

For the Empryo team. Today the Mito Inbox gets four things by parsing board-card notes and prompting the lead agent. Each is a workaround for something the engine could provide. Native support would let the Morph delete the workaround and work for every user with no conventions.

## The asks

| # | Ask | Workaround today (symbol) | Proposed shape | Deletes | Acceptance test |
|---|---|---|---|---|---|
| 1 | **Notices read.** A durable, replayable list of agent notices with stable ids. | `Notice:` lines parsed from card notes in `collect` (`src/messages.mjs`). `needs.you` signals a notice but is not a history. | `reads: ["bot.notices"]` returning `{ id, workId, at, title, body }[]`, replayable since a cursor. | the `Notice:` grammar and its time-stamp parsing | `C02` (a notice shows as "Updates from <agent>") passes with BOARD_NOTES off |
| 2 | **Direct ask replies.** Answer an ask by its id, not by prompting the lead. | `intent("reply", ...)` in `send` (`src/home.mjs`), a prompt that starts "Answer <label> (<id>): ...". | `act: bot.answer { askId, choice?, text }` returning accepted or rejected. | the prompt wording and the lead's need to relay | `RC1` and `R01` pass using the native action |
| 3 | **Authoritative delivery.** The engine reports whether an answer reached the ask. | `Receipt:` ids and `Delivered:`/`Failed:` note lines (the `receipts` map and the confirm effect in `src/home.mjs`). | the `bot.answer` result plus an `answered` / `failed` field on the ask. | receipt ids, note parsing, the pending state | `RC1`, `RC2` and `P1A` pass with RECEIPTS off |
| 4 | **Stable work ids.** One id for the work across lane, card and completion. | `workOf`, `join` (union-find over `Lane:` notes and `laneTabId`), `threadKeyOf`, `triageKey` and title-based `completionKey`. | `workId` on every lane, card, ask, notice and outcome. | the union-find, title matching and split keys derived from titles | `F01`, `F02`, `R14` pass keyed by `workId` |
| 5 | **Lane changes for every project.** Let views hear `lane.changed` and `needs.you` for lanes in any checkout. | The app drops events whose `checkout` differs from the window, so the Inbox reads `bot.lanes` every 500 ms (`src/sync.mjs`). | `lane.changed` and `needs.you` with `scope: "all"` | the lanes timer | an ask in another project shows within one read, measured as in `docs/performance.md` |

## What stays in the Morph

Layout, filters, counts, search, triage (snooze, mute, done), archive, skip, bulk edit, evidence previews and the Action buttons setting. These are presentation choices, not engine facts.

## Compatibility

The Morph keeps the board-note path behind `BOARD_NOTES` so older engines keep working. When an engine offers a native read or action, the Morph uses it and ignores the note path.

## Next step

Ed reviews this page before it goes to anyone. A reply can then ask: which of the five does Empryo want to own first? Asks 2 and 3 together remove the most code.
