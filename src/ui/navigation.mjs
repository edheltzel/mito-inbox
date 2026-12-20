export function narrowTopImpl(ctx) {
  const {
    button,
    count,
    footer,
    h,
    here,
    icon,
    menu,
    navSheet,
    popup,
    trigger,
    unreadCount,
  } = ctx();
  return h(
    "div",
    { className: "narrowTop" },
    button(
      {
        className: "navBtn",
        "aria-haspopup": "dialog",
        "aria-expanded": popup === "nav",
        onClick: (e) => {
          trigger.current = e.currentTarget;
          menu(popup === "nav" ? null : "nav");
        },
      },
      icon("menu"),
      h("span", { className: "cut" }, here),
      unreadCount() > 0 && count(unreadCount(), "Unread threads", true),
      icon("chevron-down"),
    ),
    footer(),
    popup === "nav" && navSheet,
  );
}

export function projectButtonsImpl(ctx) {
  const { activeProjects, button, cell, count, places, stats, text, toggle } = ctx();
  return (cell.state.all_projects ? stats : activeProjects).map((p) =>
    button(
      {
        key: p.name,
        "aria-pressed": places.includes(p.name),
        onClick: () => toggle("places", p.name),
      },
      text(p.label),
      count(
        p.unread || p.total,
        p.unread ? "Unseen messages in this project" : "Total project items, none unseen",
        p.unread > 0,
      ),
    ),
  );
}
