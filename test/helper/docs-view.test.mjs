import { test } from "node:test";
import assert from "node:assert/strict";
import {
  renderMarkdown,
  statusOf,
  describeDocs,
  readMessage,
  outsideNote,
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
