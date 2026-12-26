# Configuration

Set these in Cells & Morphs. They are stored in `.empryo/cells-state.json`, not in the file, so one shared copy works for everyone. A project value beats your global value, which beats the default.

| Variable | Default | Values | Effect |
|---|---|---|---|
| `AGENT_NAME` | `Mito` | any text | What the inbox calls the lead agent: the footer status, "Updates from ...", the compose target and reply prompts. Blank uses the default. |
| `BOARD_NOTES` | `off` | `off`, `on` | Read board-card notes: `Breadcrumb:`, `Context:`, `Question:`, `Choices:`, `Recommend:`, `Lane:`, `Notice:`, `Completed:` and note evidence. Off ignores note text; titles and attached pull requests are still used. See [the board contract](board-contract.md). |
| `RECEIPTS` | `off` | `off`, `on` | Track `Delivered:` and `Failed:` notes for replies. Off shows **Sent** at once and keeps the ask until it resolves. On shows Sending, Delivered or Failed with Retry. |
| `RULES` | `off` | `off`, `on` | Offer **Remember as a rule** when replying and a **Decisions** folder. |

If Settings says "Variables: not provided by this Empryo", the host does not pass variables to views. The inbox then behaves as Mito mode (all three features on) with the agent name Mito, which is the behavior of versions before 2.0. Update Empryo to use the variables.

## Mito mode

Mito mode is the name for turning on all three board features (`BOARD_NOTES`, `RECEIPTS` and `RULES`) for a lead agent that writes the board conventions. It is a preset, not a separate switch.

| | Native (default) | Mito mode |
|---|---|---|
| Source of questions | lane asks | lane asks plus blocked-card `Question:` notes |
| Updates | none | `Notice:` lines |
| Replies | Sent | Sending, Delivered, Failed |
| Rules | none | Remember as a rule, Decisions |

## Settings inside the inbox

Settings (in the side menu) holds layout (Focus or Split), top bar (quick filters or needs-you strip), Action buttons (Text only, Icons and text, Icons only), relative times, hiding quiet lanes, and showing failed and stopped lanes under Updates (off by default). These are saved in the panel's state, per project. Settings also shows what a reply sends to your agent.

## Ed's install preset

The public build has no helper and runs nothing beyond the Inbox's own Git, sessions and tabs pulses. Ed's add-ons are an install-time preset of the same morph. Source is in `addons/ed/` and is never packed. `npm run build` also writes an Ed bundle to the git-ignored `dist/ed/`.

| Command | Add-ons on | Helper |
|---|---|---|
| `node scripts/install.mjs` | none | not declared |
| `node scripts/install.mjs --mito-mode` | none | not declared |
| `node scripts/install.mjs --ed` | none | not declared |
| `node scripts/install.mjs --ed --with todo` | todo | declared, started with `todo` |
| `node scripts/install.mjs --ed --with todo,docs,muse` | those named | declared, started with `todo docs muse` |

