import { age, triageKey } from "../util.mjs";

export function threadItemImpl(ctx, t) {
  const {
    anchor,
    archive,
    bodyOf,
    button,
    cell,
    cfg,
    clock,
    h,
    icon,
    openThread,
    picked,
    pickedCount,
    senderOf,
    show,
    text,
    togglePick,
    unarchive,
    viewKeys,
  } = ctx();
  const latest = t.messages[0];
  const current = openThread?.key === t.key;
  const mail = button(
    {
      className: "mail thread" + (t.unread ? " unread" : ""),
      "data-type": t.type,
      "data-key": t.key,
      role: "option",
      "aria-selected": current,
      "aria-current": current ? "true" : undefined,
      title: t.subject,
      onClick: (e) =>
        e.shiftKey && viewKeys.has(t.key) && (anchor.current || pickedCount)
          ? togglePick(t, e)
          : show(t.head),
    },
    h(
      "span",
      { className: "subject" },
      h("i", { "aria-label": t.unread ? "Unread" : "Read" }),
      text(t.type, "type"),
      text(t.subject),
      t.reply &&
        h(
          "span",
          {
            className: "deliv",
            "data-state": t.reply.delivered
              ? "delivered"
              : t.reply.reason != null
                ? "failed"
                : "sending",
            title: "Your latest reply",
          },
          t.reply.delivered
            ? cfg.receipts
              ? "Delivered"
              : "Sent"
            : t.reply.reason != null
              ? "Failed"
              : "Sending…",
        ),
      t.messages.length > 1 &&
        h(
          "span",
          { className: "size", title: "Messages in this thread" },
          t.messages.length,
        ),
      h("time", null, cell.state.relative ? age(t.time) : clock(t.time)),
    ),
    h("span", { className: "meta" }, text(senderOf(latest) + ": " + bodyOf(latest))),
  );
  return h(
    "div",
    {
      className: "threadRow" + (picked.includes(t.key) ? " picked" : ""),
      key: t.key,
      role: "none",
    },
    mail,
    viewKeys.has(t.key) &&
      button(
        {
          className: "pick",
          role: "checkbox",
          "aria-checked": picked.includes(t.key),
          "aria-label": "Select thread",
          title: "Select (X). Shift+click selects a range.",
          onClick: (e) => {
            e.stopPropagation();
            togglePick(t, e);
          },
        },
        h("span", { className: "box" }, picked.includes(t.key) ? "✓" : ""),
      ),
    button(
      {
        className: "rowAct",
        title: t.archived
          ? "Move to Inbox (E)"
          : "Archive thread (E). Nothing is deleted.",
        "aria-label": t.archived ? "Move to Inbox" : "Archive",
        onClick: () => (t.archived ? unarchive(t) : archive(t)),
      },
      icon(t.archived ? "inbox" : "archive"),
      h("span", null, t.archived ? "Move to Inbox" : "Archive"),
      !t.archived && h("kbd", null, "E"),
    ),
  );
}

export function threadSectionImpl(
  ctx,
  key,
  label,
  list,
  defaultOpen = true,
  selectable = true,
) {
  const { button, count, folded, groupPick, h, icon, picked, setState, threadItem } =
    ctx();
  if (!list.length) return null;
  const expanded = folded.includes(key) ? !defaultOpen : defaultOpen;
  const on = list.filter((t) => picked.includes(t.key)).length;
  const name = "Select all " + list.length + " in " + label;
  const heading = button(
    {
      className: "heading",
      "aria-expanded": expanded,
      onClick: () =>
        setState({
          set: {
            fold: folded.includes(key)
              ? folded.filter((k) => k !== key)
              : [...folded, key],
          },
        }),
    },
    label,
    count(list.length, label + " · threads"),
    icon(expanded ? "chevron-down" : "chevron-right"),
  );
  return h(
    "section",
    { key },
    selectable
      ? h(
          "div",
          { className: "groupHead sel" },
          button(
            {
              className: "pick groupPick",
              role: "checkbox",
              "aria-checked": on === 0 ? false : on === list.length ? true : "mixed",
              "aria-label": name,
              "data-control": "Select group",
              title: name,
              onClick: () => groupPick(list),
            },
            h("span", { className: "box" }, on === 0 ? "" : on === list.length ? "✓" : "–"),
          ),
          heading,
        )
      : heading,
    expanded && h("div", { role: "listbox", "aria-label": label }, list.map(threadItem)),
  );
}

