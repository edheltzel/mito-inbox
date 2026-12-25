<a href="https://empryo.com">
  <img src="docs/images/banner-dark.svg" width="840" alt="Mito Inbox, made for Empryo: the Empryo mote floats above the Mito Inbox tab">
</a>

# Mito Inbox

An Empryo Morph that turns your agents' questions, running work and results into one inbox. Click **Mito Inbox** in the desktop title bar. Each piece of work is one thread, like an email conversation. Answer a question, check what is running, or archive what is done.

<p align="center">
<img src="docs/images/hero-dark.png#gh-dark-mode-only" alt="The Mito Inbox: a side menu with unread and type counts, quick filter chips, and threads grouped under Needs you, Running and Updates." width="900">
<img src="docs/images/hero-light.png#gh-light-mode-only" alt="The Mito Inbox: a side menu with unread and type counts, quick filter chips, and threads grouped under Needs you, Running and Updates." width="900">
</p>

It works from Empryo's own lane data and asks, so nothing else is needed. An optional "Mito mode" reads board-card notes, tracks delivery receipts and remembers rules. See [Configuration](docs/configuration.md) and [the board contract](docs/board-contract.md).

## What you get

<table>
<tr>
<td width="50%"><img src="docs/images/reader-dark.png#gh-dark-mode-only" alt="An open thread: the question and its two choices at the top, the context below, and the reply box fixed at the bottom." width="430">
<img src="docs/images/reader-light.png#gh-light-mode-only" alt="An open thread: the question and its two choices at the top, the context below, and the reply box fixed at the bottom." width="430"><br><b>Question first.</b> The question and the choices lead. Context and sender details follow. The reply box stays at the bottom.</td>
<td width="50%"><img src="docs/images/filters-dark.png#gh-dark-mode-only" alt="The Files and PRs filter is on. A line under the chips says the list shows threads with a pull request, diff or screenshot." width="430">
<img src="docs/images/filters-light.png#gh-light-mode-only" alt="The Files and PRs filter is on. A line under the chips says the list shows threads with a pull request, diff or screenshot." width="430"><br><b>Filters that explain themselves.</b> Every count matches what a click shows.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/bulk-dark.png#gh-dark-mode-only" alt="Three threads are selected. A bar shows three selected with Archive, Mark read, Mark unread, Skip and Clear." width="430">
<img src="docs/images/bulk-light.png#gh-light-mode-only" alt="Three threads are selected. A bar shows three selected with Archive, Mark read, Mark unread, Skip and Clear." width="430"><br><b>Bulk edit.</b> Select rows, then archive, mark or skip them with one Undo.</td>
<td width="50%"><img src="docs/images/archived-dark.png#gh-dark-mode-only" alt="The Archived view lists two threads. Each row has a Move to Inbox button." width="430">
<img src="docs/images/archived-light.png#gh-light-mode-only" alt="The Archived view lists two threads. Each row has a Move to Inbox button." width="430"><br><b>Archive.</b> Nothing is deleted. A new message brings a thread back.</td>
</tr>
</table>

<p align="center">
<img src="docs/images/narrow-list-dark.png#gh-dark-mode-only" alt="The narrow layout: an Inbox menu button, quick filter chips and the thread list." width="260">
<img src="docs/images/narrow-list-light.png#gh-light-mode-only" alt="The narrow layout: an Inbox menu button, quick filter chips and the thread list." width="260">
<img src="docs/images/narrow-reader-dark.png#gh-dark-mode-only" alt="The narrow layout with a thread open: the question and its choices at the top, the Details line pinned above the reply box." width="260">
<img src="docs/images/narrow-reader-light.png#gh-light-mode-only" alt="The narrow layout with a thread open: the question and its choices at the top, the Details line pinned above the reply box." width="260">
<img src="docs/images/narrow-menu-dark.png#gh-dark-mode-only" alt="The narrow layout with the Inbox menu open as a sheet: Unread, the four types, Archived, Projects and Settings." width="260">
<img src="docs/images/narrow-menu-light.png#gh-light-mode-only" alt="The narrow layout with the Inbox menu open as a sheet: Unread, the four types, Archived, Projects and Settings." width="260">
</p>

Under 800 px the side menu becomes an **Inbox** button that opens it as a sheet. The **Details** line stays pinned above the reply box.

## Install

Needs the Empryo desktop app (runtime 3) with Mito turned on. Copy `mito-home.json` and `mito-home.mjs` together into one of these folders:

| Folder | Who gets it |
|---|---|
| `.empryo/morphs/` in a repository | you, in that repository |
| `~/.empryo/morphs/` | you, in every repository |
| `.cells/` in a repository (committed) | everyone who clones it |

To install from a checkout, run `node scripts/install.mjs`. Add `--dir <folder>` for another folder, and `--mito-mode` to default the three board features on.

