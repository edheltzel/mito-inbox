import { test } from "node:test";
import assert from "node:assert/strict";
import { plansImpl } from "../../src/ui/plans.mjs";
import { packDocs } from "../../addons/ed/mito-inbox-helper.mjs";
import {
  renderMarkdown,
  statusOf,
  describeDocs,
  readMessage,
  outsideNote,
  tooLargeNote,
  bodyOf,
  listModel,
  jumpFor,
  snapshotFrom,
  DocsPanel,
  docsViewImpl,
  MERMAID_LABEL,
  OUTSIDE_LINE,
} from "../../addons/ed/docs-view.mjs";

const h = (tag, props, ...kids) => ({
  tag,
  props: props || {},
  kids: kids.flat(Infinity),
});
const walk = (node, out = []) => {
  if (node && typeof node === "object") {
    out.push(node);
    node.kids.forEach((k) => walk(k, out));
  }
  return out;
};
const nodes = (md) => walk({ tag: "root", props: {}, kids: renderMarkdown(h, md) });
const text = (node) =>
  typeof node === "object" && node
    ? node.kids.map(text).join("")
    : node == null || node === false
      ? ""
      : String(node);
const page = (md) => text({ tag: "root", props: {}, kids: renderMarkdown(h, md) });
const tags = (md) => nodes(md).map((n) => n.tag);

test("P37: a script tag is text, never an element", () => {
  const md = "before\n\n<script>alert(1)</script>\n\nafter <script>x()</script>";
  assert.ok(!tags(md).includes("script"));
  assert.match(page(md), /<script>alert\(1\)<\/script>/);
  assert.match(page(md), /after <script>x\(\)<\/script>/);
});

test("P37: raw HTML tags and handlers are text", () => {
  const md = '<img src=x onerror="alert(1)"> <b>bold</b>\n\n<div onclick="x()">d</div>';
  const t = tags(md);
  for (const bad of ["img", "b", "div", "iframe", "style"])
    assert.ok(!t.includes(bad), bad);
  assert.match(page(md), /<img src=x onerror="alert\(1\)">/);
  for (const n of nodes(md)) assert.ok(!Object.keys(n.props).some((k) => /^on/i.test(k)));
});

test("P38: a javascript: link renders as text, no anchor", () => {
  for (const url of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<b>x</b>",
    "vbscript:x",
    "//evil.test/x",
    "file:///etc/passwd",
  ]) {
    const md = "[click me](" + url + ")";
    assert.ok(!tags(md).includes("a"), url);
    assert.match(page(md), /click me/);
  }
});

test("P38: an http link renders as text and says so", () => {
  const md = "[old](http://old-host/spec)";
  assert.ok(!tags(md).includes("a"));
  assert.match(page(md), /old/);
  assert.match(page(md), /http:\/\/old-host\/spec \(not HTTPS, shown as text\)/);
});

test("P38: an https link is an anchor that opens safely", () => {
  const [a] = nodes("[PR](https://github.com/x/y/pull/1)").filter((n) => n.tag === "a");
  assert.equal(a.props.href, "https://github.com/x/y/pull/1");
  assert.equal(a.props.rel, "noopener noreferrer");
  assert.equal(a.props.target, "_blank");
  assert.equal(text(a), "PR");
});

test("P38: an https link with credentials or a bad host stays text", () => {
  assert.ok(!tags("[x](https://user:pw@host.test/)").includes("a"));
  assert.ok(!tags("[x](https:///nohost)").includes("a"));
});

test("a local file link is its text only, with no web-link warning", () => {
  for (const url of ["docs/plan.md", "/Users/ed/x/y.go:99", "../a.md#top"]) {
    const md = "[the file](" + url + ")";
    assert.ok(!tags(md).includes("a"), url);
    assert.equal(page(md).trim(), "the file");
  }
  assert.match(page("[x](//evil.test/x)"), /not HTTPS/);
});

