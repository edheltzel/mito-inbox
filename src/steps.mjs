import { name, plain, age } from "./util.mjs";

export function stepFor(lane) {
  const tasks = lane.todos || [];
  const current = tasks.find((t) => t.state === "doing" || t.state === "in_progress");
  const last = tasks
    .filter((t) => t.state === "done" && t.finishedAt)
    .sort((a, b) => b.finishedAt - a.finishedAt)[0];
  const live =
    plain(lane.now?.title) ||
    plain(lane.now) ||
    plain(lane.tool?.name) ||
    plain(lane.tool);
  if (live) return { text: live, at: lane.now?.at || lane.lastActivityAt };
  const work = plain(lane.todoNow?.text) || plain(lane.todoNow) || plain(current?.text);
  if (work) return { text: work, at: current?.startedAt || lane.lastActivityAt };
  if (last) return { text: "Finished: " + last.text, at: last.finishedAt };
  return {
    text: lane.queued ? "Queued" : "Last activity",
    at: lane.lastActivityAt,
  };
}
export function stepLine(row) {
  if (!row.step) return "";
  const at = age(row.step.at);
  return [row.step.text, at === "Now" ? "just now" : at && at + " ago"]
    .filter(Boolean)
    .join(" · ");
}
