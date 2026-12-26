import { name, root } from "./util.mjs";

export function pastMatches({
  query,
  archived,
  outbox,
  closed,
  sessions,
  places,
  labelOf,
}) {
  const q = (query || "").toLowerCase().trim();
  if (!q) return null;
  const has = (...parts) =>
    parts.flat().filter(Boolean).join(" ").toLowerCase().includes(q);
  return {
    archived: archived.filter((t) =>
      has(
        t.title,
        t.project,
        t.messages.map((m) => [m.title, m.question, m.context, m.answer, m.label]),
      ),
    ),
    sent: outbox.filter((a) => has(a.answer, a.label, a.project, a.question)),
    closed: closed.filter((l) =>
      has(
        l.label,
        l.outcome?.line,
        name(l.checkout),
        labelOf(root(l.checkout)),
        l.checkout?.split("/").pop(),
      ),
    ),
    sessions: sessions.filter((s) => has(s.text, s.fields?.title)),
    projects: places.filter((p) => has(p, labelOf(p))),
  };
}
