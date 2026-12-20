import { labels } from "../util.mjs";

export function toolsImpl(ctx) {
  const {
    activeFilters,
    archKey,
    archList,
    available,
    bulkBar,
    button,
    checkSet,
    chip,
    closePopover,
    convos,
    defaults,
    filterMenu,
    fitSeen,
    forced,
    grouping,
    h,
    icon,
    iconButton,
    labelOf,
    lastOpened,
    markUnread,
    matchingThreads,
    menu,
    onlyUnread,
    openedList,
    pickedCount,
    places,
    popup,
    projectNames,
    query,
    read,
    results,
    saved,
    search,
    selected,
    setOptions,
    setState,
    sort,
    stamp,
    states,
    toggle,
    togglePopover,
    types,
    typesList,
    unseen,
    visible,
  } = ctx();
  return h(
    "div",
    { className: "bar" },
    bulkBar,
    h(
      "div",
      { className: "toolLine" + (pickedCount ? " gone" : "") },
      h(
        "div",
        { className: "searchBox" },
        icon("search"),
        h("input", {
          type: "search",
          ref: search,
          placeholder: "Search messages",
          "aria-label": "Search messages",
          value: query,
          onInput: (e) => setOptions({ query: e.target.value }),
        }),
        query
          ? iconButton("Clear search", "x", () => {
              setOptions({ query: "" });
              search.current?.focus();
            })
          : h("kbd", null, "/"),
      ),
      filterMenu(
        "filters",
        "Filter",
        "list-filter",
        types.length + places.length + states.length,
      ),
      filterMenu("sort", "Sort", "arrow-down-wide-narrow"),
      filterMenu("group", "Group", "layers"),
      iconButton("Keyboard shortcuts", "keyboard", (e) => togglePopover("help", e)),
      (grouping === "messages"
        ? available.filter(visible).some(unseen)
        : matchingThreads().some((t) => t.unread)) || lastOpened
        ? iconButton("Message actions", "ellipsis", (e) => togglePopover("actions", e))
        : null,
    ),
    popup === "actions" &&
      h(
        "div",
        {
          className: "sheet actions",
          role: "dialog",
          "aria-label": "Message actions",
        },
        button(
          {
            onClick: () => {
              const targets =
                grouping === "messages"
                  ? available.filter(visible).filter(unseen)
                  : matchingThreads().flatMap((t) => t.messages.filter(unseen));
              const done = grouping === "messages" ? [] : matchingThreads();
              const readNow = new Set(targets.map((r) => r.key));
              const retire = (
                grouping === "messages"
                  ? convos.filter((t) => t.messages.some(visible))
                  : done
              ).filter(
                (t) =>
                  t.revived &&
                  t.messages.every((m) => m.receipt || !unseen(m) || readNow.has(m.key)),
              );
              setState({
                set: {
                  seen: fitSeen([...targets.map(stamp), ...read]),
                  unread: forced.filter((k) => !done.some((t) => t.key === k)),
                  opened: openedList(done),
                  archived: archList.filter(
                    (e) => !retire.some((t) => t.key === archKey(e)),
                  ),
                },
              }).then(saved);
              closePopover();
            },
          },
          activeFilters ? "Mark matching as read" : "Mark all as read",
        ),
        button(
          {
            disabled: !selected && !lastOpened,
            onClick: () => markUnread(selected || lastOpened),
          },
          "Mark unread · U",
        ),
      ),
    popup === "help" &&
      h(
        "div",
        {
          className: "sheet help",
          role: "dialog",
          "aria-label": "Keyboard shortcuts",
        },
        h(
          "header",
          null,
          "Keyboard shortcuts",
          iconButton("Close shortcuts", "x", closePopover),
        ),
        [
          ["/", "Search"],
          ["J / K", "Next / previous"],
          ["Enter", "Open message"],
          ["Esc", "Back"],
          ["U", "Mark unread"],
          ["R", "Reply"],
          ["E", "Archive thread"],
          ["1–9", "Pick option"],
          ["⌘ Enter", "Send reply"],
        ].map(([key, label]) => h("div", { key }, label, h("kbd", null, key))),
      ),
    popup === "filters" &&
      h(
        "div",
        {
          className: "sheet checks",
          role: "dialog",
          "aria-label": "Filter messages",
        },
        checkSet("Type", typesList, types, (t) => toggle("types", t)),
        h(
          "label",
          null,
          h("input", {
            type: "checkbox",
            checked: onlyUnread,
            onChange: () => setOptions({ unread: !onlyUnread }),
          }),
          "Unread only",
        ),
        checkSet("Projects", projectNames, places, (p) => toggle("places", p), labelOf),
        checkSet(
          "State",
          labels,
          states.map((i) => labels[i]),
          (_, i) => toggle("states", i),
        ),
        button({ onClick: closePopover }, "Done"),
      ),
    popup === "group" &&
      h(
        "div",
        {
          className: "sheet sort",
          role: "dialog",
          "aria-label": "Group messages",
        },
        [
          ["threads", "Task (threads)"],
          ["messages", "Single messages"],
          ["project", "Project"],
          ["type", "Type"],
          ["status", "Status"],
        ].map(([v, label]) =>
          button(
            {
              key: v,
              "aria-pressed": grouping === v,
              onClick: () => {
                setState({ set: { grouping: v } });
                closePopover();
              },
            },
            grouping === v && icon("check"),
            label,
          ),
        ),
      ),
    popup === "sort" &&
      h(
        "div",
        {
          className: "sheet sort",
          role: "dialog",
          "aria-label": "Sort messages",
        },
        ["urgency", "newest", "project"].map((v) =>
          button(
            {
              key: v,
              "aria-pressed": sort === v,
              onClick: () => {
                setOptions({ sort: v });
                closePopover();
              },
            },
            sort === v && icon("check"),
            v[0].toUpperCase() + v.slice(1),
          ),
        ),
      ),
    activeFilters &&
      h(
        "div",
        { className: "applied" },
        h(
          "small",
          { role: "status" },
          grouping === "messages"
            ? results.length + (results.length === 1 ? " match" : " matches")
            : matchingThreads().length +
                (matchingThreads().length === 1 ? " thread" : " threads"),
        ),
        types.map((t) => chip("types", t)),
        onlyUnread &&
          button(
            { key: "unread", onClick: () => setOptions({ unread: false }) },
            "Unread",
            icon("x"),
          ),
        places.map((t) => chip("places", t)),
        states.map((i) =>
          button({ key: i, onClick: () => toggle("states", i) }, labels[i], icon("x")),
        ),
        button(
          {
            onClick: () => {
              menu(null);
              setOptions(defaults);
            },
          },
          "Clear all",
        ),
      ),
  );
}
