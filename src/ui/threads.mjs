export function threadsImpl(ctx) {
  const {
    allNeeds,
    archivedList,
    available,
    cell,
    cfg,
    completions,
    folder,
    group,
    grouping,
    h,
    history,
    list,
    normal,
    notices,
    optionsList,
    past,
    pickedCount,
    projects,
    quiet,
    scope,
    sending,
    settings,
    stateFor,
    summary,
    threadList,
    title,
    tools,
    types,
    unseen,
  } = ctx();
  return h(
    "div",
    {
      className: "threads" + (pickedCount ? " picking" : ""),
      role: "region",
      "aria-label": title,
    },
    folder === 0 && tools,
    scope,
    folder === 2
      ? settings
      : folder === 3
        ? archivedList()
        : folder === 0 && grouping !== "messages"
          ? threadList()
          : list
            ? list.length
              ? optionsList(title, list)
              : h(
                  "p",
                  null,
                  folder === 1
                    ? "No saved rules yet. Choose Remember as a rule when replying."
                    : types.length === 1
                      ? "No " +
                        (types[0] === "FYI" ? "FYIs" : types[0].toLowerCase() + "s")
                      : "No matching messages.",
                )
            : [
                group("needs", "Stopped on you", normal(summary[0].rows)),
                group(
                  "holding",
                  "Holding up work",
                  normal(summary[1].rows).filter((r) => r.held),
                ),
                group(
                  "waiting",
                  "Waiting on you",
                  normal(summary[1].rows).filter((r) => !r.held),
                ),
                !allNeeds.length &&
                  h(
                    "p",
                    { key: "empty" },
                    projects.length
                      ? "Nothing needs you"
                      : "No projects connected. Add a project in Empryo.",
                  ),
                group(
                  "notices",
                  "Updates from " + cfg.agent,
                  normal(notices).filter(unseen),
                ),
                group("outbox", "Outbox", sending),
                group("sent", "Sent", history, false),
                group(
                  "new_runs",
                  "New since you looked",
                  normal(summary[3].rows).filter(unseen),
                  false,
                ),
                ...["Snoozed", "Muted", "Done"].map((action) =>
                  group(
                    action.toLowerCase(),
                    action,
                    available.filter((r) => stateFor(r) === action),
                    false,
                  ),
                ),
                !cell.state.hide_quiet &&
                  group(
                    "quiet",
                    "Quiet",
                    normal([...quiet, ...completions.filter((r) => !unseen(r))]),
                    false,
                  ),
              ],
    past,
  );
}

export function scopeImpl(ctx) {
  const {
    folder,
    grouping,
    h,
    iconButton,
    labelOf,
    matchingThreads,
    onlyPlace,
    results,
    scopeInfo,
    setOptions,
    text,
  } = ctx();
  return (
    folder === 0 &&
    (scopeInfo || onlyPlace) &&
    h(
      "div",
      { className: "scope", role: "status" },
      h("b", null, scopeInfo ? scopeInfo[0] : labelOf(onlyPlace)),
      text(
        " · " +
          (scopeInfo ? scopeInfo[1] : "threads in this project") +
          (scopeInfo && onlyPlace ? " in " + labelOf(onlyPlace) : "") +
          " · " +
          (grouping === "messages" ? results.length : matchingThreads().length),
      ),
      iconButton("Clear " + (scopeInfo ? scopeInfo[0] : labelOf(onlyPlace)), "x", () =>
        setOptions(scopeInfo ? { quick: "all" } : { places: [] }),
      ),
    )
  );
}
