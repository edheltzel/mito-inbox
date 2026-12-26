export const STATES = ["todo", "doing", "blocked", "done"];
export const STATE_LABEL = {
  todo: "To do",
  doing: "Doing",
  blocked: "Blocked",
  done: "Done",
};
export const DEFAULT_STATES = ["todo", "doing", "blocked"];

export const foldKey = (scope, ...parts) => scope + ":" + JSON.stringify(parts);

export function liveKeys(scope, projects) {
  const keys = new Set();
  for (const p of projects) {
    keys.add(foldKey(scope, "project", p.key));
    for (const l of p.lanes)
      for (const level of ["lane", "done", "shown"])
        keys.add(foldKey(scope, level, p.key, l.id));
  }
  return keys;
}

export const pruneFold = (folded, scope, live) =>
  folded.filter((k) => !k.startsWith(scope + ":[") || live.has(k));

export const isOpen = (folded, key, defaultOpen) =>
  folded.includes(key) ? !defaultOpen : defaultOpen;

export function stateCounts(projects) {
  const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const p of projects)
    for (const l of p.lanes) for (const item of l.items) counts[item.state]++;
  return counts;
}

export function toggleState(picked, id) {
  const now = picked || DEFAULT_STATES;
  const next = STATES.filter((s) => (s === id ? !now.includes(s) : now.includes(s)));
  const same =
    next.length === DEFAULT_STATES.length &&
    next.every((s, i) => s === DEFAULT_STATES[i]);
  return next.length && !same ? next : null;
}

export function groupView(projects, picked) {
  const chosen = picked || DEFAULT_STATES;
  const live = chosen.filter((s) => s !== "done");
  const withDone = !picked || picked.includes("done");
  const view = [];
  let total = 0;
  for (const p of projects) {
    const lanes = [];
    for (const l of p.lanes) {
      const open = l.items.filter((i) => live.includes(i.state));
      const done = withDone ? l.items.filter((i) => i.state === "done") : [];
      if (!open.length && !done.length) continue;
      total += open.length + (picked ? done.length : 0);
      lanes.push({
        id: l.id,
        title: l.title,
        count: open.length,
        open,
        done,
      });
    }
    if (lanes.length)
      view.push({
        key: p.key,
        title: p.title,
        count: lanes.reduce((n, l) => n + l.count, 0),
        lanes,
      });
  }
  return { picked, total, projects: view };
}
