# Features

This page names every feature of the Mito Inbox and says what it does. `npm run check` compares it with the code and the rendered panel, so a feature cannot be added or removed without this page changing too.

## How to read this page

1. Find the area you care about in the headings below.
2. Read the **What it does** column for the feature you want.
3. Look at **Where** to find it in the panel.
4. If **Needs** names a variable, set it in Cells & Morphs first. `BOARD_NOTES`, `RECEIPTS` and `RULES` are on or off. `AGENT_NAME` takes text, the name of your lead agent, such as Mito. See [Configuration](configuration.md).

The last two columns are for people who change the code. **Covers** lists what the feature is made of: `export:` is a function in `src/`, `var:` a variable, `intent:` an action the panel asks Empryo to do, `extension:` a place the morph adds to the app, `pulse:` a feed the panel reads on a timer, `state:` a saved setting, `key:` a keyboard key and `control:` a button, box or menu item by its visible name. **Test** names the tests that prove it; `capture:` means the docs screenshot run renders it.

## Threads and sections

A **thread** is one row in the list. It holds everything about one piece of work: a board card, or a lane when the lane has no card. A **lane** is one agent chat that is working for you.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| TH-1 | One thread per piece of work | Groups every message about the same card or lane into one row, newest first. | Inbox list | - | `export:src/threads.mjs#allConvosImpl` `export:src/messages.mjs#collect` `export:src/messages.mjs#message` `export:src/ui/list.mjs#threadListImpl` `export:src/ui/list.mjs#threadItemImpl` `export:src/ui/threads.mjs#threadsImpl` `export:src/util.mjs#displayTitle` `export:src/util.mjs#root` `export:src/util.mjs#name` | F01, F02, F06 |
| TH-2 | Sections | Sorts open threads into Needs you, Sending, Running, Updates and Earlier. Earlier starts folded; click a section name to fold or unfold it. | Inbox list | - | `export:src/ui/list.mjs#threadLayoutImpl` `export:src/ui/list.mjs#threadSectionImpl` `export:src/util.mjs#labels` `state:fold` `control:Updates` | R12, Y13 |
| TH-3 | Read and unread | A new message marks its thread unread (bold). Opening the thread marks all of it read. | Inbox list | - | `state:seen` `state:opened` `state:unread` `control:Unread` | F06, F07, R16, M03 |
| TH-4 | Split and rejoin | Split into own thread moves one message out of a thread. Split lane moves all of one lane's messages. The original thread keeps a marker with Rejoin. | Reader, message menu | - | `export:src/actions.mjs#dropSplitImpl` `state:splits` | F05, F03, R03 |
| TH-5 | Failed and stopped lanes under Updates | When switched on, a failed or stopped lane that asks nothing becomes an unread update that shows its reason, and failures count in the failed total. A lane that still asks you something stays under Needs you. | Settings | - | `state:show_failures` `control:Show failed and stopped lanes under Updates` | Y10, Y11, Y12, Y13, Y14, Y15 |
| TH-6 | Live updates | While the panel is visible it reads lanes every 500 ms, the board every 2 s (5 s with board notes off) and status every 5 s. Showing the panel again, Refresh now in Settings and Retry after a failed read each read all three at once. A lane event from this project reads lanes at once; a finished turn or an answered question also reads the board. Nothing is read while the panel is hidden. | Whole panel | - | `export:src/sync.mjs#useSync` | Y01, Y02, Y03, Y04, Y05, Y06, Y07, Y16, Y17, Y18, Y19, Y20, Y21, Y22, Y23, Y24 |
| TH-7 | Running step | A running lane shows the step it is on now, such as its current to-do. | Inbox list, reader | - | `export:src/steps.mjs#stepFor` `export:src/steps.mjs#stepLine` | F02, R12 |
| TH-8 | Relative times | Shows ages such as 5m or 2h instead of clock times. | Settings | - | `state:relative` `control:Relative times` `export:src/util.mjs#age` `export:src/util.mjs#today` | capture:v=settings |

## Reading and replying

