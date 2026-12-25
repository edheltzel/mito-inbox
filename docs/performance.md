# Performance

How fast the Inbox shows a lane that asks, stops, fails or finishes, measured the same way before and after 2.1 phase 1.

## Simulated host

`npm run bench` renders the real bundle in headless Chrome against a host that copies three facts from Empryo 4.2.2: the raw event names a view may hear, the drop of events from other checkouts, and reads that take time (100 ms here, the data is read half way through). 100 trials per case on a virtual clock, spread over the 5 s cycle, 15 s timeout. A trial counts only when the row with the lane's thread key is visible in the section that outcome belongs to. `--bundle=base` runs the 2.0.1 bundle from the `v2.0.1` tag.

| Case, 100 ms read | 2.0.1 median | 2.0.1 p95 | 2.0.1 worst | 2.1 median | 2.1 p95 | 2.1 worst |
| --- | --- | --- | --- | --- | --- | --- |
| Same project, any outcome | 100 ms | 100 ms | 5,020 ms | 100 ms | 135 ms | 185 ms |
| Other project, ask | 2,540 ms | 4,770 ms | 5,020 ms | 300 ms | 520 ms | 550 ms |
| Other project, completed, closed, stopped, failed | 2,535 to 2,540 ms | 4,770 to 4,775 ms | 4,980 to 5,020 ms | 300 ms | 520 ms | 550 ms |
| Event inside a read | 5,030 ms | 5,030 ms | 5,030 ms | 130 ms | 130 ms | 130 ms |
| Panel shown again | 5,140 ms | 5,140 ms | 5,140 ms | 105 ms | 105 ms | 105 ms |
| Control: row never changes | 100% missed | | | 100% missed | | |

No misses in any other case. Two runs of the 2.1 bundle gave identical medians.

## Live app

Measured on 2026-12-25 in Ed's Empryo 4.2.2 window (`.dotfiles` workspace), Inbox panel open, with a probe build installed over the morph and the original 2.0.1 files restored afterwards (checksums match). The probe wrapped the real view, logged every read and every change to the bench rows to a local server, and kept its own filters so Ed's filters did not hide the rows. It is not part of the repo.

- **Stops, failures and completions:** one scripted headless lane (`empryo --headless --chat`) in `/tmp/inbox-bench-lane`, a second project, cycling a one-word reply (done), a chain of four file reads with a two-step limit (failed) and a long count with a 9 s timeout (stopped). The outcome kind is taken from the lane, so counts per kind differ. Start is the engine's `outcome.at`.
- **Asks:** batches of ten child tabs, each calling `ask_user` once. Start is the lane's `phaseSince` when it turns `waiting`. "Burst" asks come seconds after ten tabs start at once; "settled" asks come 10 to 20 s after start, once the engine is quiet.
- **End:** the first moment the row with the app's own thread key (`/private/tmp/inbox-bench-lane/headless`, `<repo root>/<tabId>`) is in its expected section. 2.0.1 shows stops and failures in Earlier; 2.1 was run with Show failed and stopped lanes under Updates on, as Ed's install will be.
- **Clock:** engine and window on one Mac. Probe-to-server time had a median of 7 ms and p95 11 ms, an upper bound on clock offset plus transport.
- **Timeout:** 15 s, counted as a miss. There were no misses.

| Case | 2.0.1 median | 2.0.1 p95 | 2.1 median | 2.1 p95 | Trials |
| --- | --- | --- | --- | --- | --- |
| Failed, other project | 2,559 ms | 3,843 ms | 750 ms | 1,079 ms | 40 / 41 |
| Stopped, other project | 2,552 ms | 5,333 ms | 632 ms | 992 ms | 39 / 29 |
| Completed, other project | 2,537 ms | 5,005 ms | 431 ms | 934 ms | 41 / 50 |
| Ask, settled | 2,264 ms | 5,057 ms | 670 ms | 1,350 ms | 10 / 10 |
| Ask, burst of ten new lanes | 4,065 ms | 4,596 ms | 1,721 ms | 2,914 ms | 20 / 10 |

Worst cases for 2.1: failed 1,540 ms, stopped 1,099 ms, completed 1,365 ms, settled ask 1,350 ms, burst ask 2,914 ms.

**Target (2.1/U4): p95 of 1.5 s or less, no misses.** Met for failures, stops, completions and settled asks. **Missed for asks during a burst of ten new lanes**: p95 2,914 ms. During that burst `bot.lanes` reads took 0.5 to 1.8 s in the engine (a lone read takes about 15 ms), and a row cannot appear before the read that carries it returns.

**Accepted:** Ed accepted the burst-ask miss in writing on 2026-12-25. The 2.1 build was installed in his app the same day.

### Where the remaining time goes

- **Engine publish:** a lane change reaches the lane file a median of 239 ms after the engine's own event time for headless lanes, and 152 ms for desktop asks. The morph cannot shorten this.
- **Timer:** other-project events never reach a view, so the Inbox reads lanes every 500 ms. Average wait 250 ms.
- **Read:** `bot.lanes` took a median of 15 ms alone and 189 ms when it overlapped a board or status read. 2.1 runs one read at a time, in the order they were asked for, so a held board or status read gets its turn even while lane events keep arriving. The one exception: a lanes read waits at most 200 ms behind a board or status read, then starts anyway.
- **Board notes:** a question Mito writes on a card waits for Mito's model turn first. That turn takes seconds (8.7 s and 41 s in the two turns checked for the plan); the Inbox's share after it is at most one 2 s board interval plus a read. With those two turns Mito's part is about 81% and 95% of the wait, and the morph cannot fix it. A lane's own ask skips that path.

### Reads and CPU

2.1 reads lanes every 500 ms, board every 2 s with board notes on (5 s off) and status every 5 s while the panel is visible, about 162 reads a minute against 36 for 2.0.1. A timed read waits at least four times the fastest of the last five reads of that query. Nothing is read while the panel is hidden. A read that returns the same data does not re-render the panel.

Renderer CPU over two alternating 110 s windows with the panel open and nothing changing: 2.0.1 35.6% and 25.24%, 2.1 22.8% and 23.24% of one core. Another agent tab was streaming in the same window, so the spread is noise; no rise was visible. Engine-side read cost was not isolated.
