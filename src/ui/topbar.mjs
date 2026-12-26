import { CAP } from "../storage.mjs";

export function chipsImpl(ctx) {
  const {
    available,
    button,
    countFor,
    h,
    icon,
    labelOf,
    onlyPlace,
    pill,
    pins,
    placeOf,
    placeOnly,
    placePill,
    projectNames,
    quickRef,
    setState,
    stats,
  } = ctx();
  return h(
    "div",
    {
      key: "quick",
      className: "quick",
      ref: quickRef,
      role: "toolbar",
      "aria-label": "Quick filters",
    },
    pill("all", "All"),
    pill("needs", "Needs you"),
    pill("review", "Files & PRs"),
    pill("tasks", "Tasks"),
    pill("running", "Running"),
    h("span", { className: "sep" }),
    pins.filter((k) => projectNames.includes(k)).map((k) => placePill(k, true)),
    stats
      .filter(
        (p) =>
          !pins.includes(p.name) &&
          (countFor({ ...placeOnly, places: [p.name] }) > 0 ||
            available.some((r) => placeOf(r) === p.name && r.kind === 2)),
      )
      .map((p) => placePill(p.name, false)),
    button(
      {
        className: "pill",
        disabled: !onlyPlace,
        title: onlyPlace
          ? (pins.includes(onlyPlace) ? "Unpin " : "Pin ") + labelOf(onlyPlace)
          : "Pick a project to pin it here",
        onClick: () =>
          setState({
            set: {
              pins: pins.includes(onlyPlace)
                ? pins.filter((k) => k !== onlyPlace)
                : [...pins, onlyPlace].slice(-CAP),
            },
          }),
      },
      icon(onlyPlace && pins.includes(onlyPlace) ? "pin-off" : "pin"),
      onlyPlace && pins.includes(onlyPlace) ? "Unpin" : "Pin",
    ),
  );
}

export function stripImpl(ctx) {
  const {
    button,
    h,
    needList,
    onlyPlace,
    openOldest,
    quick,
    quickCount,
    setOptions,
    stats,
    text,
  } = ctx();
  return h(
    "div",
    { className: "strip" },
    h(
      "div",
      { className: "alert" + (needList.length ? " on" : "") },
      h("b", null, needList.length ? needList.length + " need you" : "Nothing needs you"),
      h(
        "span",
        { className: "peek" },
        needList
          .slice(0, 3)
          .map((t) =>
            button(
              { key: t.key, title: t.subject, onClick: () => openOldest(t) },
              text(t.title),
            ),
          ),
      ),
      needList.length > 0 &&
        button(
          { className: "go", onClick: () => openOldest(needList[0]) },
          "Start with oldest",
        ),
    ),
    h(
      "div",
      { className: "tabs", role: "tablist", "aria-label": "Views" },
      [
        ["all", "Inbox"],
        ["review", "Files & PRs"],
        ["tasks", "Tasks"],
        ["running", "Running"],
      ].map(([id, label]) =>
        button(
          {
            key: id,
            role: "tab",
            "aria-selected": quick === id,
            onClick: () => setOptions({ quick: id }),
          },
          label,
          h("span", { className: "n" }, quickCount[id]),
        ),
      ),
      h(
        "select",
        {
          "aria-label": "Project",
          value: onlyPlace || "",
          onChange: (e) => setOptions({ places: e.target.value ? [e.target.value] : [] }),
        },
        h("option", { value: "" }, "All projects"),
        stats.map((p) => h("option", { key: p.name, value: p.name }, p.label)),
      ),
    ),
  );
}