The **reader** is the view that opens when you click a thread. An **ask** is a question a lane is waiting on you to answer.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| RD-1 | Question first | Shows the question and its choices first, then the context and who sent it. The reply box stays at the bottom. | Reader | - | `export:src/ui/reader.mjs#detailImpl` `export:src/ui/reader.mjs#conversationImpl` `export:src/ui/question.mjs#questionImpl` `control:Back` `control:Your reply` `control:Pick an option or write a reply` `control:Other…` | N02, B2, capture:v=reader |
| RD-2 | Reply | Picking a choice writes it into the reply box. Send delivers the box to your lead agent (the agent name, such as Mito). An answer to a lane's question starts with `Answer <lane> (<id>):` so the lead agent knows which lane it is for. A reply to a board notice that names no lane starts with `New message for <agent>: Regarding <project> / <title>:`. | Reader | - | `export:src/ui/composer.mjs#sendImpl` `intent:reply` `state:history` `state:sent` `control:Reply` `key:enter` `key:r` `key:1-9` | B2, U1, X03 |
| RD-3 | Retry a failed send | A reply that was not delivered shows Failed, retry in the list. Open it and click Retry to send it again with a new receipt. | Reader, Sending section | `RECEIPTS` | `export:src/ui/composer.mjs#retryImpl` `state:outbox` | P1A, RC1 |
| RD-4 | Add a note to a choice | Opens a note box of up to 500 characters under a question. The note goes into your reply with the choice. | Reader | - | `control:Add note` | capture:v=reader |
| RD-5 | New message | Writes a message to your agent that is not an answer to a question. | Reader | - | `intent:compose` `control:New message` `control:Cancel` | capture:v=compose |
| RD-6 | Mark unread | Marks the open or focused thread unread again (U). | Reader, message menu | - | `export:src/actions.mjs#markUnreadImpl` `control:Mark unread · U` `control:Message actions` `key:u` | F04, M03 |
| RD-7 | Receipts | With receipts on, a reply carries a receipt id and shows Sending until your agent writes Delivered or Failed on the board card. | Reader, Sending section | `RECEIPTS` | `state:confirmed` | RC1, RC2, P1A |
| RD-8 | Remember as a rule | Adds a line asking your agent to keep the decision; saved rules list under Decisions. | Reader, side menu | `RULES` | `var:RULES` `state:rules` `control:Decisions` | RC3, C04, capture:v=decisions&mode=mito |
| RD-9 | Agent name | Names the lead agent that replies go to, for example Mito. | Settings, every reply | `AGENT_NAME` | `var:AGENT_NAME` `export:src/config.mjs#DEFAULT_AGENT` `export:src/config.mjs#configFrom` | X04 |

## Evidence

**Evidence** is something a lane attached to its message: a file, a screenshot, a **diff** (the lines a change adds and removes) or a **pull request** (a PR: a proposed change on GitHub waiting for review).

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| EV-1 | Attachments | Lists each attachment under the message. Click one to preview it in the panel; links open in your browser. | Reader | - | `export:src/evidence.mjs#evidenceFor` `export:src/ui/evidence-view.mjs#evidenceImpl` `control:Back to thread` | R09, capture:v=evidence |

## Side menu

The **side menu** is the column on the left of the panel.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| SM-1 | Inbox and type rows | Inbox, Unread and the Question, Review request, Blocker and FYI rows each show a count and filter the list. | Side menu | - | `control:Inbox` `control:Question` `control:Review request` `control:Blocker` `control:FYI` `control:Collapse Inbox` `state:inbox_open` | N09, S01 |
| SM-2 | Projects | Lists projects with their counts. Show all switches between active and all projects. | Side menu | - | `export:src/ui/navigation.mjs#projectButtonsImpl` `export:src/threads.mjs#statsImpl` `state:projects` `state:all_projects` `control:Projects` | S02, capture:v=menu&w=321 |
| SM-3 | Archived | Shows archived threads, each with Move to Inbox. | Side menu | - | `export:src/ui/list.mjs#archivedListImpl` `control:Archived` `control:Move to Inbox` | N04, B08, capture:v=archived&reveal=1 |
| SM-4 | Settings | Opens the Settings page. | Side menu | - | `export:src/ui/settings.mjs#settingsImpl` `control:Settings` | capture:v=settings |
| SM-5 | Status check | Status check above Decisions asks your agent for a status check at once, with no draft step. The arrow beside it opens a menu: Status check · all projects, then Regroup <project> for the project in view and for the other active projects (up to 8 in all). The text goes to your agent as typed, so its regroup routine picks it up. Hidden while your agent is off. Arrow keys move in the menu and Esc closes it. | Side menu, narrow menu | - | `export:src/ui/status.mjs#statusRowImpl` `export:src/ui/status.mjs#statusMenuImpl` `intent:status` `control:Ask Mito for a status check` `control:Regroup a project` | U21A, U21B, U21C, U21D, U21E, U21F, U21G, U21H, U21J, U21K, U21L, U21M, capture:v=list |

