# Board contract (optional)

Fields, notices, completions and note evidence are read only when `BOARD_NOTES` is on. Receipt lines (`Delivered:`, `Failed:`) are read only when `RECEIPTS` is on, independently of `BOARD_NOTES`. Your lead agent writes one field per line into a board card's note. These are conventions, not engine guarantees.

## Fields on a blocked card

```
Breadcrumb: Ambient Music › Store review fixes › Publish
Context: Fixed icon contrast, metadata and screenshots.
Question: Publish the fixes to the Store now?
Choices: Publish now | Hold for a test pass
Recommend: Publish now
Lane: tab-abc123
```

- A card in the `blocked` column with a nonblank `Question:` raises a question. Repeat `Question:`, `Choices:` and `Recommend:` for several questions.
- A lane's own ask always wins over the card; the card fills in what the ask lacks.
- `Lane:` joins that lane's messages to the card's thread. Cards and lanes linked in any order end in one thread.
- A card in `done`, or a lane that is closed, never raises an open question.
- Links must be HTTPS. Choices and labels are text, never commands.

## Updates

```
Notice: 2026-12-20T10:15:00Z Build finished — All 7 items are fixed.
```

Each line becomes a message in that card's thread and marks it unread. The inbox has no read of the agent's chat, so updates must be written to the card.

## Completions and evidence

```
Completed: Store fixes shipped
Screenshot: https://example.com/before.png
Diff: changes.diff
PR #31
```

A stopped lane needs explicit `Completed:` evidence in its done card to count. Local paths require choosing a local copy in the reader; the inbox does not open arbitrary paths or run a server.

## Receipts (RECEIPTS on)

1. Send posts `Answer <label> (<tabId>): <reply>` and `Receipt: <id>` to the agent.
2. The agent relays the answer, then appends `Delivered: <id> <time>` or `Failed: <id> <reason>` to a board note.
3. Only the matching line marks delivery. A reply stays **Sending...** until then; **Failed** offers Retry.
4. If nothing arrives, check the agent before returning the message to the inbox.

## Rules (RULES on)

**Remember as a rule** adds a line asking the agent to keep the decision. Delivered replies marked Remember appear under Decisions. The agent applies the rule; the inbox only lists it.
