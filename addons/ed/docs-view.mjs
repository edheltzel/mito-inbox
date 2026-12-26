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
    plans: (r.plans || []).map((p) => ({ id: p.id, name: p.name, twin: p.twin || null })),
    handoff: r.handoff ? { id: r.handoff.id, name: r.handoff.name } : null,
  }));
  const any = routes.some((r) => r.plans.length || r.handoff || r.message);
  return { state: any ? "ready" : "empty", message: "", routes };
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

function DocsPanel({ h, hooks, view, snapshot, read, copy, icon, button, jump }) {
  const [open, setOpen] = hooks.useState(jump || null);
  const [full, setFull] = hooks.useState(false);
  const [body, setBody] = hooks.useState(null);
  const target = open && open.id ? (full && open.twin ? open.twin.id : open.id) : null;
  hooks.useEffect(() => {
    if (!target) return setBody(null);
    let stale = false;
    setBody({ state: "loading" });
    Promise.resolve()
      .then(() => read(target))
      .then(
        (got) => {
          if (stale) return;
          setBody(
            got && got.status === 200
              ? { state: "ready", text: got.text, name: got.name }
              : { state: "error", message: readMessage(got) },
          );
        },
        () => !stale && setBody({ state: "error", message: DOWN }),
      );
    return () => {
      stale = true;
    };
  }, [target]);
  const shownView = view === "handoffs" ? "handoffs" : "plans";
  const back = () => {
    setOpen(null);
    setFull(false);
  };
  const backButton = button(
    { key: "back", onClick: back },
    icon("arrow-left"),
    "Back to " + shownView,
  );
  let content;
  if (open && open.outside) {
    content = [backButton, outsideNote(h, { path: open.path, copy })];
  } else if (open) {
    content = [
      h(
        "div",
        { key: "bar", className: "docBar" },
        backButton,
        open.twin &&
          button(
            { "aria-pressed": full, onClick: () => setFull(!full) },
            full ? "Human version" : "Full plan",
          ),
        h("span", { className: "docName" }, (body && body.name) || open.name),
      ),
      body &&
        body.state === "ready" &&
        statusOf(body.text) &&
        h("p", { key: "status", className: "docStatus" }, statusOf(body.text)),
      body &&
        body.state === "ready" &&
        h("div", { key: "text" }, renderMarkdown(h, body.text)),
      body &&
        body.state === "loading" &&
        h("p", { key: "wait", className: "later", role: "status" }, "Opening..."),
      body &&
        body.state === "error" &&
        h("p", { key: "fail", role: "status" }, body.message),
    ];
  } else {
    const model = describeDocs(snapshot);
    const rows = model.routes.filter((r) =>
      shownView === "plans" ? r.plans.length || r.message : r.handoff || r.message,
    );
    content =
      model.state === "ready" && rows.length
        ? rows.map((r) =>
            h(
              "div",
              { key: r.route },
              h("p", { className: "docRoute" }, r.name || r.tag),
              r.message && h("p", { className: "docNote", role: "status" }, r.message),
              shownView === "plans"
                ? r.plans.map((p) =>
                    button(
                      { key: p.id, className: "docOpen", onClick: () => setOpen(p) },
                      icon("map"),
                      p.name.replace(/\.human\.md$/, ""),
                    ),
                  )
                : r.handoff &&
                    button(
                      { className: "docOpen", onClick: () => setOpen(r.handoff) },
                      icon("arrow-right-left"),
                      r.handoff.name.replace(/\.md$/, ""),
                    ),
            ),
          )
        : h(
            "p",
            { className: "later", role: "status" },
            model.state === "ready" || model.state === "empty"
              ? shownView === "plans"
                ? "No plans yet."
                : "No handoffs yet."
              : model.state === "loading"
                ? "Loading..."
                : model.message,
          );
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
  return props.h(DocsPanel, props);
}