- **Ed's own install** runs Mito mode, and a plain `--ed` leaves `BOARD_NOTES`, `RECEIPTS` and `RULES` off, so the command to use is `node scripts/install.mjs --ed --mito-mode --with todo,docs,muse`. It turns Mito mode on, declares the helper as `bun mito-inbox-helper.mjs todo docs muse`, adds only the todo and docs pulses, and sets `show_failures` on.
- `--with` takes `todo`, `docs`, `muse`, comma separated, once. It implies `--ed`. An unknown name, a repeated name, a repeated or empty `--with`, `muse` without `docs`, or any argument the installer does not know (including `--with=docs` and stray words) stops the install before anything is written.
- `--ed` also turns on "Show failed and stopped lanes under Updates" (`show_failures`) as the install default. Your own choice in Settings still wins: Empryo keeps a shared morph's saved state in the project's `.empryo/cells-state.json` and treats the file's `state` only as the starting value, so a reinstall rewrites the starting value and does not touch your saved choice (Empryo's Cells & Morphs docs, "Where your settings live"). Not checked in the live app. A public install leaves it off.
- An install checks that every file it needs exists, writes them under temporary names, and only then renames them into place. A failed install puts every file back as it was, byte for byte, and removes the temporary files and the folders it made (never one it did not create, and only while empty). If putting a file back fails too, the installer keeps the backup folder, names it in the error and exits with an error, so nothing is lost. An empty `--dir` is refused. The Ed files (bundle, manifest, helper) carry one build id; an install from a set that mixes builds is refused, and staging them is all-or-nothing.
- The installer will not touch the default folder (`~/.empryo/morphs`) by accident. Inside an Empryo lane (the `EMPRYO_TMP` variable is present, even if empty) it needs an explicit `--dir` that really lies under a `.empryo/tmp` folder; symlinks and letter-case aliases are resolved before the check, and the folder is pinned: if it is swapped for another one while installing, the install stops. With no terminal on stdin it refuses the default folder. From your own terminal, `node scripts/install.mjs --ed --with …` works as before. The install check runs with a temporary `HOME` and fails, naming the file and whether its content or only its time changed, if the real `~/.empryo/morphs/mito-home.*` of the account's home changes (an approved outside write also trips it). The helper file name is fixed (`mito-inbox-helper.mjs`); no manifest chooses what gets copied or removed.
- Pulses are added only for named add-ons, and the helper's `run` line is `bun mito-inbox-helper.mjs` plus the same names as plain arguments, with `port` and `hint` like Pick Up's. With no names the helper exits.
- The docs add-on serves plan files to any local process on this Mac, the same as Pick Up does. The helper listens on 127.0.0.1 only, answers GET only (plus one POST, `/muse/open`, described below), requires the exact Host, and refuses any request that carries Origin, Referer, Sec-Fetch-Site or Sec-Fetch-Dest, which keeps web pages out (Node's fetch sends only Sec-Fetch-Mode, so it still works). Reading needs no token, so any local program can read the listed plans and handoffs. It returns no absolute paths and reads only inside each routed repo's `docs/plans`.
- With `--with docs,muse` the helper also serves `POST /muse/open`, which starts one Muse review (`bun muse open <plan> --json --print-url --timeout 1800`, fixed arguments, no shell) and returns its local URL. The request must carry the helper's start-up token in `x-mito-token`, a plan id from the listing, and the one-time number issued for that file's full twin, and it must pass the same Host, Origin, Referer and Sec-Fetch checks. Only a full plan (never a human twin or a handoff) inside a routed repo's `docs/plans` can be opened, the file must not be a symlink, at most three reviews run at once, and a second press on the same plan returns the same URL. The helper checks the file again when Muse prints its URL and kills the review with a 409 if the file's real path, device or inode changed. Each review is started through a small lifeline process of the helper itself, so it dies when the helper stops, receives SIGTERM, SIGINT or SIGHUP, or is killed with SIGKILL. The token is made at start, lives only in memory, and is sent in the snapshot, not written to disk or logs. It stops browsers and accidental calls. It does not defend against local programs: any process on this Mac can read it from `GET /docs` and open Muse on a listed plan, which is accepted (D-28).
- State exception: the todo add-on writes one per-install key file, `route.key`, which makes the route IDs in `/todo` stable across restarts. Read-only still applies to task lists and documents; this key is the only thing the helper writes. The folder is `~/.local/state/mito-inbox` by default (so the file is `~/.local/state/mito-inbox/route.key`) and `MITO_HELPER_STATE` overrides it. The folder and the file must be mode 0700 and 0600 and owned by you; the helper publishes a completed temporary file by hard link without replacing an existing one. If the folder or file is unusable, the IDs come from a random key held in memory, so they change after a restart.
- State exception: the todo add-on writes one per-install key file, `route.key`, which makes the route IDs in `/todo` stable across restarts. Read-only still applies to task lists and documents; this key is the only thing the helper writes. The folder is `~/.local/state/mito-inbox` by default (so the file is `~/.local/state/mito-inbox/route.key`) and `MITO_HELPER_STATE` overrides it. The folder must be a real directory (not a symlink) with mode exactly 0700, and the file a regular file (not a symlink) with mode exactly 0600, both owned by you; the helper publishes a completed temporary file by hard link without replacing an existing one. If the folder or file is unusable, the IDs come from a random key held in memory, so they change after a restart.
- A plain install over an Ed install removes the helper file and writes the public manifest again.
- `--ed` writes the names of the add-ons that install runs (`none` when empty) into the installed Ed bundle. It is not a variable, so a saved setting cannot change it. To change the add-ons, install again with the command above. The public manifest never has an `ED_` variable.
- `npm run check` runs `scripts/check-public.mjs`, which fails if the public manifest has a `helper`, a `127.0.0.1` URL or an `ED_` variable, or if the public bundle contains `tuxedo`, `Muse` or the helper port.
- Settings shows an **Add-ons** section only in an installed Ed bundle, from the names written at install. The public bundle does not contain that code: "Add-ons on: todo, docs" (or "none") and the command that changes them. A public install has no such line.
