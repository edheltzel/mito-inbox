import { CAP } from "./storage.mjs";

export function addEntryImpl(ctx, list, entry, key, active, strict) {
  const { allConvos, archKey } = ctx();
  const kept = [entry, ...list.filter((e) => archKey(e) !== key)];
  const evicted = list.filter((e) => archKey(e) === key);
  const live = new Set(allConvos.map((t) => t.key));
  const guarded = (e) => e.endsWith("@-1#r") && live.has(archKey(e));
  const evictAt = (i) => evicted.push(...kept.splice(i, 1));
  for (let i = kept.length - 1; i > 0 && kept.length > CAP; i--)
    if (!active.has(archKey(kept[i])) && !guarded(kept[i])) evictAt(i);
  if (strict && kept.length > CAP) return { next: list, evicted: [], full: true };
  for (let i = kept.length - 1; i > 0 && kept.length > CAP; i--)
    if (!guarded(kept[i])) evictAt(i);
  if (kept.length > CAP) return { next: list, evicted: [], full: true };
  return { next: kept, evicted };
}

export async function archiveImpl(ctx, t) {
  const {
    addEntry,
    archList,
    archivedKeys,
    back,
    entryFor,
    fail,
    panel,
    selected,
    setState,
    tell,
  } = ctx();
  if (!t || t.archived) return;
  const entry = entryFor(t);
  const { next, evicted, full } = addEntry(archList, entry, t.key, archivedKeys);
  if (full) return fail("The archive is full of unread questions. Open them first.");
  const listed = [...(panel.current?.querySelectorAll(".mail.thread") || [])];
  const at = listed.findIndex((n) => n.dataset.key === t.key);
  const after = (listed[at + 1] || listed[at - 1])?.dataset.key;
  const saved = await setState({ set: { archived: next } });
  if (!saved) return fail("Could not archive. Try again.");
  tell({
    text: "Archived “" + t.title + "”. Nothing is deleted.",
    list: "archived",
    entry,
    evicted,
  });
  if (selected) back(after);
}

export async function unarchiveImpl(ctx, t) {
  const { archKey, archList, fail, setState, tell } = ctx();
  if (!t) return;
  const saved = await setState({
    set: { archived: archList.filter((e) => archKey(e) !== t.key) },
  });
  if (!saved) return fail("Could not move it. Try again.");
  tell({ text: "Moved “" + t.title + "” to Inbox." });
}

export function togglePickImpl(ctx, t, e) {
  const { anchor, panel, setPicked, viewKeys } = ctx();
  if (e?.shiftKey && anchor.current && anchor.current !== t.key) {
    const order = [...(panel.current?.querySelectorAll(".threadRow .mail") || [])].map(
      (n) => n.dataset.key,
    );
    const a = order.indexOf(anchor.current),
      b = order.indexOf(t.key);
    if (a >= 0 && b >= 0) {
      const range = order
        .slice(Math.min(a, b), Math.max(a, b) + 1)
        .filter((k) => viewKeys.has(k));
      setPicked((prev) => [...new Set([...prev, ...range])]);
      anchor.current = t.key;
      return;
    }
  }
  anchor.current = t.key;
  setPicked((prev) =>
    prev.includes(t.key) ? prev.filter((k) => k !== t.key) : [...prev, t.key],
  );
}

export function selectAllImpl(ctx) {
  const { anchor, pickedCount, setPicked, viewThreads } = ctx();
  const keys = viewThreads.map((t) => t.key);
  const every = viewThreads.length > 0 && pickedCount === viewThreads.length;
  setPicked((prev) =>
    every
      ? prev.filter((k) => !keys.includes(k))
      : [...new Set([...prev, ...keys])],
  );
  anchor.current = null;
}

export function groupPickImpl(ctx, list) {
  const { anchor, picked, setPicked } = ctx();
  const keys = list.map((t) => t.key);
  const every = keys.length > 0 && keys.every((k) => picked.includes(k));
  setPicked((prev) =>
    every ? prev.filter((k) => !keys.includes(k)) : [...new Set([...prev, ...keys])],
  );
  anchor.current = null;
}