test("an image is text, never a request", () => {
  const md = "![diagram of x](https://tracker.test/pixel.png)";
  assert.ok(!tags(md).includes("img"));
  assert.match(page(md), /diagram of x/);
});

test("P39: a mermaid block is labelled text, not a diagram", () => {
  const md = "```mermaid\nflowchart LR\n  A --> B\n```";
  const all = nodes(md);
  assert.ok(all.some((n) => text(n).includes(MERMAID_LABEL)));
  const pre = all.find((n) => n.tag === "pre");
  assert.equal(text(pre), "flowchart LR\n  A --> B\n");
  assert.ok(!all.some((n) => n.tag === "svg" || n.tag === "script"));
  assert.equal(MERMAID_LABEL, "Diagram (mermaid source, shown as text)");
});

test("a plain code block stays a code block", () => {
  const all = nodes("```js\nlet a = 1;\n```");
  assert.ok(all.some((n) => n.tag === "pre"));
  assert.ok(!all.some((n) => text(n).includes(MERMAID_LABEL)));
});

test("headings, lists, tables and emphasis render as structure", () => {
  const t = tags(
    "# T\n\n## S\n\n1. a\n2. b\n\n- c\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n**b** *i* `c` ~~s~~\n\n> q\n\n---",
  );
  for (const want of [
    "h2",
    "h3",
    "ol",
    "ul",
    "li",
    "table",
    "th",
    "td",
    "strong",
    "em",
    "code",
    "blockquote",
    "hr",
  ])
    assert.ok(t.includes(want), want);
});

test("a table sits in a scroll wrapper so it cannot widen the panel", () => {
  const [wrap] = nodes("| A | B |\n| - | - |\n| 1 | 2 |").filter(
    (n) => n.props.className === "docTable",
  );
  assert.ok(wrap && wrap.kids.some((k) => k.tag === "table"));
});

test("an unbalanced or hostile document still renders", () => {
  const md =
    "*".repeat(5000) + "\n\n[" + "(".repeat(3000) + "\n\n" + "> ".repeat(300) + "x";
  assert.ok(renderMarkdown(h, md).length > 0);
});

test("U15 states: every failure has its own plain wording", () => {
  assert.equal(
    describeDocs({ data: { error: "no global list" } }).message,
    "No global list",
  );
  assert.equal(
    describeDocs({ data: { error: "can't run tuxedo read-only" } }).message,
    "Can't run tuxedo read-only",
  );
  assert.match(describeDocs({ data: { error: "tuxedo not found" } }).message, /tuxedo/);
  assert.equal(
    describeDocs({ error: new Error("down") }).message,
    "The docs helper is not answering.",
  );
  assert.equal(describeDocs({ data: undefined }).state, "loading");
  assert.equal(describeDocs({ data: { routes: [], skipped: [] } }).state, "empty");
  const out = describeDocs({
    data: {
      routes: [
        {
          tag: "a",
          name: "A",
          route: "r1",
          plans: [],
          handoff: null,
          message: "Plans folder is outside the project",
        },
        {
          tag: "b",
          name: "B",
          route: "r2",
          plans: [{ id: "p1", name: "x.human.md", twin: null }],
          handoff: { id: "h1", name: "h.md" },
        },
      ],
    },
  });
  assert.equal(out.state, "ready");
  assert.equal(out.routes[0].message, "Plans folder is outside the project");
  assert.equal(out.routes[1].plans.length, 1);
  assert.equal(out.routes[1].handoff.id, "h1");
});

test("a failed read says why, in words", () => {
  assert.equal(readMessage({ status: 404 }), "This file is gone. Refresh the list.");
  assert.equal(readMessage({ status: 403 }), "Plans folder is outside the project");
  assert.equal(
    readMessage({ status: 413 }),
    "This file is too large to show (over 512 KB).",
  );
  assert.equal(readMessage({ status: 503, message: "no global list" }), "No global list");
  assert.equal(
    readMessage({ status: 503, message: "can't run tuxedo read-only" }),
    "Can't run tuxedo read-only",
  );
  assert.equal(readMessage({ status: 500 }), "The docs helper could not read this file.");
  assert.equal(readMessage(null), "The docs helper is not answering.");
});

