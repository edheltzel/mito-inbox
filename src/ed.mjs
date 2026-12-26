const ADDONS = ["todo", "docs", "muse"];

const INSTALLED = "@@MITO_ED_ADDONS@@";

export function addonsFrom() {
  if (INSTALLED.startsWith("@@")) return null;
  const names = INSTALLED.split(",");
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