export async function bulkArchiveImpl(ctx) {
  const {
    addEntry,
    allConvos,
    anchor,
    archKey,
    archList,
    archivedConvos,
    archivedKeys,
    entryFor,
    fail,
    pickedThreads,
    plural,
    setPicked,
    setState,
    tell,
  } = ctx();
  const list = pickedThreads.filter((t) => !t.archived);
  if (!list.length) return;
  let next = archList;
  const active = new Set(archivedKeys);
  const added = [],
    done = [];
  for (const t of list) {
    const r = addEntry(next, entryFor(t), t.key, active, true);
    if (r.full) break;
    next = r.next;
    added.push(entryFor(t));
    done.push(t);
    active.add(t.key);
  }
  if (!done.length)
    return fail(
      archList.some(
        (e) => e.endsWith("@-1#r") && allConvos.some((t) => t.key === archKey(e)),
      ) && archivedConvos.length === 0
        ? "The archive list is full of unread questions. Open them first."
        : archivedConvos.length === 0
          ? "The archive list is full. Open your unread questions first."
          : "The archive holds " +
            CAP +
            " entries. Move some back to Inbox or open your unread questions first.",
    );
  const keys = new Set(done.map((t) => t.key));
  const displaced = archList.filter((e) => !next.includes(e));
  if (!(await setState({ set: { archived: next } })))
    return fail("Could not archive. Try again.");
  setPicked(list.filter((t) => !keys.has(t.key)).map((t) => t.key));
  anchor.current = null;
  tell({
    text:
      done.length < list.length
        ? "Archived " +
          done.length +
          " of " +
          list.length +
          " threads. " +
          (list.length - done.length) +
          " left selected: the archive holds " +
          CAP +
          "."
        : "Archived " + plural(done.length, "thread") + ". Nothing is deleted.",
    undo: (cur) => {
      const now = cur.archived || [];
      return {
        archived: [
          ...now.filter((e) => !added.includes(e)),
          ...displaced.filter((e) => !now.includes(e)),
        ].slice(0, CAP),
      };
    },
  });
}

export async function bulkUnarchiveImpl(ctx) {
  const { archKey, archList, clearPicks, fail, pickedThreads, plural, setState, tell } =
    ctx();
  const keys = new Set(pickedThreads.filter((t) => t.archived).map((t) => t.key));
  if (!keys.size) return;
  const removed = archList.filter((e) => keys.has(archKey(e)));
  const saved = await setState({
    set: { archived: archList.filter((e) => !keys.has(archKey(e))) },
  });
  if (!saved) return fail("Could not move them. Try again.");
  clearPicks();
  tell({
    text: "Moved " + plural(keys.size, "thread") + " to Inbox.",
    undo: (cur) => {
      const now = cur.archived || [];
      return {
        archived: [...removed.filter((e) => !now.includes(e)), ...now].slice(0, CAP),
      };
    },
  });
}

export function bulkReadImpl(ctx) {
  const {
    archKey,
    archList,
    cell,
    clearPicks,
    fitSeen,
    forced,
    openedList,
    pickedThreads,
    plural,
    read,
    saved,
    setState,
    stamp,
    tell,
    unseen,
  } = ctx();
  const list = pickedThreads;
  if (!list.length) return;
  const keys = new Set(list.map((t) => t.key));
  const addedSeen = list
    .flatMap((t) => t.messages.filter(unseen).map(stamp))
    .filter((id) => !read.includes(id));
  const wasForced = forced.filter((k) => keys.has(k));
  const prevOpened = (cell.state.opened || []).filter((e) => keys.has(archKey(e)));
  const retired = archList.filter((e) =>
    list.some((t) => t.revived && t.key === archKey(e)),
  );
  const nextSeen = fitSeen([...addedSeen, ...read]);
  const nextOpened = openedList(list);
  const lostSeen = read.filter((id) => !nextSeen.includes(id));
  const lostOpened = (cell.state.opened || []).filter(
    (e) => !nextOpened.includes(e) && !keys.has(archKey(e)),
  );
  setState({
    set: {
      seen: nextSeen,
      unread: forced.filter((k) => !keys.has(k)),
      opened: nextOpened,
      archived: archList.filter((e) => !retired.includes(e)),
    },
  }).then(saved);
  clearPicks();
  tell({
    text: "Marked " + plural(list.length, "thread") + " as read.",
    undo: (cur) => ({
      seen: [
        ...(cur.seen || []).filter((id) => !addedSeen.includes(id)),
        ...lostSeen.filter((id) => !(cur.seen || []).includes(id)),
      ].slice(0, CAP),
      unread: [
        ...wasForced,
        ...(cur.unread || []).filter((k) => !wasForced.includes(k)),
      ].slice(0, 100),
      opened: [
        ...(cur.opened || []).filter((e) => !keys.has(archKey(e))),
        ...prevOpened,
        ...lostOpened.filter((e) => !(cur.opened || []).includes(e)),
      ].slice(0, CAP),
      archived: [
        ...(cur.archived || []),
        ...retired.filter((e) => !(cur.archived || []).includes(e)),
      ].slice(0, CAP),
    }),
  });
}

