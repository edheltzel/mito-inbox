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