test("P33: a note outside the roots shows its path as text with Copy", () => {
  const copied = [];
  const tree = outsideNote(h, { path: "~/.ssh/x.md", copy: (t) => copied.push(t) });
  const all = walk(tree);
  const body = text(tree);
  assert.match(body, /~\/\.ssh\/x\.md/);
  assert.match(body, /Outside the project's plans folder/);
  assert.equal(OUTSIDE_LINE, "Outside the project's plans folder");
  assert.ok(!all.some((n) => n.tag === "a"));
  const copy = all.find((n) => n.tag === "button");
  assert.equal(text(copy), "Copy");
  copy.props.onClick();
  assert.deepEqual(copied, ["~/.ssh/x.md"]);
});

test("a Status: line becomes a short badge, only near the top", () => {
  assert.equal(statusOf("# T\n\nStatus: draft. Morph source: x.\n"), "Draft");
  assert.equal(statusOf("# T\n\nStatus: In progress\n"), "In progress");
  assert.equal(statusOf("# T\n\nno status here"), "");
  assert.equal(statusOf("x\n".repeat(30) + "Status: done"), "");
  assert.equal(statusOf("Status: <script>alert(1)</script>"), "");
});

const snap = (routes) => ({ data: { routes } });
const file = (id, name, extra = {}) => ({
  id,
  name,
  where: "docs/plans/" + name,
  text: "# " + name + "\n",
  ...extra,
});

test("D34 view: a file body comes from the snapshot text, with no fetch", () => {
  assert.deepEqual(bodyOf(file("a", "a.human.md")), {
    state: "text",
    text: "# a.human.md\n",
  });
  assert.deepEqual(bodyOf(file("a", "a.human.md", { text: "" })), {
    state: "text",
    text: "",
  });
});

test("D34 view: a file left out shows Too large to show here with its path", () => {
  for (const reason of ["budget", "file"]) {
    const got = bodyOf(file("a", "a.human.md", { text: null, tooLarge: reason }));
    assert.deepEqual(got, {
      state: "tooLarge",
      message: "Too large to show here",
      where: "docs/plans/a.human.md",
    });
  }
  const copied = [];
  const tree = tooLargeNote(h, {
    where: "docs/plans/a.human.md",
    copy: (t) => copied.push(t),
  });
  assert.match(text(tree), /Too large to show here/);
  assert.match(text(tree), /docs\/plans\/a\.human\.md/);
  const copy = walk(tree).find((n) => n.tag === "button");
  assert.equal(text(copy), "Copy");
  copy.props.onClick();
  assert.deepEqual(copied, ["docs/plans/a.human.md"]);
});

test("D34 view: an unreadable file says why", () => {
  assert.equal(
    bodyOf(file("a", "a.md", { text: null, unreadable: 404 })).message,
    "This file is gone. Refresh the list.",
  );
  assert.equal(
    bodyOf(file("a", "a.md", { text: null, unreadable: 403 })).message,
    "Plans folder is outside the project",
  );
  assert.equal(bodyOf(file("a", "a.md", { text: null })).state, "missing");
});

test("D34 view: the Plans and Handoffs lists come from the snapshot", () => {
  const routes = [
    {
      tag: "mito",
      name: "Mito",
      route: "r1",
      plans: [
        { ...file("p1", "a.human.md"), twin: file("p2", "a.md") },
        { ...file("p3", "b.human.md", { text: null, tooLarge: "budget" }), twin: null },
      ],
      handoff: file("h1", "h.md"),
    },
    { tag: "x", name: "X", route: "r2", plans: [], handoff: null },
    {
      tag: "y",
      name: "Y",
      route: "r3",
      plans: [],
      handoff: null,
      message: "Plans folder is outside the project",
    },
  ];
  const plans = listModel(snap(routes), "plans");
  assert.equal(plans.state, "ready");
  assert.deepEqual(
    plans.rows.map((r) => r.name),
    ["Mito", "Y"],
  );
  assert.deepEqual(
    plans.rows[0].items.map((i) => i.title),
    ["a", "b"],
  );
  assert.equal(plans.rows[0].items[0].twin.id, "p2");
  assert.equal(plans.rows[1].message, "Plans folder is outside the project");
  const handoffs = listModel(snap(routes), "handoffs");
  assert.deepEqual(
    handoffs.rows[0].items.map((i) => i.title),
    ["h"],
  );
  assert.equal(listModel(snap([]), "plans").message, "No plans yet.");
  assert.equal(listModel(snap([]), "handoffs").message, "No handoffs yet.");
  assert.equal(
    listModel({ data: { error: "no global list" } }, "plans").message,
    "No global list",
  );
  assert.equal(
    listModel({ data: { error: "can't run tuxedo read-only" } }, "handoffs").message,
    "Can't run tuxedo read-only",
  );
  assert.equal(listModel({}, "plans").state, "loading");
  assert.equal(
    listModel({ error: new Error("x") }, "plans").message,
    "The docs helper is not answering.",
  );
});

test("D34 view: a task note maps to a listed file, or shows its path as outside", () => {
  const data = {
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [],
        handoff: null,
        notes: [
          { key: "k1", ...file("n1", "x.md") },
          { key: "k2", outside: true },
          { key: "k3", id: "n1" },
        ],
      },
    ],
  };
  assert.equal(jumpFor({ data }, "k1", "docs/plans/x.md").id, "n1");
  assert.equal(jumpFor({ data }, "k1", "docs/plans/x.md").text, "# x.md\n");
  assert.equal(jumpFor({ data }, "k3", "docs/plans/x.md").text, "# x.md\n");
  assert.deepEqual(jumpFor({ data }, "k2", "~/.ssh/k.md"), {
    outside: true,
    path: "~/.ssh/k.md",
  });
  assert.equal(jumpFor({ data }, "nope", "x"), null);
  assert.equal(jumpFor(null, "x", "x"), null);
});

