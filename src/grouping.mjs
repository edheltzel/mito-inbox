export const STATES = ["todo", "doing", "blocked", "done"];
export const STATE_LABEL = {
  todo: "To do",
  doing: "Doing",
  blocked: "Blocked",
  done: "Done",
};
export const DEFAULT_STATES = ["todo", "doing", "blocked"];

export const foldKey = (scope, ...parts) => scope + ":" + JSON.stringify(parts);

export function liveFold(scope, projects) {
  const live = new Set();
  for (const p of projects) {
    live.add(foldKey(scope, "project", p.key));
    for (const l of p.lanes)
      for (const level of ["lane", "done", "shown"])
        live.add(foldKey(scope, level, p.key, l.id));
  }
  return live;
}

export function missedFold(folded, scope, projects, misses, limit) {
  const live = liveFold(scope, projects);
  const seen = new Map();
  const drop = new Set();
  for (const k of folded) {
    if (!k.startsWith(scope + ":")) continue;
    const n = live.has(k) ? 0 : (misses.get(k) || 0) + 1;
    if (n) seen.set(k, n);
    if (n >= limit) drop.add(k);
  }
  misses.clear();
  for (const [k, n] of seen) misses.set(k, n);
  return drop;
}

export function migrateFold(folded, scope, projects) {
  if (!projects) return folded;
  const legacy = new Map();
  const add = (key, ...parts) => {
    const old = scope + ":" + parts.join(":");
    legacy.set(old, legacy.has(old) ? null : key);
  };
  for (const p of projects) {
    add(foldKey(scope, "project", p.key), p.key);
    for (const l of p.lanes) {
      add(foldKey(scope, "lane", p.key, l.id), p.key, l.id);
      for (const level of ["done", "shown"])
        add(foldKey(scope, level, p.key, l.id), p.key, l.id, level);
    }
  }
  const out = [];
  for (const k of folded) {
    if (!k.startsWith(scope + ":")) out.push(k);
    else if (k.startsWith(scope + ":[")) out.push(k);
    else if (!legacy.has(k)) out.push(k);
    else if (legacy.get(k)) out.push(legacy.get(k));
  }
  return [...new Set(out)];
}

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
