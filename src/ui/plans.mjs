import { docsView } from "../ed.mjs";

const LINES = {
  plans: "Empryo keeps plans in each chat's Plan panel. Open the chat to see its plan.",
  handoffs: "Empryo has no handoff list.",
};

export function plansImpl(ctx) {
  const { h, view, docs } = ctx();
  if (docs && docsView && LINES[view]) return docsView(() => ({ ...docs, h, view }));
  return LINES[view]
    ? h(
        "div",
        { className: view + "View" },
        h("p", { className: "later planLine", role: "status" }, LINES[view]),
      )
    : null;
}