test("D34 wiring: the snapshot comes from the docs pulse rows and is cached by chunk ids", () => {
  assert.deepEqual(snapshotFrom(undefined), {});
  assert.deepEqual(snapshotFrom([]), {});
  const rows = packDocs({
    at: 9,
    routes: [{ tag: "t", name: "T", route: "r", plans: [], handoff: null }],
  });
  const a = snapshotFrom(rows);
  assert.equal(a.data.routes[0].tag, "t");
  assert.equal(snapshotFrom(rows.map((r) => ({ ...r }))), a);
  const viaFields = rows.map(({ id, text, ...p }) => ({ id, text, fields: p }));
  assert.equal(snapshotFrom(viaFields).data.routes[0].tag, "t");
  const bad = snapshotFrom(rows.slice(0, 0).concat([{ id: "x", text: "nonsense" }]));
  assert.ok(bad.error instanceof Error);
  const err = snapshotFrom(packDocs({ at: 1, error: "no global list" }));
  assert.equal(err.data.error, "no global list");
});

test("D34 wiring: Plans and Handoffs show the reader when the docs add-on is on, the old line otherwise", () => {
  const stub = (tag, props, ...kids) => ({
    tag,
    props: props || {},
    kids: kids.flat(Infinity),
  });
  const docs = {
    hooks: {},
    button: stub,
    icon: () => null,
    snapshot: {},
    copy: () => {},
  };
  for (const view of ["plans", "handoffs"]) {
    const on = plansImpl(() => ({ h: stub, view, docs }));
    assert.equal(typeof on.tag, "function", view);
    assert.equal(on.props.view, view);
    const off = plansImpl(() => ({ h: stub, view, docs: null }));
    assert.equal(off.tag, "div");
    assert.match(text(off), /Empryo/);
  }
  assert.equal(
    plansImpl(() => ({ h: stub, view: "inbox", docs })),
    null,
  );
  assert.equal(
    plansImpl(() => ({ h: stub, view: "todos", docs })),
    null,
  );
});

