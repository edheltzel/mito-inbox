export function settingsImpl(ctx) {
  const { actionMode, button, cell, cfg, h, icon, refresh, setState } = ctx();
  return h(
    "div",
    { className: "prefs" },
    h(
      "fieldset",
      null,
      h("legend", null, "Layout"),
      ["Focus", "Split"].map((mode) =>
        h(
          "label",
          { key: mode },
          h("input", {
            type: "radio",
            name: "inbox-layout",
            checked: (cell.state.layout || "Focus") === mode,
            onChange: () => setState({ set: { layout: mode } }),
          }),
          h(
            "span",
            null,
            h("b", null, mode),
            h(
              "small",
              null,
              mode === "Focus"
                ? "Open messages in place of the list."
                : "Keep the list beside the message when there’s room.",
            ),
          ),
        ),
      ),
    ),
    h(
      "fieldset",
      null,
      h("legend", null, "Top bar"),
      [
        [
          "chips",
          "Quick filters",
          "Needs you, Files & PRs, Tasks, Running and pinned projects as chips.",
        ],
        [
          "strip",
          "Needs-you strip",
          "A strip naming what waits on you, with view tabs and a project picker.",
        ],
      ].map(([value, label, hint]) =>
        h(
          "label",
          { key: value },
          h("input", {
            type: "radio",
            name: "inbox-topbar",
            checked: (cell.state.topbar || "chips") === value,
            onChange: () => setState({ set: { topbar: value } }),
          }),
          h("span", null, h("b", null, label), h("small", null, hint)),
        ),
      ),
    ),
    h(
      "fieldset",
      null,
      h("legend", null, "Action buttons"),
      [
        ["text", "Text only", "Words on every button. Narrow panels still use icons."],
        ["both", "Icons and text", "An icon and a word on each button."],
        ["icons", "Icons only", "Icons with tooltips and screen-reader names."],
      ].map(([value, label, hint]) =>
        h(
          "label",
          { key: value },
          h("input", {
            type: "radio",
            name: "inbox-actions",
            checked: actionMode === value,
            onChange: () => setState({ set: { actions: value } }),
          }),
          h("span", null, h("b", null, label), h("small", null, hint)),
        ),
      ),
    ),
    h(
      "label",
      null,
      h("input", {
        type: "checkbox",
        checked: !!cell.state.relative,
        onChange: (e) => setState({ set: { relative: e.target.checked } }),
      }),
      "Relative times",
    ),
    h(
      "label",
      null,
      h("input", {
        type: "checkbox",
        checked: !!cell.state.hide_quiet,
        onChange: (e) => setState({ set: { hide_quiet: e.target.checked } }),
      }),
      "Hide quiet lanes",
    ),
    h(
      "label",
      null,
      h("input", {
        type: "checkbox",
        checked: !!cell.state.show_failures,
        onChange: (e) => setState({ set: { show_failures: e.target.checked } }),
      }),
      "Show failed and stopped lanes under Updates",
    ),
    cfg.addons &&
      h(
        "fieldset",
        null,
        h("legend", null, "Add-ons"),
        h("p", null, "Add-ons on: " + (cfg.addons.join(", ") || "none")),
        h(
          "p",
          null,
          "Change them by installing again: node scripts/install.mjs --ed --with todo,docs,muse (the names you want).",
        ),
      ),
    h(
      "fieldset",
      null,
      h("legend", null, "What a reply sends"),
      h(
        "p",
        null,
        cfg.provided
          ? "Variables: from Cells & Morphs."
          : "Variables: not provided by this Empryo, so Mito mode is on and the agent name is Mito.",
      ),
      h(
        "p",
        null,
        cfg.agent +
          " gets your answer as a message that starts “Answer <lane> (<id>): <your reply>”. " +
          (cfg.receipts
            ? "A Receipt line is added; " +
              cfg.agent +
              " confirms it with a Delivered: or Failed: note on the board card. "
            : "Delivery is not tracked. ") +
          (cfg.rules
            ? "Remember as a rule adds a line asking " +
              cfg.agent +
              " to keep the decision."
            : ""),
      ),
      h("p", null, "Never put passwords or keys in a reply."),
    ),
    h("p", null, "Reply history and saved decisions belong to this workspace."),
    h(
      "p",
      null,
      (cell.rows?.git?.length ?? 0) +
        " changes · " +
        (cell.rows?.sessions?.length ?? 0) +
        " recent sessions",
    ),
    button({ onClick: () => refresh.current() }, icon("refresh-cw"), "Refresh now"),
  );
}
