import { todoGroups, todoLabel } from "../todos.mjs";

export function todosImpl(ctx) {
  const { button, h, icon, lanes, open } = ctx();
  const groups = todoGroups(lanes);
  if (!groups.length)
    return h("p", { className: "later", role: "status" }, "No lane has tasks right now.");
  return h(
    "div",
    { className: "todosView", "aria-label": "To-dos" },
    groups.map((p) =>
      h(
        "section",
        { key: p.key, className: "todoProject", "aria-label": p.title },
        h("h3", null, p.title),
        p.lanes.map((l) =>
          h(
            "div",
            { key: l.id, className: "todoLane" },
            button(
              {
                className: "todoOpen",
                "data-control": "Open lane",
                title: "Open this lane's thread in the Inbox",
                onClick: () => open(l.id),
              },
              icon("list-checks"),
              h("b", null, l.title),
            ),
            h(
              "ul",
              null,
              l.todos.map((t) =>
                h(
                  "li",
                  { key: t.i, className: "todoRow s-" + t.state },
                  h("span", { className: "todoState" }, todoLabel(t.state)),
                  h("span", { className: "todoText" }, t.text),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
