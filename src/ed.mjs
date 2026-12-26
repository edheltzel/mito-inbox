const ADDONS = ["todo", "docs", "muse"];

export function addonsFrom(vars) {
  const text = String(vars.ED_ADDONS ?? "").trim();
  if (!text || text === "public") return null;
  const names = text.split(",").map((name) => name.trim());
  return ADDONS.filter((name) => names.includes(name));
}

export function addonsSection(h, cfg) {
  return (
    cfg.addons &&
    h(
      "fieldset",
      null,
      h("legend", null, "Add-ons"),
      h("p", null, "Add-ons on: " + (cfg.addons.join(", ") || "none")),
      h(
        "p",
        null,
        "Change them by installing again: node scripts/install.mjs --ed --with todo,docs,muse (the names you want).",
      ),
    )
  );
}