export function threadLayoutImpl(ctx) {
  const { grouping, labelOf, matchingThreads, sort } = ctx();
  const shown = matchingThreads().sort((a, b) =>
    sort === "project"
      ? (a.project || "").localeCompare(b.project || "") || b.time - a.time
      : b.time - a.time,
  );
  const open = shown.filter((t) => !t.triage);
  const sending = open.filter((t) => !t.needs && t.sending);
  const rest = open.filter((t) => !t.needs && !t.sending);
  const sections =
    grouping === "project"
      ? [...new Set(open.map((t) => t.place))].map((p) => [
          "p:" + p,
          labelOf(p),
          open.filter((t) => t.place === p),
        ])
      : grouping === "type"
        ? ["Blocker", "Question", "Review", "FYI"].map((type) => [
            "y:" + type,
            type,
            open.filter((t) => t.type === type),
          ])
        : grouping === "status"
          ? [
              ["s:needs", "Needs you", open.filter((t) => t.needs)],
              ["s:sending", "Sending", sending],
              ["s:running", "Running", rest.filter((t) => t.running)],
              ["s:done", "Done", rest.filter((t) => !t.running && t.head.kind === 3)],
              ["s:other", "Updates", rest.filter((t) => !t.running && t.head.kind !== 3)],
            ]
          : [
              ["needs", "Needs you", open.filter((t) => t.needs)],
              ["sending", "Sending", sending],
              ["running", "Running", rest.filter((t) => t.running)],
              ["updates", "Updates", rest.filter((t) => !t.running && t.unread)],
              ["earlier", "Earlier", rest.filter((t) => !t.running && !t.unread), false],
            ];
  return { shown, sections };
}

export function threadListImpl(ctx) {
  const { activeFilters, h, projects, selectAllBar, threadLayout, threadSection } = ctx();
  const { shown, sections } = threadLayout();
  if (!shown.length)
    return h(
      "p",
      null,
      activeFilters
        ? "No matching threads."
        : projects.length
          ? "Nothing needs you"
          : "No projects connected. Add a project in Empryo.",
    );
  return [
    selectAllBar,
    ...sections.map(([key, label, rows, open]) =>
      threadSection(key, label, rows, open !== false),
    ),
    ...["Snoozed", "Muted", "Done"].map((action) =>
      threadSection(
        "t:" + action,
        action,
        shown.filter((t) => t.triage === action),
        false,
        false,
      ),
    ),
  ];
}

export function archivedListImpl(ctx) {
  const { archivedConvos, bulkBar, h, selectAllBar, threadItem } = ctx();
  if (!archivedConvos.length)
    return h("p", null, "Nothing archived. Archived threads wait here.");
  return [
    bulkBar,
    selectAllBar,
    h(
      "h3",
      { className: "sectionTitle", key: "title" },
      "Archived · " + archivedConvos.length,
    ),
    h(
      "div",
      { role: "listbox", "aria-label": "Archived", key: "list" },
      archivedConvos.map(threadItem),
    ),
  ];
}

export function groupImpl(ctx, key, label, rows, defaultOpen = true) {
  const { button, cell, count, h, icon, optionsList, setState } = ctx();
  if (!rows.length) return null;
  if (key !== "quiet")
    return h(
      "section",
      { key },
      h("h3", { className: "sectionTitle" }, label + " · " + rows.length),
      optionsList(label, rows),
    );
  const expanded = cell.state[key] ?? defaultOpen;
  return h(
    "section",
    { key },
    button(
      {
        className: "heading",
        "aria-expanded": expanded,
        onClick: () => setState({ set: { [key]: !expanded } }),
      },
      label,
      count(rows.length, label + " · matching items"),
      icon(expanded ? "chevron-down" : "chevron-right"),
    ),
    expanded && optionsList(label, rows),
  );
}

export function itemImpl(ctx, r) {
  const {
    active,
    button,
    cell,
    cfg,
    clock,
    folder,
    h,
    records,
    ruleUnread,
    selected,
    show,
    text,
    typeOf,
    unseen,
  } = ctx();
  const sent = r.receipt,
    done = r.kind === 3;
  const subject =
    folder === 1
      ? r.question
      : sent
        ? r.delivered
          ? (cfg.receipts ? "Delivered to " : "Sent to ") + r.label + ", " + clock(r.sent)
          : r.reason
            ? "Delivery failed"
            : "Awaiting confirmation"
        : done
          ? r.title
          : r.kind === 2 || r.kind < 0
            ? r.label || r.title
            : r.question || r.title;
  const feature = r.breadcrumb?.split(" › ")[1];
  const type = typeOf(r);
  const unread = folder === 1 ? ruleUnread(r) : unseen(r);
  const record = records.get(triageKey(r));
  const meta = [
    r.project,
    r.step ? r.step.text : feature,
    !sent && r.kind === 0 && "Stopped",
    !!r.held && "holds up " + r.held,
    record?.until
      ? new Date(record.until).toLocaleString([], {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        })
      : record?.action,
  ]
    .filter(Boolean)
    .join(" · ");
  return button(
    {
      className: "mail" + (unread ? " unread" : ""),
      key: r.receipt || r.key,
      "data-type": type,
      "data-key": r.receipt || r.key,
      role: "option",
      "aria-selected": !!(active && selected.key === r.key),
      title: subject,
      "aria-current": active && selected.key === r.key ? "true" : undefined,
      onClick: () => show(r),
    },
    h(
      "span",
      { className: "subject" },
      h("i", { "aria-label": unread ? "Unread" : "Read" }),
      text(subject),
      h(
        "time",
        null,
        r.step?.at
          ? age(r.step.at) === "Now"
            ? "just now"
            : age(r.step.at) + " ago"
          : cell.state.relative
            ? age(r.sent || r.time)
            : clock(r.sent || r.time),
      ),
    ),
    h("span", { className: "meta" }, text(type, "type"), text(meta)),
  );
}
