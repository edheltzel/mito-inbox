import MarkdownIt from "markdown-it";

export const MERMAID_LABEL = "Diagram (mermaid source, shown as text)";
export const OUTSIDE_LINE = "Outside the project's plans folder";
const OUTSIDE_FOLDER = "Plans folder is outside the project";
const DOWN = "The docs helper is not answering.";

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

const safeLink = (href) => {
  if (!/^https:\/\/[^/\s]/i.test(href)) return false;
  try {
    const url = new URL(href);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
};

const LOCAL = /^(?![a-z][a-z0-9+.-]*:)(?!\/\/)/i;

const shown = (href) => (href.length > 80 ? href.slice(0, 77) + "..." : href);

function tree(tokens) {
  const root = { kids: [] };
  const stack = [root];
  for (const token of tokens) {
    const top = stack[stack.length - 1];
    const node = { token, kids: [] };
    if (token.type === "inline" || token.type === "image")
      node.kids = tree(token.children || []);
    if (token.nesting === 1) {
      top.kids.push(node);
      stack.push(node);
    } else if (token.nesting === -1) {
      if (stack.length > 1) stack.pop();
    } else top.kids.push(node);
  }
  return root.kids;
}

const plain = (node) =>
  node.token.type === "text" || node.token.type === "code_inline"
    ? node.token.content
    : node.token.type === "softbreak" || node.token.type === "hardbreak"
      ? " "
      : node.kids.map(plain).join("");

function render(h, nodes) {
  return nodes.map((node) => {
    const { token } = node;
    const kids = () => render(h, node.kids);
    switch (token.type) {
      case "text":
        return token.content;
      case "inline":
        return kids();
      case "code_inline":
        return h("code", null, token.content);
      case "softbreak":
        return " ";
      case "hardbreak":
        return h("br", null);
      case "strong_open":
        return h("strong", null, kids());
      case "em_open":
        return h("em", null, kids());
      case "s_open":
        return h("s", null, kids());
      case "link_open": {
        const href = token.attrGet("href") || "";
        if (safeLink(href))
          return h("a", { href, rel: "noopener noreferrer", target: "_blank" }, kids());
        if (!href || LOCAL.test(href)) return kids();
        return [kids(), " " + shown(href) + " (not HTTPS, shown as text)"];
      }
      case "image":
        return plain(node);
      case "heading_open":
        return h("h" + Math.min(6, Number(token.tag.slice(1)) + 1), null, kids());
      case "paragraph_open":
        return h("p", null, kids());
      case "bullet_list_open":
        return h("ul", null, kids());
      case "ordered_list_open":
        return h("ol", { start: Number(token.attrGet("start")) || 1 }, kids());
      case "list_item_open":
        return h("li", null, kids());
      case "blockquote_open":
        return h("blockquote", null, kids());
      case "hr":
        return h("hr", null);
      case "table_open":
        return h("div", { className: "docTable" }, h("table", null, kids()));
      case "thead_open":
        return h("thead", null, kids());
      case "tbody_open":
        return h("tbody", null, kids());
      case "tr_open":
        return h("tr", null, kids());
      case "th_open":
        return h("th", null, kids());
      case "td_open":
        return h("td", null, kids());
      case "fence":
      case "code_block": {
        const lang = (token.info || "").trim().split(/\s+/)[0].toLowerCase();
        const code = h("pre", null, h("code", null, token.content));
        return lang === "mermaid"
          ? h(
              "div",
              { className: "docDiagram" },
              h("p", { className: "docLabel" }, MERMAID_LABEL),
              code,
            )
          : code;
      }
      default:
        return token.content ? h("p", null, token.content) : null;
    }
  });
}

export function renderMarkdown(h, text) {
  return render(h, tree(md.parse(String(text ?? ""), {})));
}

export function statusOf(text) {
  const head = String(text ?? "")
    .split("\n")
    .slice(0, 20)
    .join("\n");
  const found = /^Status:[ \t]*([A-Za-z][A-Za-z -]{0,23}?)(?:[.\n]|$)/m.exec(head);
  const word = found ? found[1].trim() : "";
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

const WORDS = {
  "no global list": "No global list",
  "can't run tuxedo read-only": "Can't run tuxedo read-only",
  "tuxedo not found": "tuxedo is not installed",
  "tuxedo timed out": "tuxedo took too long",
};
const failure = (error) => WORDS[error] || "The plan files could not be listed.";

const fileOf = (f) => ({
  id: f.id,
  name: f.name,
  where: f.where || f.name,
  ...(typeof f.n === "string" ? { n: f.n } : {}),
  text: typeof f.text === "string" ? f.text : null,
  ...(f.tooLarge ? { tooLarge: f.tooLarge } : {}),
  ...(f.unreadable ? { unreadable: f.unreadable } : {}),
});

const TOO_BIG = "Too large to show here";
const MUSE_HELP =
  "Opens the full plan in Muse. A review can write comments into the plan file and create temporary files in docs/plans.";
const MUSE_WAIT = "Muse is not ready yet. It will be in a moment.";

export function bodyOf(file) {
  if (file && typeof file.text === "string") return { state: "text", text: file.text };
  if (file && file.tooLarge)
    return { state: "tooLarge", message: TOO_BIG, where: file.where || file.name };
  if (file && file.unreadable)
    return { state: "missing", message: readMessage({ status: file.unreadable }) };
  return { state: "missing", message: readMessage({ status: 500 }) };
}

export function tooLargeNote(h, { where, copy }) {
  return h(
    "div",
    { className: "docOutside", role: "status" },
    h("p", { className: "docLabel" }, TOO_BIG),
    h("p", { className: "docPath" }, where),
    h("button", { type: "button", onClick: () => copy(where) }, "Copy"),
  );
}

export function listModel(snapshot, view) {
  const model = describeDocs(snapshot);
  if (model.state !== "ready" && model.state !== "empty")
    return { state: model.state, message: model.message, rows: [] };
  const plans = view !== "handoffs";
  const rows = model.routes
    .map((r) => ({
      route: r.route,
      tag: r.tag,
      name: r.name,
      message: r.message,
      items: plans
        ? r.plans.map((p) => ({ ...p, title: p.name.replace(/\.human\.md$/, "") }))
        : r.handoff
          ? [{ ...r.handoff, title: r.handoff.name.replace(/\.md$/, "") }]
          : [],
    }))
    .filter((r) => r.items.length || r.message);
  return rows.length
    ? { state: "ready", message: "", rows }
    : { state: "empty", message: plans ? "No plans yet." : "No handoffs yet.", rows: [] };
}

const listed = (snapshot) => {
  const data = snapshot && snapshot.data;
  return (data && data.routes) || [];
};

function findFile(snapshot, id) {
  for (const r of listed(snapshot)) {
    for (const p of r.plans || []) {
      if (p.id === id) return { ...fileOf(p), twin: p.twin ? fileOf(p.twin) : null };
      if (p.twin && p.twin.id === id) return { ...fileOf(p.twin), twin: null };
    }
    if (r.handoff && r.handoff.id === id) return { ...fileOf(r.handoff), twin: null };
    for (const n of r.notes || [])
      if (n.id === id && n.name !== undefined) return { ...fileOf(n), twin: null };
  }
  return null;
}

export function jumpFor(snapshot, key, path) {
  if (typeof key !== "string" || !key) return null;
  const hits = listed(snapshot).flatMap((r) =>
    (r.notes || []).filter((n) => n.key === key),
  );
  if (hits.length !== 1 || hits[0].ambiguous) return null;
  const [n] = hits;
  if (n.outside) return { outside: true, path };
  return findFile(snapshot, n.id);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(text) {
  let c = 0xffffffff;
  for (let i = 0; i < text.length; i++)
    c = CRC_TABLE[(c ^ text.charCodeAt(i)) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const checksum = (encoded) =>
  crc32(encoded).toString(16).padStart(8, "0") +
  (encoded.length & 0xffff).toString(16).padStart(4, "0");

export function unpackChunks(chunks) {
  const field = (chunk, j) => (chunk.fields ? chunk.fields["p" + j] : chunk["p" + j]);
  const heads = (Array.isArray(chunks) ? chunks : []).map((chunk) => {
    const f = typeof chunk?.text === "string" ? chunk.text.split(":") : [];
    const [at, i, total, items, length] = f.slice(0, 5).map(Number);
    if (
      f.length !== 6 ||
      !/^[0-9a-f]{12}$/.test(f[5]) ||
      ![at, i, total, items, length].every(Number.isInteger)
    )
      throw new Error("snapshot chunks inconsistent");
    return {
      chunk,
      key: [at, total, items, length, f[5]].join(":"),
      i,
      total,
      length,
      sid: f[5],
    };
  });
  const first = heads[0];
  if (
    !first ||
    heads.length !== first.total ||
    heads.some((x) => x.key !== first.key) ||
    new Set(heads.map((x) => x.i)).size !== heads.length ||
    heads.some((x) => x.i < 0 || x.i >= first.total)
  )
    throw new Error("snapshot chunks inconsistent");
  let encoded = "";
  for (const { chunk } of [...heads].sort((x, y) => x.i - y.i))
    for (let j = 0; field(chunk, j) !== undefined; j++) encoded += field(chunk, j);
  if (encoded.length !== first.length || checksum(encoded) !== first.sid)
    throw new Error("snapshot chunks inconsistent");
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

let cached = { rows: null, key: "", value: {} };

const identity = (rows) =>
  rows
    .map((r) => {
      const values = [];
      const own = r.fields || r;
      for (let j = 0; own["p" + j] !== undefined; j++) values.push(own["p" + j]);
      return [r.id, r.text, ...values].join("|");
    })
    .join("\n");

export function snapshotFrom(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return {};
  const key = identity(rows);
  if (cached.key === key) {
    cached = { ...cached, rows };
    return cached.value;
  }
  let value;
  try {
    value = { data: unpackChunks(rows) };
  } catch (error) {
    value = { error };
  }
  cached = { rows, key, value };
  return value;
}

export function describeDocs(snapshot) {
  const { data, error } = snapshot || {};
  if (error && !data) return { state: "down", message: DOWN, routes: [] };
  if (!data) return { state: "loading", message: "", routes: [] };
  if (data.error) return { state: "failed", message: failure(data.error), routes: [] };
  const routes = (Array.isArray(data.routes) ? data.routes : []).map((r) => ({
    tag: r.tag,
    name: r.name,
    route: r.route,
    message: r.message || "",
    plans: (r.plans || []).map((p) => ({
      ...fileOf(p),
      twin: p.twin ? fileOf(p.twin) : null,
    })),
    handoff: r.handoff ? fileOf(r.handoff) : null,
    notes: r.notes || [],
  }));
  const any = routes.some((r) => r.plans.length || r.handoff || r.message);
  return { state: any ? "ready" : "empty", message: "", routes, muse: data.muse || null };
}

export function readMessage(result) {
  if (!result) return DOWN;
  switch (result.status) {
    case 404:
      return "This file is gone. Refresh the list.";
    case 403:
      return OUTSIDE_FOLDER;
    case 413:
      return "This file is too large to show (over 512 KB).";
    case 503:
      return failure(result.message);
    default:
      return "The docs helper could not read this file.";
  }
}

export function outsideNote(h, { path, copy }) {
  return h(
    "div",
    { className: "docOutside", role: "status" },
    h("p", { className: "docLabel" }, OUTSIDE_LINE),
    h("p", { className: "docPath" }, path),
    h("button", { type: "button", onClick: () => copy(path) }, "Copy"),
  );
}

export const DOCS_CSS = [
  ".docsView{padding:8px 12px 24px;overflow-wrap:anywhere}",
  ".docsView h2,.docsView h3,.docsView h4,.docsView h5,.docsView h6{margin:16px 0 6px;font-weight:600;letter-spacing:-.02em}",
  ".docsView h2{font-size:18px;line-height:24px;margin-top:4px}",
  ".docsView h3{font-size:15px;line-height:20px}",
  ".docsView h4,.docsView h5,.docsView h6{font-size:13px;line-height:18px;color:var(--dim)}",
  ".docsView p,.docsView ul,.docsView ol,.docsView blockquote{margin:8px 0}",
  ".docsView ul,.docsView ol{padding-left:20px}",
  ".docsView li{margin:2px 0}",
  ".docsView code{font:12px/16px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);border-radius:4px;padding:0 4px}",
  ".docsView pre{margin:8px 0;padding:8px;overflow-x:auto;background:var(--soft);border-radius:var(--base);max-width:100%}",
  ".docsView pre code{background:none;padding:0;white-space:pre}",
  ".docsView blockquote{padding-left:10px;border-left:2px solid var(--line);color:var(--dim)}",
  ".docsView hr{border:0;border-top:1px solid var(--line);margin:16px 0}",
  ".docsView a{color:var(--action,var(--focus));text-decoration:underline}",
  ".docsView .docTable{overflow-x:auto;margin:8px 0}",
  ".docsView table{border-collapse:collapse;font-size:13px;line-height:18px}",
  ".docsView th,.docsView td{text-align:left;padding:4px 12px 4px 0;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:normal}",
  ".docsView th{font-weight:600;color:var(--dim)}",
  ".docsView .docDiagram{border:1px dashed var(--line);border-radius:var(--base);padding:4px 8px;margin:8px 0}",
  ".docsView .docLabel{font-size:12px;line-height:16px;color:var(--dim);margin:4px 0}",
  ".docsView .docPath{font:13px/18px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);border-radius:var(--base);padding:6px 8px}",
  ".docsView .docOutside button,.docsView .docBar button{box-shadow:inset 0 0 0 1px var(--line);justify-content:center;font-size:13px;line-height:16px}",
  ".docsView .docBar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 8px}",
  ".docsView .docName{color:var(--dim);font-size:12px;line-height:16px;flex:1 1 100%;margin:0}",
  ".docsView .docRoute{font:500 12px/16px Geist,system-ui,sans-serif;color:var(--dim);margin:12px 0 2px;padding-top:8px;border-top:1px solid var(--line)}",
  ".docsView .docRoute:first-child{border-top:0}",
  ".docsView .docOpen{width:100%;padding:6px 8px;font-weight:400}",
  ".docsView .docNote{color:var(--dim);margin:4px 8px}",
  ".docsView .docStatus{display:inline-block;margin:0 0 4px;padding:0 8px;border-radius:999px;font-size:12px;line-height:20px;font-weight:500;color:var(--question);background:color-mix(in srgb,var(--question) 14%,transparent)}",
].join("\n");

const DONE_CAP = 64;

const livePairs = (snapshot) => {
  const live = new Set();
  for (const r of listed(snapshot))
    for (const p of r.plans || [])
      if (p.twin && p.twin.n) live.add(p.twin.id + ":" + p.twin.n);
  return live;
};

export function useDocsSelections(hooks) {
  const [chosen, setChosen] = hooks.useState({});
  const [store] = hooks.useState({ notes: {}, live: null, done: new Set() });
  const [, redraw] = hooks.useState(0);
  const spent = {
    has: (key) => key in store.notes || store.done.has(key),
    note: (key) => store.notes[key],
    set(key, note) {
      if (store.live && !store.live.has(key)) return;
      store.notes[key] = note;
      store.done.delete(key);
      store.done.add(key);
      if (store.done.size > DONE_CAP) store.done.delete(store.done.values().next().value);
      redraw((n) => n + 1);
    },
    prune(snapshot) {
      store.live = livePairs(snapshot);
      for (const key of Object.keys(store.notes))
        if (!store.live.has(key)) delete store.notes[key];
    },
    size: () => Object.keys(store.notes).length,
    doneSize: () => store.done.size,
    reset() {
      store.notes = {};
      store.done = new Set();
      store.live = null;
    },
  };
  return {
    spent,
    get: (view) => chosen[view] || null,
    set: (view, value) => setChosen((prev) => ({ ...prev, [view]: value })),
  };
}

export function DocsPanel({
  h,
  hooks,
  view,
  snapshot,
  copy,
  icon,
  button,
  jump,
  selection,
  select,
  intent,
  spent,
}) {
  const [own] = hooks.useState({ notes: {} });
  const [, redraw] = hooks.useState(null);
  const sent = spent || {
    has: (key) => key in own.notes,
    note: (key) => own.notes[key],
    set(key, note) {
      own.notes[key] = note;
      redraw({});
    },
    prune() {},
  };
  sent.prune(snapshot);
  const setSent = (key, note) => sent.set(key, note);
  const shownView = view === "handoffs" ? "handoffs" : "plans";
  const [local, setLocal] = hooks.useState(
    jump
      ? jump.outside
        ? { view: shownView, outside: true, path: jump.path }
        : { view: shownView, id: jump.id }
      : null,
  );
  const controlled = typeof select === "function";
  const picked = controlled ? selection : local;
  const setPicked = (value) => (controlled ? select(value) : setLocal(value));
  const back = () => setPicked(null);
  const backButton = button(
    { key: "back", onClick: back },
    icon("arrow-left"),
    "Back to " + shownView,
  );
  const sel = picked && picked.view === shownView ? picked : null;
  const item = sel && sel.id ? findFile(snapshot, sel.id) : null;
  let content;
  if (sel && sel.outside) {
    content = [backButton, outsideNote(h, { path: sel.path, copy })];
  } else if (item) {
    const full = !!sel.full && !!item.twin;
    const shown = full ? item.twin : item;
    const body = bodyOf(shown);
    const muse = snapshot && snapshot.data && snapshot.data.muse;
    const target = muse ? item.twin : null;
    const museOff =
      !muse || !muse.token || !target || !target.n || typeof intent !== "function";
    const sentKey = target ? target.id + ":" + target.n : "";
    const sentNote = sent.note(sentKey);
    const museSpent = !!target && sent.has(sentKey);
    const museReason = muse && muse.reason ? muse.reason : MUSE_WAIT;
    const openInMuse = async () => {
      if (museOff || museSpent) return;
      setSent(sentKey, "Opening in Muse...");
      let note = "Sent to Muse. Its page opens in your browser.";
      try {
        const out = await intent("muse-open", {
          id: target.id,
          n: target.n,
          token: muse.token,
        });
        if (out && out.ok === false) note = "Muse did not open.";
      } catch {
        note = "Muse did not open.";
      }
      setSent(sentKey, note);
    };
    content = [
      h(
        "div",
        { key: "bar", className: "docBar" },
        backButton,
        item.twin &&
          button(
            { "aria-pressed": full, onClick: () => setPicked({ ...sel, full: !full }) },
            full ? "Human version" : "Full plan",
          ),
        target &&
          button(
            {
              key: "muse",
              disabled: museOff || museSpent,
              title: MUSE_HELP,
              onClick: openInMuse,
            },
            "Open in Muse",
          ),
        h("span", { className: "docName" }, shown.name),
      ),
      target &&
        h(
          "p",
          { key: "museNote", className: "docNote", role: "status" },
          sentNote ? sentNote : museOff ? museReason : MUSE_HELP,
        ),
      body.state === "text" &&
        statusOf(body.text) &&
        h("p", { key: "status", className: "docStatus" }, statusOf(body.text)),
      body.state === "text" && h("div", { key: "text" }, renderMarkdown(h, body.text)),
      body.state === "tooLarge" && tooLargeNote(h, { where: body.where, copy }),
      body.state === "missing" && h("p", { key: "gone", role: "status" }, body.message),
    ];
  } else {
    const model = listModel(snapshot, shownView);
    content =
      model.state === "ready"
        ? model.rows.map((r) =>
            h(
              "div",
              { key: r.route },
              h("p", { className: "docRoute" }, r.name || r.tag),
              r.message && h("p", { className: "docNote", role: "status" }, r.message),
              r.items.map((p) =>
                button(
                  {
                    key: p.id,
                    className: "docOpen",
                    onClick: () => setPicked({ view: shownView, id: p.id, full: false }),
                  },
                  icon(shownView === "plans" ? "map" : "arrow-right-left"),
                  p.title,
                ),
              ),
            ),
          )
        : h("p", { className: "later", role: "status" }, model.message);
  }
  return h(
    "div",
    {
      className: "docsView " + shownView + "View",
      "aria-label": shownView === "plans" ? "Plans" : "Handoffs",
    },
    h("style", null, DOCS_CSS),
    content,
  );
}

export function docsViewImpl(ctx) {
  const props = ctx();
  return props.h(DocsPanel, { ...props, key: props.view });
}