export function bulkUnreadImpl(ctx) {
  const {
    anchor,
    archKey,
    cell,
    fail,
    forced,
    opened,
    openedList,
    pickedThreads,
    plural,
    read,
    saved,
    setPicked,
    setState,
    stamp,
    tell,
  } = ctx();
  const list = pickedThreads;
  if (!list.length) return;
  const room = Math.max(0, 100 - forced.length);
  const fresh = list.filter((t) => !forced.includes(t.key));
  const apply = [...list.filter((t) => forced.includes(t.key)), ...fresh.slice(0, room)];
  if (!apply.length)
    return fail("100 threads are already marked unread. Mark some read first.");
  const keys = new Set(apply.map((t) => t.key));
  const freshKeys = fresh.slice(0, room).map((t) => t.key);
  const ids = new Set(apply.flatMap((t) => t.messages.map(stamp)));
  const removedSeen = read.filter((id) => ids.has(id));
  const prevOpened = (cell.state.opened || []).filter((e) => keys.has(archKey(e)));
  for (const t of apply) opened.delete(t.key);
  setState({
    set: {
      seen: read.filter((id) => !ids.has(id)),
      unread: [...freshKeys, ...forced].slice(0, 100),
      opened: openedList([]),
    },
  }).then(saved);
  setPicked(list.filter((t) => !keys.has(t.key)).map((t) => t.key));
  anchor.current = null;
  tell({
    text:
      apply.length < list.length
        ? "Marked " +
          apply.length +
          " of " +
          list.length +
          " threads as unread. " +
          (list.length - apply.length) +
          " left selected: the limit is 100."
        : "Marked " + plural(apply.length, "thread") + " as unread.",
    undo: (cur) => ({
      seen: [
        ...removedSeen.filter((id) => !(cur.seen || []).includes(id)),
        ...(cur.seen || []),
      ].slice(0, CAP),
      unread: (cur.unread || []).filter((k) => !freshKeys.includes(k)),
      opened: [
        ...(cur.opened || []).filter((e) => !keys.has(archKey(e))),
        ...prevOpened,
      ].slice(0, CAP),
    }),
  });
}

export async function bulkSkipImpl(ctx) {
  const {
    addEntry,
    anchor,
    fail,
    pickedThreads,
    plural,
    setPicked,
    setState,
    skipList,
    skippedKeys,
    tell,
  } = ctx();
  const list = pickedThreads.filter((t) => t.needs);
  if (!list.length) return;
  let next = skipList;
  const active = new Set(skippedKeys);
  const added = [],
    done = [];
  for (const t of list) {
    const entry = t.key + "@" + t.newest + "#" + t.askSig;
    const r = addEntry(next, entry, t.key, active, true);
    if (r.full) break;
    next = r.next;
    added.push(entry);
    done.push(t);
    active.add(t.key);
  }
  if (!done.length) return fail("The skip list is full. Undo an older skip first.");
  const displaced = skipList.filter((e) => !next.includes(e));
  if (!(await setState({ set: { skipped: next } })))
    return fail("Could not skip. Try again.");
  const keys = new Set(done.map((t) => t.key));
  setPicked(pickedThreads.filter((t) => !keys.has(t.key) && t.needs).map((t) => t.key));
  anchor.current = null;
  tell({
    text:
      "Skipped " +
      plural(done.length, "thread") +
      ". They stay in your Inbox, out of Needs you.",
    undo: (cur) => {
      const now = cur.skipped || [];
      return {
        skipped: [
          ...now.filter((e) => !added.includes(e)),
          ...displaced.filter((e) => !now.includes(e)),
        ].slice(0, CAP),
      };
    },
  });
}

export function dropSplitImpl(ctx, id) {
  const { archKey, archList, skipList, splits } = ctx();
  const tail = "/split:" + id;
  return {
    splits: splits.filter((s) => s !== id),
    archived: archList.filter((e) => !archKey(e).endsWith(tail)),
    skipped: skipList.filter((e) => !archKey(e).endsWith(tail)),
  };
}

export function markUnreadImpl(ctx, row) {
  const {
    back,
    forced,
    menu,
    opened,
    openedList,
    read,
    saved,
    setState,
    stamp,
    threadFor,
  } = ctx();
  if (!row || row.receipt) return;
  const t = threadFor(row);
  if (t) {
    const ids = new Set(t.messages.map(stamp));
    opened.delete(t.key);
    setState({
      set: {
        seen: read.filter((id) => !ids.has(id)),
        unread: [t.key, ...forced.filter((k) => k !== t.key)].slice(0, 100),
        opened: openedList([]),
      },
    }).then(saved);
  } else setState({ set: { seen: read.filter((id) => id !== stamp(row)) } });
  menu(null);
  back();
}

export function showImpl(ctx, row) {
  const {
    archKey,
    archList,
    clear,
    fitSeen,
    folder,
    forced,
    opened,
    openedList,
    read,
    remember,
    ruleStamp,
    ruleUnread,
    saved,
    select,
    setState,
    stamp,
    threadFor,
    unseen,
  } = ctx();
  clear();
  select(row);
  if (!row.receipt) remember(row);
  if (folder === 1 && row.receipt && ruleUnread(row))
    setState({ set: { seen: fitSeen([ruleStamp(row), ...read]) } }).then(saved);
  else if (threadFor(row)) {
    const t = threadFor(row);
    if (
      t.unread ||
      (opened.get(t.key)?.at || 0) < t.newest ||
      opened.get(t.key)?.mark !== t.newestMark
    )
      setState({
        set: {
          seen: fitSeen([...t.messages.filter(unseen).map(stamp), ...read]),
          unread: forced.filter((k) => k !== t.key),
          opened: openedList([t]),
          ...(t.revived
            ? { archived: archList.filter((e) => archKey(e) !== t.key) }
            : {}),
        },
      }).then(saved);
  } else if (unseen(row))
    setState({ set: { seen: fitSeen([stamp(row), ...read]) } }).then(saved);
}