const fakeHooks = () => {
  const slots = [];
  let at = 0;
  return {
    begin: () => (at = 0),
    useState(init) {
      const k = at++;
      if (!(k in slots)) slots[k] = init;
      return [slots[k], (value) => (slots[k] = value)];
    },
  };
};
const mount = () => {
  const hooks = fakeHooks();
  return (props) => {
    hooks.begin();
    return DocsPanel({
      h,
      hooks,
      button: (p, ...k) => h("button", p, ...k),
      icon: () => null,
      copy() {},
      ...props,
    });
  };
};
const buttons = (tree) => walk(tree).filter((n) => n.tag === "button");
const twoViews = () => ({
  data: {
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [{ ...file("p1", "a.human.md"), twin: null }],
        handoff: file("h1", "h.md"),
      },
    ],
  },
});

test("R8-03: switching to Handoffs does not keep the plan that was open", () => {
  const render = mount();
  const snapshot = twoViews();
  const list = render({ view: "plans", snapshot });
  buttons(list)
    .find((b) => text(b).includes("a"))
    .props.onClick();
  const open = render({ view: "plans", snapshot });
  assert.match(text(open), /Back to plans/);
  const other = render({ view: "handoffs", snapshot });
  assert.doesNotMatch(text(other), /Back to/);
  assert.match(text(other), /h/);
  const again = render({ view: "plans", snapshot });
  assert.match(text(again), /Back to plans/, "each tab keeps its own open file");
  assert.doesNotMatch(text(render({ view: "handoffs", snapshot })), /Back to/);
});

test("R8-03: the panel is keyed by view, and a vanished file falls back to the list", () => {
  const a = docsViewImpl(() => ({ h, view: "plans", snapshot: twoViews() }));
  const b = docsViewImpl(() => ({ h, view: "handoffs", snapshot: twoViews() }));
  assert.notEqual(a.props.key, b.props.key);
  const render = mount();
  const snapshot = twoViews();
  buttons(render({ view: "plans", snapshot }))
    .find((x) => text(x).includes("a"))
    .props.onClick();
  assert.match(text(render({ view: "plans", snapshot })), /Back to plans/);
  const gone = {
    data: { routes: [{ tag: "m", name: "M", route: "r", plans: [], handoff: null }] },
  };
  const after = render({ view: "plans", snapshot: gone });
  assert.doesNotMatch(text(after), /Back to/);
  const changed = twoViews();
  changed.data.routes[0].plans[0].text = "# new body\n";
  assert.match(text(render({ view: "plans", snapshot: changed })), /new body/);
});

test("R8-05: a decode error does not outlive the repaired payload", () => {
  const rows = packDocs({
    at: 3,
    routes: [{ tag: "t", name: "n".repeat(9000), plans: [], handoff: null }],
  });
  const cut = rows.map((r, i) => (i === 0 ? { ...r, p0: r.p0.slice(1) } : r));
  const first = snapshotFrom(cut);
  assert.ok(first.error);
  const fixed = snapshotFrom(rows);
  assert.ok(fixed.data, "repaired rows with the same headers decode");
  const again = snapshotFrom(cut);
  assert.ok(again.error, "damage after a good decode is still caught");
  assert.ok(snapshotFrom(rows).data);
});

test("R9-01 view: an ambiguous or repeated key opens nothing", () => {
  const data = {
    routes: [
      {
        tag: "a",
        name: "A",
        route: "r1",
        plans: [],
        handoff: null,
        notes: [
          { key: "t1", ambiguous: true },
          { key: "t2", ...file("n2", "two.md") },
        ],
      },
      {
        tag: "b",
        name: "B",
        route: "r2",
        plans: [],
        handoff: null,
        notes: [{ key: "t2", ...file("n3", "three.md") }],
      },
    ],
  };
  assert.equal(jumpFor({ data }, "t1", "x.md"), null);
  assert.equal(
    jumpFor({ data }, "t2", "x.md"),
    null,
    "the same key on two routes is ambiguous",
  );
  assert.equal(jumpFor({ data }, "t3", "x.md"), null);
});

