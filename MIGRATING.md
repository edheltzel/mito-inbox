# Migrating

## 1.x to 2.0

1. Copy the new `mito-home.json` and `mito-home.mjs` over the old ones, together.
2. **Board features are now off by default.** If your lead agent writes board notes, notices, receipts or rules, open Cells & Morphs and set `BOARD_NOTES`, `RECEIPTS` and `RULES` to `on` (see [Configuration](docs/configuration.md)). Until then, questions that only exist as card notes do not appear.
3. Messages show exactly as sent. The old rewriting of your name and of "Atlas" is gone, and rows that looked like test messages are no longer hidden.
4. The panel's remembered filters moved from the `atlas` keys to `inbox`. The old keys are still read once.

## Saved state

State has a version (`stateVersion`, now 2). On first load the inbox trims every saved list to the published limits (200 entries, 100 for forced unread), writes the version and says so in a toast. Nothing else is rewritten. If the save fails you see "Could not update saved state."

Archive and skip stamps from earlier versions keep working. A stamp that no longer matches its thread is dropped, never converted. See the known limit in the [README](README.md).

## Downgrading

Copy the older two files back. The newer state keys are ignored by older versions.
