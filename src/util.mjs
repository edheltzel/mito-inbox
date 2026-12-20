export const labels = ["Stopped on you", "Waiting on you", "Running", "Done today"];
export const root = (path) => path?.split("/.worktrees/")[0] || "";
export const name = (path) => root(path).split("/").pop() || "Workspace";
export const today = (time) =>
  new Date(time).toDateString() === new Date().toDateString();
export const plain = (value) =>
  typeof value === "string" ? value.replace(/[*`#]+/g, "").trim() : "";

export function age(value) {
  const time = typeof value === "string" ? Date.parse(value) : Number(value);
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  return !time
    ? ""
    : minutes < 1
      ? "Now"
      : minutes < 60
        ? minutes + "m"
        : minutes < 1440
          ? Math.floor(minutes / 60) + "h"
          : Math.floor(minutes / 1440) + "d";
}

export function snoozeUntil(tomorrow) {
  const d = new Date();
  if (tomorrow) {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return +d;
  }
  return Math.min(+d + 3 * 3600000, d.setHours(23, 59, 59, 999));
}
export function triageKey(r) {
  return [
    r.askId || r.cardId || r.id || r.key,
    r.kind,
    r.question || r.title,
    r.questions?.map((q) => q.choices.map((c) => c.label).join("|")).join(";"),
  ]
    .join(":")
    .slice(0, 3900);
}
export function displayTitle(value) {
  return typeof value === "string" ? value.trim() : "";
}