## Top bar

The **top bar** sits above the list and holds quick filters.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| TB-1 | Quick filters | All, Needs you, Files & PRs (threads with attached files or pull requests), Tasks and Running, then pinned projects. Each count comes from the same filter that draws the list. | Top bar | - | `export:src/ui/topbar.mjs#chipsImpl` `control:All` `control:Needs you` `control:Files & PRs` `control:Tasks` `control:Running` `control:Clear Files & PRs` | N10, R15, capture:v=chips |
| TB-2 | Pinned projects | Pins a project as a chip next to the quick filters. | Top bar | - | `state:pins` `control:Pick a project to pin it here` | M02 |
| TB-3 | Needs-you strip | An alternative top bar that names what waits on you, with view tabs and a project picker. | Settings > Top bar | - | `export:src/ui/topbar.mjs#stripImpl` `state:topbar` `control:Needs-you strip` `control:Quick filters` `control:Project` | capture:v=settings |

## Filters and search

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| FS-1 | Search | Searches the messages in the list as you type. Press / or Command+K to jump to the search box. | Toolbar | - | `export:src/ui/toolbar.mjs#toolsImpl` `control:Search messages` `control:Clear search` `key:/` `key:k` | T01, F12, U3 |
| FS-2 | Filter | Filters by type, project and state, and by unread only. Clear all removes every filter. | Toolbar | - | `export:src/ui/threads.mjs#scopeImpl` `control:Filter` `control:Clear all` `control:Type` | B04, F11, R01 |
| FS-3 | Past | When you type in the search box, a Past section follows the results. It lists archived threads, saved replies with their status (Sent, Delivered, Sending or Failed), closed lanes Empryo still lists, recent sessions in this workspace and matching projects. Each group shows its first 20 matches, and Show all lists the rest. Archived threads and replies open in the reader. A Show project row shows that project. Closed lanes match their project name, as shown, and their worktree name. Past never changes the counts or chips. | Below search results | - | `export:src/search.mjs#pastMatches` `export:src/ui/past.mjs#pastImpl` `control:Show project` `control:Show all` | V10, V11, V12, V13, V14, V15, V16, V17, V18 |

## Sort and group

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| SG-1 | Sort | In the Task (threads) view, sorting works inside each section, so an older Needs you thread still shows above a newer Running thread. There, Urgency and Newest both put the newest thread first, and Project orders by project name. With Group by Project, Urgency and Newest order the project sections by their most recent thread, and Project orders them A to Z. Group by Type or Status keeps its fixed section order and sorts inside each section. In the Single messages view, Urgency keeps the grouped sections, while Newest and Project show one flat list ordered by time or by project name. | Toolbar | - | `control:Sort` `control:Urgency` `control:Newest` | F09, capture:v=sheets |
| SG-2 | Group | Shows Task (threads, the default), Single messages, Project, Type or Status. | Toolbar | - | `export:src/ui/list.mjs#groupImpl` `export:src/ui/list.mjs#itemImpl` `state:grouping` `control:Group` `control:Task (threads)` `control:Single messages` `control:Status` | F11, R04, C02 |

## Archive, skip and bulk edit

**Archive** hides a thread from every count without deleting it. **Skip** hides one question from Needs you until it changes.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| AB-1 | Archive | Archives a thread from its row, the reader or with E. A new message brings it back unread. | List row, reader | - | `export:src/actions.mjs#archiveImpl` `export:src/actions.mjs#unarchiveImpl` `state:archived` `control:Archive` `control:Archive thread` `key:e` | N05, R05, R06, R14 |
| AB-2 | Skip | Hides a question from Needs you until it changes, with Undo. | Reader | - | `export:src/actions.mjs#bulkSkipImpl` `state:skipped` `control:Skip` `control:Skip for now: hides this from Needs you until it changes. You can undo it.` `control:Undo` | N07, R02, B09 |
| AB-3 | Bulk edit | Select rows with x or the check box, a range with Shift+click, all in view with Select all. The bar offers Archive, Mark read, Mark unread, Skip and Move to Inbox, each with one Undo. | List | - | `export:src/actions.mjs#togglePickImpl` `export:src/actions.mjs#selectAllImpl` `export:src/actions.mjs#bulkArchiveImpl` `export:src/actions.mjs#bulkUnarchiveImpl` `export:src/actions.mjs#bulkReadImpl` `export:src/actions.mjs#bulkUnreadImpl` `export:src/ui/bulk.mjs#bulkBarImpl` `export:src/ui/bulk.mjs#selectAllBarImpl` `control:Select thread` `control:Select all in this view` `control:Archive selected` `control:Mark read` `control:Mark unread` `control:Clear selection` `key:x` | B01, B02, B03, B05, B10, B12, B13 |
| AB-5 | Select a whole group | Each group header in the thread list (Needs you, Running, Updates, Earlier and the others) has its own check box at the left of the header band, next to the collapse toggle and not inside it. One click selects every thread in that group and the bulk bar counts them; it shows a dash when only some are selected, and a click then selects the rest. A second click clears the group. It works on a collapsed group too and selects the hidden threads, and clicking it never collapses the group. The group keeps its visible count and the check box is named Select all N in the group. The Snoozed, Muted and Done groups have none. | List | - | `export:src/actions.mjs#groupPickImpl` `control:Select group` | GS01, GS02, GS03, GS04, GS05, GS06, GS07P, GS07C, GS08 |
| AB-4 | Mark all as read | Marks every thread in view as read. | Toolbar | - | `control:Mark all as read` | F04 |

