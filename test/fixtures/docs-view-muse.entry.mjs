import { h, render } from "preact";
import * as hooks from "preact/hooks";
import { docsViewImpl, useDocsSelections } from "docs-view";

const twin = (id, n) => ({ id, name: id + ".md", where: "docs/plans/" + id + ".md", text: "# " + id + "\n", n });
const make = (nA) => ({
  data: {
    muse: { token: "TOKEN" },
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [
          { id: "pA", name: "A.human.md", where: "docs/plans/A.human.md", text: "# A\n", twin: twin("tA", nA) },
          { id: "pB", name: "B.human.md", where: "docs/plans/B.human.md", text: "# B\n", twin: twin("tB", "NB") },
        ],
      },
    ],
  },
});
const calls = [];
function Parent({ data }) {
  const docs = useDocsSelections(hooks);
  return docsViewImpl(() => ({
    h,
    hooks,
    view: "plans",
    snapshot: data,
    copy() {},
    icon: () => null,
    button: (p, ...k) => h("button", p, ...k),
    selection: docs.get("plans"),
    select: (v) => docs.set("plans", v),
    intent: async (...a) => {
      calls.push(a[1].n);
      return { ok: true };
    },
  }));
}
const root = document.getElementById("app");
const tick = () => new Promise((r) => setTimeout(r, 20));
const show = (data) => {
  render(h(Parent, { data }), root);
  return tick();
};
const find = (label) => [...root.querySelectorAll("button")].find((x) => x.textContent.trim() === label);
const click = async (label) => {
  const b = find(label);
  if (!b) throw new Error("no button " + label);
  b.click();
  await tick();
};
const log = [];
const state = (name) => log.push([name, { disabled: find("Open in Muse").disabled, calls: [...calls] }]);
try {
  await show(make("NA1"));
  await click("A");
  await click("Full plan");
  await click("Open in Muse");
  state("after A");
  await click("Back to plans");
  await click("B");
  await click("Full plan");
  await click("Open in Muse");
  state("after B");
  await click("Back to plans");
  await click("A");
  await click("Full plan");
  state("back on A");
  find("Open in Muse").click();
  await tick();
  state("A pressed again");
  await show(make("NA2"));
  state("fresh number");
} catch (error) {
  log.push(["error", String(error && error.message)]);
}
document.getElementById("result").textContent = JSON.stringify(log);
