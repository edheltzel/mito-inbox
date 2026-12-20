import { name } from "./util.mjs";

export function evidenceFor(lane, card) {
  const items = new Map();
  const note = card?.note || "";
  function add(raw) {
    const a = typeof raw === "string" ? { url: raw } : raw;
    if (!a) return;
    const source = a.url || a.path || a.name || "";
    const url = /^https:\/\//i.test(source) ? source : null;
    const file = source.split(/[?#]/)[0].split("/").pop();
    const pr = a.number || source.match(/\/pulls?\/(\d+)/)?.[1];
    const image =
      /\.(png|jpe?g|webp|gif)$/i.test(file) ||
      a.mediaType?.startsWith("image/") ||
      source.startsWith("https://github.com/user-attachments/");
    const diff = /\.(diff|patch)$/i.test(file) || a.patch;
    if (!pr && !image && !diff && !url) return;
    const type = pr ? "Pull request" : image ? "Screenshot" : diff ? "Diff" : "Link";
    const title = pr ? "PR #" + pr : a.name || file || source;
    const key = pr ? title : source;
    if (items.has(key)) return;
    items.set(key, {
      type,
      title,
      url,
      source,
      body: a.body || a.summary || a.title || "",
      patch: a.patch || a.diff,
      version: a.headSha || a.sha || a.version,
      state: a.state || a.status,
      pr,
    });
  }
  for (const a of [...(lane.pulls || []), ...(lane.ask?.attachments || [])]) add(a);
  for (const m of note.matchAll(
    /^\s*(?:Screenshot|Diff|Patch|Attachment):[ \t]*(.+)$/gim,
  ))
    add(m[1].trim());
  for (const m of note.matchAll(/https:\/\/[^\s)]+/g)) add(m[0]);
  for (const m of note.matchAll(/(?:PR|pull request)\s*#(\d+)/gi)) add({ number: m[1] });
  const patch = note.match(/```(?:diff|patch)\s*\n([^]*?)```/i)?.[1];
  if (patch) add({ name: "Changes.diff", patch });
  return [...items.values()];
}
