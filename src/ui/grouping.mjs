import {
  STATES,
  STATE_LABEL,
  DEFAULT_STATES,
  foldKey,
  isOpen,
  toggleState,
} from "../grouping.mjs";

export function groupFilterImpl(ctx) {
  const {
    button,
    checkSet,
    closePopover,
    counts,
    filterMenu,
    h,
    icon,
    id,
    label,
    picked,
    popup,
    setPicked,
    total,
  } = ctx();
  const chosen = picked || DEFAULT_STATES;
  const flip = (state) => setPicked(toggleState(picked, state));
  return h(
    "div",
    { className: "bar" },
    h(
      "div",
      { className: "toolLine" },
      filterMenu(id, "Filter", "list-filter", picked ? picked.length : 0),
    ),
    popup === id &&
      h(
        "div",
        { className: "sheet checks", role: "dialog", "aria-label": label },
        checkSet("State", STATES, chosen, flip, (state) => [
          STATE_LABEL[state],
          h("span", { className: "count", key: "n" }, counts[state]),
        ]),
        button({ onClick: closePopover }, "Done"),
      ),
    picked &&
      h(
        "div",
        { className: "applied" },
        h("small", { role: "status" }, total + (total === 1 ? " task" : " tasks")),
        picked.map((state) =>
          button(
            {
              key: state,
              "aria-label": "Remove " + STATE_LABEL[state],
              onClick: (e) => {
                e.currentTarget
                  .closest(".bar")
                  ?.querySelector(".toolLine button")
                  ?.focus();
                flip(state);
              },
            },
            "State: " + STATE_LABEL[state],
            icon("x"),
          ),
        ),
      ),
  );
}

export function groupTreeImpl(ctx) {
  const { button, count, folded, h, icon, lead, renderRow, scope, toggleFold, view } =
    ctx();
  const head = (level, key, label, n, open) =>
    h(
      level === "project" ? "h3" : "div",
      { className: "groupHead" },
      lead?.(level, key),
      button(
        {
          className: "heading",
          "data-level": level,
          "aria-expanded": open,
          onClick: () => toggleFold(key),
        },
        h("span", { className: "groupTitle" }, label),
        count(n, label + " · tasks"),
        icon(open ? "chevron-down" : "chevron-right"),
      ),
    );
  return view.projects.map((p) => {
    const pk = foldKey(scope, "project", p.key);
    const pOpen = isOpen(folded, pk, true);
    return h(
      "section",
      { key: p.key, className: "todoProject", "aria-label": p.title },
      head("project", pk, p.title, p.count, pOpen),
      pOpen &&
        p.lanes.map((l) => {
          const lk = foldKey(scope, "lane", p.key, l.id);
          const lOpen = isOpen(folded, lk, true);
          const dk = foldKey(scope, view.picked ? "shown" : "done", p.key, l.id);
          const dOpen = isOpen(folded, dk, !!view.picked);
          return h(
            "div",
            { key: l.id, className: "todoLane" },
            head("lane", lk, l.title, l.count, lOpen),
            lOpen &&
              h(
                "div",
                null,
                !!l.open.length &&
                  h(
                    "ul",
                    { "aria-label": l.title },
                    l.open.map((item) => renderRow(item, l)),
                  ),
                !!l.done.length &&
                  h(
                    "div",
                    null,
                    head("done", dk, "Done", l.done.length, dOpen),
                    dOpen &&
                      h(
                        "ul",
                        { "aria-label": l.title + " · Done" },
                        l.done.map((item) => renderRow(item, l)),
                      ),
                  ),
              ),
          );
        }),
    );
  });
}

export function groupKeysImpl(ctx, e) {
  const { closePopover, id, panel, popup } = ctx();
  const key = e.key.toLowerCase();
  if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
  if (key === "escape" && popup === id) {
    closePopover();
  } else if (
    ["j", "k", "arrowdown", "arrowup"].includes(key) &&
    !e.target.matches("input,textarea,select")
  ) {
    const stops = [
      ...panel.current.querySelectorAll(
        ".todosView .toolLine button, .todosView .heading, .todosView .todoOpen",
      ),
    ].filter((n) => n.getClientRects().length);
    if (!stops.length) return;
    const step = ["j", "arrowdown"].includes(key) ? 1 : -1;
    const at = stops.indexOf(e.target);
    stops[Math.max(0, Math.min(stops.length - 1, at < 0 ? 0 : at + step))].focus();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}
