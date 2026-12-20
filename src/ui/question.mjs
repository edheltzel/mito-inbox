export function questionImpl(ctx, q, i) {
  const {
    button,
    cfg,
    change,
    clock,
    draft,
    focus,
    h,
    questions,
    r,
    skip,
    text,
    update,
  } = ctx();
  const choice = draft.picks[i],
    note = draft.notes[i];
  function option(label, value, why) {
    return h(
      "label",
      { key: label, title: why },
      h("input", {
        type: "radio",
        name: "answer-" + i,
        checked: choice === value,
        onChange: () => {
          change(i, value, note);
          if (!value) focus();
        },
      }),
      label,
      label === q.recommend && text("Recommended", "recommend"),
    );
  }
  return h(
    "section",
    { className: "question", key: i },
    h(
      "header",
      null,
      "Question " + (i + 1) + " of " + questions.length,
      cfg.rules && draft.remember && text("Records a decision", "chip"),
      choice && text("✓ Picked", "answered"),
    ),
    h("h3", null, q.question),
    r.holding && h("p", null, "Holds up: " + r.holding),
    h(
      "div",
      { role: "radiogroup", "aria-label": q.question },
      q.choices.map((c) => option(c.label, c.label, c.consequence)),
      option("Other…", ""),
    ),
    q.why && h("p", null, q.why),
    draft.noteOpen === i &&
      h("textarea", {
        "aria-label": "Note " + (i + 1),
        placeholder: "Add a note",
        rows: 2,
        value: note || "",
        maxLength: 500,
        onInput: (e) => change(i, choice, e.target.value),
      }),
    h(
      "footer",
      null,
      button(
        {
          onClick: () => update({ noteOpen: draft.noteOpen === i ? null : i }),
        },
        draft.noteOpen === i ? "Hide note" : "Add note",
      ),
      button(
        {
          title:
            "Skip for now: hides this from Needs you until it changes. You can undo it.",
          onClick: skip,
        },
        "Skip",
      ),
      h(
        "small",
        null,
        choice
          ? "Picked " + clock(draft.times[i]) + ", not sent"
          : choice === ""
            ? "Write below"
            : "",
      ),
    ),
  );
}