test("R8-05: changing a row in place is seen, and so is repairing it in place", () => {
  const rows = packDocs({
    at: 4,
    routes: [{ tag: "t", name: "n".repeat(9000), plans: [], handoff: null }],
  });
  const good = snapshotFrom(rows);
  assert.ok(good.data);
  const keep = rows[1].p0;
  rows[1].p0 = "QUJD" + keep.slice(4);
  assert.ok(snapshotFrom(rows).error, "an in-place change of the same array is caught");
  rows[1].p0 = keep;
  assert.ok(snapshotFrom(rows).data, "repairing it in place clears the error");
  const cut = rows[0].p0;
  rows[0].p0 = cut.slice(1);
  assert.ok(snapshotFrom(rows).error);
  rows[0].p0 = cut;
  assert.ok(snapshotFrom(rows).data);
});

const museSnap = (muse) => ({
  data: {
    muse,
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [
          { ...file("p1", "a.human.md"), twin: { ...file("t1", "a.md"), n: "N1" } },
        ],
        handoff: null,
      },
    ],
  },
});
const openPlan = (render, props) => {
  buttons(render({ view: "plans", ...props }))
    .find((b) => text(b).includes("a"))
    .props.onClick();
  return () => render({ view: "plans", ...props });
};
const museButton = (tree) => buttons(tree).find((b) => text(b) === "Open in Muse");

test("U16: Open in Muse calls the intent with the full file's id, number and token, once per number", async () => {
  const calls = [];
  const render = mount();
  const props = {
    snapshot: museSnap({ token: "TOKEN" }),
    intent: async (...args) => {
      calls.push(args);
      return undefined;
    },
  };
  const again = openPlan(render, props);
  const button = museButton(again());
  assert.ok(button && !button.props.disabled);
  assert.match(text(again()), /write comments into the plan file/);
  await button.props.onClick();
  assert.deepEqual(calls, [["muse-open", { id: "t1", n: "N1", token: "TOKEN" }]]);
  assert.equal(museButton(again()).props.disabled, true);
  await museButton(again()).props.onClick();
  assert.equal(calls.length, 1);
  assert.ok(!text(again()).includes("TOKEN"));
});

test("U16: the button is disabled with the reason when Muse is missing, and with no token or intent", () => {
  const render = mount();
  const intent = async () => {};
  const missing = openPlan(render, {
    snapshot: museSnap({ reason: "Muse is not installed at /x" }),
    intent,
  });
  assert.equal(museButton(missing()).props.disabled, true);
  assert.match(text(missing()), /Muse is not installed at \/x/);
  const none = mount();
  const noIntent = openPlan(none, { snapshot: museSnap({ token: "T" }) });
  assert.equal(museButton(noIntent()).props.disabled, true);
});

test("F2: with no muse in the snapshot there is no Open in Muse button and no wait note", () => {
  const render = mount();
  const again = openPlan(render, {
    snapshot: museSnap(undefined),
    intent: async () => {},
  });
  assert.equal(museButton(again()), undefined);
  assert.ok(!/Muse/.test(text(again())));
});

test("F2: with muse in the snapshot but no token yet the button stays and says to wait", () => {
  const render = mount();
  const again = openPlan(render, { snapshot: museSnap({}), intent: async () => {} });
  assert.equal(museButton(again()).props.disabled, true);
  assert.match(text(again()), /not ready yet/);
});

test("U16: a failing intent shows a plain message and never throws", async () => {
  const render = mount();
  const again = openPlan(render, {
    snapshot: museSnap({ token: "T" }),
    intent: async () => {
      throw new Error("boom");
    },
  });
  await museButton(again()).props.onClick();
  assert.match(text(again()), /Muse did not open/);
});
