const VIEWS = [
  ["inbox", "Inbox", "inbox"],
  ["todos", "To-dos", "list-checks"],
  ["plans", "Plans", "map"],
  ["handoffs", "Handoffs", "arrow-right-left"],
];
const LATER = {
  todos: "To-dos arrive in a later update of Mito Inbox.",
  plans: "Plans arrive in a later update of Mito Inbox.",
  handoffs: "Handoffs arrive in a later update of Mito Inbox.",
};

export function switcherImpl(ctx) {
  const { h, icon, setState, view } = ctx();
  return h(
    "div",
    { className: "switcher", role: "group", "aria-label": "Views" },
    VIEWS.map(([id, label, symbol]) =>
      h(
        "button",
        {
          key: id,
          type: "button",
          "aria-label": label,
          "aria-pressed": view === id,
          title: label,
          onClick: () => view !== id && setState({ set: { view: id } }),
        },
        icon(symbol),
        h("span", null, label),
      ),
    ),
  );
}

export function laterImpl(ctx) {
  const { h, view } = ctx();
  return LATER[view] ? h("p", { className: "later", role: "status" }, LATER[view]) : null;
}
