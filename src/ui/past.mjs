import { displayTitle, name } from "../util.mjs";

export function pastImpl(ctx) {
  const { button, cfg, clock, context, h, item, labelOf, past, setOptions, threadItem } =
    ctx();
  if (!past) return null;
  const total =
    past.archived.length +
    past.sent.length +
    past.closed.length +
    past.sessions.length +
    past.projects.length;
  const workspace = name(context?.workspace);
  const part = (key, label, rows) =>
    rows.length > 0 &&
    h(
      "section",
      { key, className: "pastGroup", "aria-label": label },
      h("h4", null, label, h("span", { className: "count" }, rows.length)),
      rows,
    );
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
    part("archived", "Archived", past.archived.map(threadItem)),
    part(
      "sent",
      "Sent",
      past.sent.map((a) =>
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
      ),
    ),
    part(
      "closed",
      "Closed lanes",
      past.closed.map((l) =>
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
    ),
    part(
      "sessions",
      "Recent sessions in " + workspace,
      past.sessions.map((s, i) =>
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
    ),
    part(
      "projects",
      "Projects",
      past.projects.map((p) =>
        button(
          {
            key: p,
            className: "pastRow",
            onClick: () => setOptions({ places: [p], query: "" }),
          },
          "Show project " + labelOf(p),
        ),
      ),
    ),
  );
}
