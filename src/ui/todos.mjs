import { todoGroups, todoLabel } from "../todos.mjs";

export function todosImpl(ctx) {
  const { button, error, h, icon, lanes, note, open, retry } = ctx();
  const groups = todoGroups(lanes);
  return h(
    "div",
    { className: "todosView", "aria-label": "To-dos" },
    error &&
      h(
        "p",
        { role: "status" },
        h(
          "span",
          null,
          groups.length
            ? "Showing last known tasks · lanes unavailable"
            : "Lanes unavailable",
          button({ onClick: retry }, "Retry"),
        ),
      ),
    note && h("p", { role: "status", className: "todoNote" }, note),
    !groups.length &&
      !error &&
      h("p", { className: "later", role: "status" }, "No lane has tasks right now."),
    groups.map((p) =>
      h(
        "section",
        { key: p.key, className: "todoProject", "aria-label": p.title },
        h("h3", null, p.title),
        p.lanes.map((l) =>
          h(
            "div",
            { key: l.id, className: "todoLane" },
            h("h4", null, l.title),
            h(
              "ul",
              null,
              l.todos.map((t) =>
                h(
                  "li",
                  { key: t.i, className: "todoRow s-" + t.state },
                  button(
                    {
                      className: "todoOpen",
                      "data-control": "Open lane",
                      title: "Open this lane's thread in the Inbox",
                      onClick: () => open(l.id),
                    },
                    icon("list-checks"),
                    h("span", { className: "todoState" }, todoLabel(t.state)),
                    h("span", { className: "todoText" }, t.text),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
