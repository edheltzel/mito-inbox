import { groupView, migrateFold, stateCounts } from "../grouping.mjs";
import { todoGroups, todoLabel } from "../todos.mjs";
import { groupFilterImpl, groupTreeImpl } from "./grouping.mjs";

export function todosImpl(ctx) {
  const {
    button,
    checkSet,
    closePopover,
    count,
    error,
    filterMenu,
    folded,
    h,
    icon,
    lanes,
    note,
    open,
    picked,
    popup,
    retry,
    setPicked,
    toggleFold,
  } = ctx();
  const groups = todoGroups(lanes);
  const view = groupView(groups, picked);
  const complete = Array.isArray(lanes) && !error;
  const everyGroup = complete ? todoGroups(lanes, { empty: true }) : null;
  const fold = migrateFold(folded, "todos", everyGroup);
  const row = (t, l) =>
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
    );
  return h(
    "div",
    { className: "todosView threads", "aria-label": "To-dos" },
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
    !!groups.length &&
      groupFilterImpl(() => ({
        button,
        checkSet,
        closePopover,
        counts: stateCounts(groups),
        filterMenu,
        h,
        icon,
        id: "todoFilter",
        label: "Filter to-dos",
        picked,
        popup,
        setPicked,
        total: view.total,
      })),
    !!groups.length &&
      !view.projects.length &&
      h("p", { className: "later", role: "status" }, "No tasks match this filter."),
    groupTreeImpl(() => ({
      button,
      count,
      folded: fold,
      h,
      icon,
      renderRow: row,
      scope: "todos",
      toggleFold: (key) => toggleFold(key, everyGroup),
      view,
    })),
  );
}
