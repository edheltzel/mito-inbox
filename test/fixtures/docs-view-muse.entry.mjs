import { h, render } from "preact";
import * as hooks from "preact/hooks";
import { docsViewImpl, useDocsSelections } from "docs-view";

const twin = (id, n) => ({
  id,
  name: id + ".md",
  where: "docs/plans/" + id + ".md",
  text: "# " + id + "\n",
  n,
});
const make = (nA, onlyB) => ({
  data: {
    muse: { token: "TOKEN" },
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [
          ...(onlyB
            ? []
            : [
                {
                  id: "pA",
                  name: "A.human.md",
                  where: "docs/plans/A.human.md",
                  text: "# A\n",
                  twin: twin("tA", nA),
                },
              ]),
          {
            id: "pB",
            name: "B.human.md",
            where: "docs/plans/B.human.md",
            text: "# B\n",
            twin: twin("tB", "NB"),
          },
        ],
      },
    ],
  },
});
const calls = [];
const refuse = new Set(["NR1"]);
let docsStore;
function Parent({ data, view }) {
  const docs = useDocsSelections(hooks);
  docsStore = docs;
  return docsViewImpl(() => ({
    h,
    hooks,
    view,
    snapshot: data,
    spent: docs.spent,
    copy() {},
    icon: () => null,
    button: (p, ...k) => h("button", p, ...k),
    selection: docs.get(view),
    select: (v) => docs.set(view, v),
    intent: async (...a) => {
      calls.push(a[1].n);
      return { ok: !refuse.has(a[1].n) };
    },
  }));
}
const root = document.getElementById("app");
const tick = () => new Promise((r) => setTimeout(r, 20));
const show = (data, view = "plans") => {
  render(h(Parent, { data, view }), root);
  return tick();
};
const find = (label) =>
  [...root.querySelectorAll("button")].find((x) => x.textContent.trim() === label);
const click = async (label) => {
  const b = find(label);
  if (!b) throw new Error("no button " + label);
  b.click();
  await tick();
};
const log = [];
const state = (name) =>
  log.push([name, { disabled: find("Open in Muse").disabled, calls: [...calls] }]);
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
  await show(make("NA1"), "handoffs");
  await show(make("NA1"), "plans");
  state("after tab round trip");
  await show(make("NA2"));
  state("fresh number");
  const size = () =>
    docsStore.spent && docsStore.spent.size ? docsStore.spent.size() : -1;
  for (let i = 0; i < 30; i++) {
    await show(make("NX" + i));
    find("Open in Muse").click();
    await tick();
  }
  await show(make("NFRESH"));
  log.push(["after many snapshots", { size: size() }]);
  await show(make("NFRESH", true));
  log.push(["after A removed", { size: size() }]);
  const open = async () => {
    if (!find("Open in Muse")) {
      await click("A");
      await click("Full plan");
    }
  };
  const count = (n) => calls.filter((c) => c === n).length;
  const cycle = async (name, n) => {
    await show(make(n));
    await open();
    find("Open in Muse").click();
    await tick();
    await show(make(n, true));
    await show(make(n));
    await open();
    log.push([name, { disabled: find("Open in Muse").disabled, sent: count(n) }]);
  };
  await cycle("refused then restored", "NR1");
  await cycle("pressed then restored", "NS1");
  const doneSize = () => (docsStore.spent.doneSize ? docsStore.spent.doneSize() : -1);
  for (let i = 0; i < 70; i++) {
    await show(make("NC" + i));
    await open();
    find("Open in Muse").click();
    await tick();
  }
  log.push([
    "record cap",
    { within: doneSize() > 0 && doneSize() <= 64, oldest: docsStore.spent.has("tA:NC0") },
  ]);
} catch (error) {
  log.push(["error", String(error && error.message)]);
}
document.getElementById("result").textContent = JSON.stringify(log);
