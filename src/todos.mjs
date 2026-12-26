import { STATE_LABEL } from "./grouping.mjs";
import { displayTitle, name, root } from "./util.mjs";

const ORDER = ["doing", "blocked", "todo", "done"];
const GROUP = { in_progress: "doing", pending: "todo", open: "todo", complete: "done" };

export function todoState(state) {
  const key = GROUP[state] || state;
  return ORDER.includes(key) ? key : "todo";
}

export const todoLabel = (state) => STATE_LABEL[todoState(state)];

export function todoGroups(lanes, { empty = false } = {}) {
  const projects = new Map();
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    const tasks = (lane.todos || []).filter(
      (t) => typeof t?.text === "string" && t.text.trim(),
    );
    if (!tasks.length && !empty) continue;
    const key = root(lane.checkout);
    if (!projects.has(key)) projects.set(key, { key, title: name(key), lanes: [] });
    projects.get(key).lanes.push({
      id: lane.tabId,
      title: displayTitle(lane.label) || lane.tabId,
      items: tasks
        .map((t, i) => ({ text: t.text.trim(), state: todoState(t.state), i }))
        .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.i - b.i),
    });
  }
  return [...projects.values()].sort((a, b) => a.title.localeCompare(b.title));
}