## Triage

**Triage** parks a thread as Snoozed, Muted or Done so it leaves the open sections.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| TR-1 | Snooze, mute and done | Opens Thread actions to move a thread to Snoozed (for three hours, at most until midnight, or until 9:00 tomorrow), Muted or Done. Each has its own folded section. Return to inbox brings it back. | Reader > Thread actions | - | `export:src/ui/composer.mjs#triageImpl` `export:src/util.mjs#snoozeUntil` `export:src/util.mjs#triageKey` `state:triage` `control:Thread actions` `control:Snooze · Later today` `control:Snooze · Tomorrow at` `control:Mute` `control:Done with message` `control:Return to inbox` | capture:v=reader |

## Settings

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| ST-1 | Layout | Focus opens a thread in place of the list. Split keeps the list beside it when there is room. | Settings | - | `state:layout` `control:Focus` `control:Split` | capture:v=settings |
| ST-2 | Action buttons | Text only, Icons and text, or Icons only. Narrow panels always use icons with tooltips. | Settings | - | `state:actions` `control:Text only` `control:Icons and text` `control:Icons only` | B06, B07 |
| ST-3 | Hide quiet lanes | In the Single messages view with no filter, hides the Quiet group: lanes and finished work with nothing new for you. The default thread list does not change. | Settings | - | `state:hide_quiet` `control:Hide quiet lanes` | capture:v=settings |
| ST-4 | Refresh now | Reads lanes, board and status again at once. | Settings | - | `control:Refresh now` | Y08 |

## Keyboard shortcuts

Shortcuts work only while the panel has focus.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| KB-1 | Shortcuts | / search, ? help, J/K or arrows to move, Enter to open, Esc to go back or clear, R reply, 1-9 pick a choice, Command+Enter send, U unread, E archive, X select. | Panel | - | `export:src/keyboard.mjs#keysImpl` `key:?` `key:j` `key:arrowdown` `key:arrowup` `key:escape` `control:Keyboard shortcuts` | B05, B09, B11 |

## Narrow layout

Below 800 px wide the panel changes shape.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| NL-1 | Inbox sheet | The side menu becomes an Inbox button that opens it as a sheet. | Narrow panel | - | `export:src/ui/navigation.mjs#narrowTopImpl` | S01, S04, S05, capture:v=menu&w=321 |

## Mito mode and the board

**Mito mode** turns on the three board features. A **board note** is a line such as `Question:` or `Notice:` that your agent writes on a board card.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| MM-1 | Board notes | Reads Breadcrumb, Question, Choices, Lane and Notice lines from board cards. | Every view | `BOARD_NOTES` | `var:BOARD_NOTES` | T01, F03, F04, F05 |
| MM-2 | Receipts setting | Turns delivery receipts on, see RD-7. | Settings in Cells & Morphs | `RECEIPTS` | `var:RECEIPTS` | RC1, RC2 |
| MM-3 | Title bar button | Mito Inbox in the title bar opens and hides the panel. | Title bar | - | `extension:home` `intent:hide` | capture:v=list |

## Health line

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| HL-1 | Health line | Shows whether Mito is working, the **cache** state (whether the model still holds this chat in memory, which makes the next turn faster and cheaper) and the time of the last update. It shows Offline · Retry when a read fails. | Bottom of the side menu | - | `pulse:tabs` `control:Dismiss` | C01, C02, C03 |
| HL-2 | Changes and sessions | Counts changed files and recent sessions in Settings. | Settings | - | `pulse:git` `pulse:sessions` | capture:v=settings |

