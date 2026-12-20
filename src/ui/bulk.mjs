export function selectAllBarImpl(ctx) {
  const { button, h, pickedCount, selectAll, viewThreads } = ctx();
  return (
    viewThreads.length > 0 &&
    h(
      "div",
      { className: "selectAll", key: "selectAll" },
      button(
        {
          className: "pick",
          role: "checkbox",
          "aria-checked":
            pickedCount === 0
              ? false
              : pickedCount === viewThreads.length
                ? true
                : "mixed",
          "aria-label": "Select all in this view",
          title: "Select all in this view",
          onClick: selectAll,
        },
        h(
          "span",
          { className: "box" },
          pickedCount === 0 ? "" : pickedCount === viewThreads.length ? "✓" : "–",
        ),
      ),
      h(
        "small",
        null,
        pickedCount
          ? pickedCount + " of " + viewThreads.length + " in this view"
          : "Select all · " + viewThreads.length + " in this view",
      ),
    )
  );
}

export function bulkBarImpl(ctx) {
  const {
    act,
    bulkArchive,
    bulkRead,
    bulkSkip,
    bulkUnarchive,
    bulkUnread,
    clearPicks,
    folder,
    h,
    pickedCount,
    pickedThreads,
  } = ctx();
  return (
    pickedCount > 0 &&
    h(
      "div",
      { className: "bulk", role: "toolbar", "aria-label": "Bulk actions" },
      h("span", { className: "cnt" }, pickedCount + " selected"),
      folder !== 3 &&
        pickedThreads.some((t) => !t.archived) &&
        act("Archive", "archive", bulkArchive, {
          aria: "Archive selected",
          title: "Archive selected threads",
        }),
      (folder === 3 || pickedThreads.some((t) => t.archived)) &&
        act("Move to Inbox", "inbox", bulkUnarchive, {
          title: "Move selected threads to Inbox",
        }),
      act("Mark read", "mail-open", bulkRead),
      act("Mark unread", "mail", bulkUnread),
      folder === 0 &&
        act("Skip", "skip-forward", bulkSkip, {
          disabled: !pickedThreads.some((t) => t.needs),
          title: pickedThreads.some((t) => t.needs)
            ? "Skip selected threads"
            : "Skip applies to threads waiting on you",
        }),
      h("span", { className: "sp" }),
      act("Clear", "x", clearPicks, {
        aria: "Clear selection",
        title: "Clear selection (Esc)",
        kbd: "Esc",
      }),
    )
  );
}
