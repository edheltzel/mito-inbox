# Changelog

## 2.0.0

Reusable by other people.

- Configuration through Morph variables: `AGENT_NAME`, `BOARD_NOTES`, `RECEIPTS`, `RULES`.
- **Breaking:** board notes, delivery receipts and remembered rules are off by default. Turn them on for the previous behavior (Mito mode).
- Native lane data first: asks, running work, completions, projects. A failed board read no longer blocks the panel.
- Removed personal text rewriting, hidden test-like rows and the Atlas alias.
- Source split into `src/` modules and built into one `mito-home.mjs`; reproducible build, manifest size check.
- Versioned saved state with migration, trimming and a visible message.
- Clean-install test; documentation for install, configuration, the board contract, migration and removal.
- Reply and receipt wording: Sent when receipts are off.

## 1.6.0

Archive, Skip, bulk edit, Action buttons, narrow-panel menu, Files & PRs and Review request labels, question-first reading, and the review fixes up to R18.