## Views and the full page

The **switcher** is the row of four buttons at the top of the panel. The **full page** is the same Inbox opened as its own tab in the main window, next to My work and My tools.

| ID | Feature | What it does | Where | Needs | Covers | Test |
| --- | --- | --- | --- | --- | --- | --- |
| VW-1 | Switcher | Moves between Inbox, To-dos, Plans and Handoffs. The Inbox keeps its open thread, draft, filters and scroll while you are away, and its keyboard shortcuts work only while it is shown. Plans says Empryo keeps plans in each chat's Plan panel, and Handoffs says Empryo has no handoff list; neither has a button. Below 540 px wide the buttons show icons only and keep their names for screen readers. | Top of the panel | - | `export:src/ui/shell.mjs#switcherImpl` `export:src/ui/plans.mjs#plansImpl` `state:view` `control:To-dos` `control:Plans` `control:Handoffs` | V01, V02, V03, V04, V05, P20, P21, P22, capture:v=todos |
| VW-2 | Full page | Command+Shift+I opens the Inbox as a page in the main window. The side panel stays where it is and still resizes. Both share saved settings and one set of reads; each keeps its own open thread and draft. The title-bar Mito Inbox button still opens and hides only the side panel. | Main window, any chat | - | `extension:inbox-page` `reflex:mod+shift+i` | X06, X07, Y25 |
| VW-3 | Open Inbox in the Mito tree | Adds an **Open Inbox** button to each project row in Mito's tree. It opens the Inbox full page. It is only an action on the app's own rows: it shows no unread count and changes nothing else in the tree, and it does not appear while Mito is off. | Mito tree, project rows | - | `extension:inbox-page` | U18A, U18B, U18C |
| TD-1 | To-dos | Shows the tasks every lane already carries, grouped by project and then by lane, each with its state: Doing, Blocked, To do or Done. Done tasks sit behind their own toggle and the Filter button picks which states show (see TD-2 to TD-5). It is read only: no checkboxes and no edit controls. Each task row is a button that opens its lane's thread in the Inbox and moves focus into the reader; a lane with no thread there (for example an archived one) says so and stays in To-dos until you leave the view or the lane gets a thread. If the lanes read fails, the view says the lanes are unavailable, keeps the last known tasks and offers Retry. A lane with no tasks is not listed, and when none has any, the view says so. | Switcher, To-dos | - | `export:src/todos.mjs#todoGroups` `export:src/todos.mjs#todoState` `export:src/todos.mjs#todoLabel` `export:src/ui/todos.mjs#todosImpl` `control:Open lane` | T10, T11, T12, T13, T14, T15, T16, T17, T18 |
| TD-2 | Collapsible projects and lanes | Each project header and each lane header under it is a toggle with a chevron and a count of its open tasks, styled like the Inbox group headers. Collapsing is remembered per project and per lane, shared by the side panel and the full page, and a collapsed group stays collapsed when new tasks arrive. The count keeps counting while it is collapsed. Toggling a group never drops other marks. A saved mark for a project or lane that no longer exists is dropped only after three successful full lanes reads in a row without it (never on a partial or failed read); groups whose lanes have no tasks keep their marks, and marks saved by older versions are shown and toggled from the same converted list when they match one project or lane, and are dropped after the same three reads otherwise. The Inbox's own marks are never touched. A long unbroken project name wraps inside its header instead of pushing the count off. | Switcher, To-dos | - | `state:fold` `export:src/grouping.mjs#foldKey` `export:src/grouping.mjs#isOpen` `export:src/grouping.mjs#migrateFold` `export:src/grouping.mjs#liveFold` `export:src/grouping.mjs#missedFold` `export:src/ui/grouping.mjs#groupTreeImpl` | G01, G07P, G07C, G08, G12, G13, G14, G15 |
| TD-3 | Done toggle | Done tasks are hidden by default behind a collapsed **Done** toggle with its count, at the end of each lane. Opening it shows that lane's done tasks; whether it is open is remembered like the other toggles. A lane with no done tasks has no toggle. | Switcher, To-dos | - | `export:src/grouping.mjs#groupView` | G02, T10 |
| TD-4 | To-do state filter | The Filter button opens the Inbox's filter popover with To do, Doing, Blocked and Done, each with its count over every project. The default view is everything except Done. Picking states shows them as removable chips under the button and applies to every project and lane; removing the last chip, or picking the default set again, returns to the default view. With Done picked its toggles open in place, with Done unpicked they disappear, and a project or lane with nothing left is not listed. | Switcher, To-dos | - | `export:src/grouping.mjs#STATES` `export:src/grouping.mjs#STATE_LABEL` `export:src/grouping.mjs#DEFAULT_STATES` `export:src/grouping.mjs#stateCounts` `export:src/grouping.mjs#toggleState` `export:src/ui/grouping.mjs#groupFilterImpl` | G03, G04, G06 |
| TD-5 | To-do keyboard | J, K and the arrow keys move focus through the Filter button, the headers and the task rows; Enter and Space on a header open or close it; Escape closes the filter popover and returns focus to Filter. Headers and chips have the same accessible names as the Inbox's: each header says whether it is expanded and its count says what it counts. | Switcher, To-dos | - | `export:src/ui/grouping.mjs#groupKeysImpl` `key:escape` | G05 |

