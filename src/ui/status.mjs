const LIMIT = 8;

export function statusRowImpl(ctx) {
  const { agent, button, expanded, h, icon, send, toggle } = ctx();
  return h(
    "div",
    { className: "navItemRow" },
    button(
      {
        className: "nav",
        title: "Ask " + agent + " for a status check",
        "data-tip": "Ask " + agent + " for a status check",
        onClick: (e) => send("Status check", e.currentTarget),
      },
      icon("clipboard-check"),
      "Status check",
    ),
    button(
      {
        className: "more",
        "aria-haspopup": "menu",
        "aria-expanded": expanded,
        "aria-label": "Regroup a project",
        title: "Regroup a project",
        "data-tip": "Regroup a project",
        onClick: toggle,
      },
      icon("chevron-up"),
    ),
  );
}

export function statusMenuImpl(ctx) {
  const { button, h, icon, place, projects, send } = ctx();
  const item = (label, text, current) =>
    button(
      { key: text, role: "menuitem", onClick: () => send(text) },
      current ? icon("clipboard-check") : h("span", { className: "gap" }),
      h("span", { className: "cut" }, label),
    );
  const others = projects
    .filter((p) => p.name !== place?.name)
    .slice(0, LIMIT - (place ? 1 : 0));
  const label = (value) => h("div", { className: "menuLabel", key: value }, value);
  return h(
    "div",
    {
      className: "sheet statusMenu",
      role: "menu",
      "aria-label": "Status check options",
    },
    item("Status check · all projects", "Status check", true),
    h("hr", { key: "rule" }),
    place && [
      label("This project"),
      item("Regroup " + place.label, "Regroup " + place.label, true),
    ],
    place && others.length > 0 && h("hr", { key: "rule2" }),
    others.length > 0 && label(place ? "Other projects" : "Regroup a project"),
    others.map((p) => item("Regroup " + p.label, "Regroup " + p.label)),
  );
}
