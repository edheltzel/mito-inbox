import { displayTitle, name } from "../util.mjs";

export function pastImpl(ctx) {
  const {
    button,
    cfg,
    clock,
    context,
    expand,
    expanded,
    h,
    item,
    labelOf,
    past,
    setOptions,
    threadItem,
  } = ctx();
  if (!past) return null;
  const total =
    past.archived.length +
    past.sent.length +
    past.closed.length +
    past.sessions.length +
    past.projects.length;
  const workspace = name(context?.workspace);
  const LIMIT = 20;
  const part = (key, label, all, draw, list = false) => {
    if (!all.length) return false;
    const shown = expanded[key] ? all : all.slice(0, LIMIT);
    const rows = shown.map(draw);
    return h(
      "section",
      { key, className: "pastGroup", "aria-label": label },
      h("h4", null, label, h("span", { className: "count" }, all.length)),
      list
        ? h("div", { role: "listbox", "aria-label": "Past " + label.toLowerCase() }, rows)
        : rows,
      all.length > shown.length &&
        button(
          {
            className: "pastMore",
            "data-control": "Show all",
            onClick: () => expand(key),
          },
          "Show all " + all.length,
        ),
    );
  };
  return h(
    "section",
    { className: "past", "aria-label": "Past" },
    h("h3", null, "Past"),
    h(
      "small",
      null,
      "Searches archived threads, up to 200 saved replies, closed lanes Empryo still lists, recent sessions in " +
        workspace +
        " and project names.",
    ),
    total === 0 && h("p", null, "Nothing in the past matches."),
    part("archived", "Archived", past.archived, threadItem, true),
    part(
      "sent",
      "Sent",
      past.sent,
      (a) =>
        h(
          "div",
          { key: a.receipt },
          item(a),
          h(
            "small",
            { className: "pastAnswer" },
            (a.delivered
              ? cfg.receipts
                ? "Delivered"
                : "Sent"
              : a.reason != null
                ? "Failed"
                : "Sending") +
              " · " +
              a.answer,
          ),
        ),
      true,
    ),
    part("closed", "Closed lanes", past.closed, (l) =>
      h(
        "div",
        { key: l.tabId, className: "pastRow" },
        h("b", null, displayTitle(l.label) || l.tabId),
        h(
          "small",
          null,
          name(l.checkout) + " · " + clock(l.outcome?.at || l.lastActivityAt),
        ),
      ),
    ),
    part("sessions", "Recent sessions in " + workspace, past.sessions, (s, i) =>
      h(
        "div",
        { key: s.fields?.id || i, className: "pastRow" },
        h("b", null, s.text || "Session"),
        h(
          "small",
          null,
          clock(Number(s.fields?.updatedAt) || Date.parse(s.fields?.updatedAt)),
        ),
      ),
    ),
    part("projects", "Projects", past.projects, (p) =>
      button(
        {
          key: p,
          className: "pastRow",
          "data-control": "Show project",
          onClick: () => setOptions({ places: [p], query: "" }),
        },
        "Show project " + labelOf(p),
      ),
    ),
  );
}