## Something went wrong?

**A reply says Failed, retry.**

1. Click the failed message to open it.
2. Click **Retry**.
3. If it fails again, check that Mito is on in Empryo.

**The panel says Offline · Retry or Cannot reach Mito.**

1. Check that Mito is on in Empryo.
2. Click **Retry**.
3. If it stays offline, close the panel and open it again from **Mito Inbox** in the title bar.

**The panel says Turn on Mito to see your lanes.**

1. Turn Mito on in Empryo.
2. Open the panel again.

**A setting from this page is missing.**

1. Check the **Needs** column for that feature.
2. Open Cells & Morphs in Empryo.
3. Set that variable for Mito Inbox.
4. Open the panel again.

**Settings says Variables: not provided by this Empryo.** Your Empryo does not pass variables to views, so the Inbox runs in Mito mode with the agent name Mito. See [Configuration](configuration.md).

## Internal

These parts of the code are not features on their own. Each line says why.

- `key:arrow*`: arrow keys on a choice move between options and are not taken over by the panel.
- `export:src/index.mjs#default`: the bundle entry that re-exports the view.
- `export:src/home.mjs#default`: wires state and data for every feature above.
- `export:src/actions.mjs#addEntryImpl`: shared helper for list writes used by archive and skip.
- `export:src/actions.mjs#showImpl`: opens a thread; used by the list and keyboard.
- `export:src/storage.mjs#CAP`: size limit for saved lists.
- `export:src/storage.mjs#UNREAD_CAP`: size limit for saved unread marks.
- `export:src/storage.mjs#STATE_VERSION`: saved-state version for migration.
- `export:src/storage.mjs#migrateState`: trims and migrates saved state once.
- `export:src/util.mjs#plain`: strips Markdown marks from text.
- `state:stateVersion`: saved-state version for migration.
- `state:needs`: manifest default from 1.x; not read by the view.
- `state:running`: manifest default from 1.x; not read by the view.
- `state:quiet`: manifest default from 1.x; not read by the view.
- `state:new_runs`: manifest default from 1.x; not read by the view.
- `export:src/ed.mjs#addonsFrom`: Ed bundle only; returns the add-on names the installer baked into the bundle, or nothing when none were baked. A saved setting cannot change them.
- `export:src/ed.mjs#addonsSection`: Ed bundle only; the Settings line that lists the add-ons that are on.
- `export:src/ed.mjs#docsView`: Ed bundle only; the Plans and Handoffs reader for the docs add-on. It reads plan and handoff text from the docs snapshot and fetches nothing.
- `export:src/ed.mjs#docsSnapshot`: Ed bundle only; turns the docs pulse rows into one snapshot, cached by the content of every row.
- `export:src/ed.mjs#docsSelections`: Ed bundle only; keeps the open file of the Plans tab and of the Handoffs tab in the panel, so switching tabs loses neither.
- `export:src/ed-off.mjs#addonsFrom`: public bundle stand-in for `ed.mjs`; no add-ons, no add-on text.
- `export:src/ed-off.mjs#addonsSection`: public bundle stand-in for `ed.mjs`; renders nothing.
- `export:src/ed-off.mjs#docsView`: public bundle stand-in for `ed.mjs`; no reader, so Plans and Handoffs keep their one line.
- `export:src/ed-off.mjs#docsSnapshot`: public bundle stand-in for `ed.mjs`; returns an empty snapshot.
- `export:src/ed-off.mjs#docsSelections`: public bundle stand-in for `ed.mjs`; keeps nothing.
