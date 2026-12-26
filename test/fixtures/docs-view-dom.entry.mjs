import { h, render } from "preact";
import * as hooks from "preact/hooks";
import { docsViewImpl, useDocsSelections } from "docs-view";

const file = (id, name, text) => ({ id, name, where: "docs/plans/" + name, text });
const snapshot = {
  data: {
    routes: [
      {
        tag: "m",
        name: "M",
        route: "r",
        plans: [
          { ...file("pA", "A.human.md", "# Plan A\n"), twin: null },
          { ...file("pB", "B.human.md", "# Plan B\n"), twin: null },
        ],
        handoff: file("hB", "B.md", "# Handoff B\n"),
      },
    ],
  },
};

function Parent({ view, data }) {
  const docs = useDocsSelections(hooks);
  return docsViewImpl(() => ({
    h,
    hooks,
    view,
    snapshot: data,
    copy() {},
    icon: () => null,
    button: (p, ...k) => h("button", p, ...k),
    selection: docs.get(view),
    select: (v) => docs.set(view, v),
  }));
}

const root = document.getElementById("app");
const tick = () => new Promise((r) => setTimeout(r, 20));
const show = (view, data = snapshot) => {
  render(h(Parent, { view, data }), root);
  return tick();
};
const body = () => root.innerText.replace(/\s+/g, " ").trim();
const click = async (label) => {
  const b = [...root.querySelectorAll("button")].find(
    (x) => x.textContent.trim() === label,
  );
  if (!b) throw new Error("no button " + label + " in " + body());
  b.click();
  await tick();
};
const log = [];
try {
  await show("plans");
  await click("A");
  log.push(["plans open A", body()]);
  await show("handoffs");
  log.push(["handoffs list", body()]);
  await click("B");
  log.push(["handoffs open B", body()]);
  await show("plans");
  log.push(["back on plans", body()]);
  await show("handoffs");
  log.push(["back on handoffs", body()]);
  const changed = JSON.parse(JSON.stringify(snapshot));
  changed.data.routes[0].plans[0].text = "# Plan A updated\n";
  await show("plans", changed);
  log.push(["plans after update", body()]);
  const gone = JSON.parse(JSON.stringify(snapshot));
  gone.data.routes[0].plans = [gone.data.routes[0].plans[1]];
  await show("plans", gone);
  log.push(["plans after removal", body()]);
} catch (error) {
  log.push(["error", String(error && error.message)]);
}
document.getElementById("result").textContent = JSON.stringify(log);