The desktop loads the bundle without a build. The CLI may show Off because the manifest requests desktop only. Leave the active theme alone. See [Cells and Morphs](https://empryo.com/docs/tools/morphs.md).

### First run

1. Open Cells & Morphs and check that **Mito Inbox** is on.
2. Turn Mito on if the panel says "Turn on Mito to see your lanes."
3. Click **Mito Inbox** in the title bar. With no lanes you see "Nothing needs you."
4. Start a lane that asks a question. It appears under Needs you. Open it, pick an answer and press Send. It shows **Sent**.
5. Optional: set the variables in Cells & Morphs (agent name, board notes, receipts, rules).

## Configuration

Four variables, set once in Cells & Morphs and stored outside the file: `AGENT_NAME`, `BOARD_NOTES`, `RECEIPTS`, `RULES`. All board features are off by default. See [Configuration](docs/configuration.md).

<p align="center">
<img src="docs/images/settings-mito-dark.png#gh-dark-mode-only" alt="The Settings page with Mito mode on: layout, top bar, action buttons, and what a reply sends, including the receipt line. A Decisions item is in the side menu." width="720">
<img src="docs/images/settings-mito-light.png#gh-light-mode-only" alt="The Settings page with Mito mode on: layout, top bar, action buttons, and what a reply sends, including the receipt line. A Decisions item is in the side menu." width="720">
</p>

## What works without the board

Native asks with their choices and brief, running lanes with their current step, completed work from lane outcomes, projects and worktrees, replies, archive, skip, bulk edit, search and filters. Board cards still supply titles and attached pull requests. Board notes are ignored until `BOARD_NOTES` is on.

## Using the inbox

Every feature, with what it does and where to find it, is listed in [Features](docs/features.md).

- **Threads.** One thread holds one piece of work: a board card, or a lane when it has no card. A new message marks the thread unread again. Opening it marks the whole thread read. Split into own thread moves one message out. Split lane moves all of one lane's messages. The original thread keeps a marker with Rejoin.
- **Group** switches between Task (threads, the default), Single messages, Project, Type and Status.
- **Side menu.** Inbox, Unread and the Question, Review request, Blocker and FYI rows each show a count. Archived, Projects, Decisions (when rules are on) and Settings follow.
- **Top bar.** Quick filters: All, Needs you, Files & PRs, Tasks, Running, then projects. Every count comes from the same filter that draws the list. Settings > Top bar switches to a needs-you strip.
- **Reading and replying.** The question and its choices come first. Context and the sender details follow, and the reply box stays at the bottom. Picking a choice writes it into the box, and the box is exactly what is sent. Mark unread with U.
- **Archive and skip.** Archive hides a thread from every Inbox count without deleting it (button, row action or E). A new message brings it back unread. Skip hides a question from Needs you until it changes and offers Undo.
- **Bulk edit.** x toggles a row, Shift+click selects a range, Esc clears. The bar offers Archive, Mark read, Mark unread, Skip and Move to Inbox, with one Undo toast per action.
- **Failed and stopped lanes.** They sit in Earlier by default. Settings > Show failed and stopped lanes under Updates makes each one an unread update with its reason, and counts failures in the "failed" total. A lane that still asks you something stays under Needs you.
- **Action buttons.** Settings > Action buttons: Text only, Icons and text, or Icons only. Narrow panels always use icons with tooltips.
- **Views.** The switcher at the top moves between Inbox, To-dos, Plans and Handoffs. To-dos, Plans and Handoffs arrive in a later update.
- **Full page.** Command+Shift+I opens the Inbox as its own page in the main window. The side panel stays as it is.
- **Past.** With text in the search box, a Past section lists matching archived threads, saved replies, closed lanes, recent sessions and projects.
- **Shortcuts.** / search, ? help, J/K and Enter to open, Esc to return, R reply, number keys to choose, Command+Enter to send. They are scoped to the panel.

Focus is the default layout. Settings > Layout > Split keeps the thread next to the list where space permits.

## Privacy

A reply is sent to your agent as a message that starts `Answer <lane> (<id>): <your reply>`. Settings shows exactly what is sent. Never put passwords or keys in a reply. The runtime keeps state per project, including up to 200 replies. Drafts are in memory only and are lost on reload.

## Upgrade

Copy the new `mito-home.json` and `mito-home.mjs` over the old ones, together. Saved state is kept and migrated once. See [MIGRATING.md](MIGRATING.md) and [CHANGELOG.md](CHANGELOG.md).

## Remove

Delete both files from the folder you installed to. State stays in `.empryo/cells-state.json` and is harmless. Delete the `mito-home` entry there to clear it.

## Known limits

- History and read marks are per project.
- Drafts are lost on reload.
- On first upgrade, an old archive or skip may still hide a changed question if the old and new choices join to the same slash-separated text, such as `A/B` and `C` versus `A` and `B/C`. Check Archived or the full Inbox for these questions.
- The panel needs Mito's lane data. It cannot read other chats.

## Develop

`src/` holds the modules (`home.mjs` wires state and data; `ui/` holds the views; `actions.mjs`, `keyboard.mjs`, `threads.mjs`, `messages.mjs` and `storage.mjs` hold behavior). `mito-home.mjs` is generated from them and is the only file users copy.

| Command | Does |
|---|---|
| `npm install` | installs the build tool (esbuild, dev only) |
| `npm run build` | writes `mito-home.mjs` from `src/` |
| `sh test/run.sh` | full suite in headless Chrome (needs Node and Google Chrome; set `CHROME` for another path) |
| `sh test/run.sh clean` | clean-install test with a mocked host: no cards, no saved state, defaults only. It does not load the Morph in Empryo or prove variable delivery. |
| `npm run format` | formats `src/` and `scripts/` with prettier |
| `npm run docs:images` | captures the README screenshots into `docs/images/` (headless, sample data, Lucide icons and Geist from `node_modules`) |
| `npm run check` | manifest size, documentation and install checks |

Run one case with `sh test/run.sh F14`. The first run fetches Preact into `test/vendor/`. That folder is not committed.

## Design

Geist typography, materials, search and button states on Empryo's controls, with theme tokens for all colors. Labels use 12/16 and 13/16, copy and buttons 14/20, headings 16/24 and 20/26. Spacing uses a 4 px base. Base surfaces use a 6 px radius and floating menus 12 px. Container queries follow the side panel, not the window.

## License

MIT. See [LICENSE](LICENSE).
