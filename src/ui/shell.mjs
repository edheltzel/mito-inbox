const VIEWS = [
  ["inbox", "Inbox", "inbox"],
  ["todos", "To-dos", "list-checks"],
  ["plans", "Plans", "map"],
  ["handoffs", "Handoffs", "arrow-right-left"],
];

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
