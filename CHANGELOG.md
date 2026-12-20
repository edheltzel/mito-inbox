# Changelog

## 2.0.1

README screenshots and four UI fixes.

- The README has a hero image, a gallery and images beside their sections, in dark and light (`docs/images/`, rebuilt with `npm run docs:images`).
- Narrow sheet: every row now shares one left and right edge, and counts sit in one column.
- Project counts in the side menu use the same count as the quick-filter chips.
- The Projects chevron matches the open state in the narrow sheet and in `aria-expanded`.
- The Details line in an open thread stays pinned above the reply box at every width.
- The focusable panel root no longer draws an outline.
- Tests: an accessible-name audit, and screenshot checks for overlap, clipped text and contrast.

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
