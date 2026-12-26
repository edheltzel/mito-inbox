const ADDONS = ["todo", "docs", "muse"];

const INSTALLED = "@@MITO_ED_ADDONS@@";
const MITO_MODE = "@@MITO_ED_MITO_MODE@@";

export function addonsFrom() {
  if (INSTALLED.startsWith("@@")) return null;
  const names = INSTALLED.split(",");
  return ADDONS.filter((name) => names.includes(name));
}

export function addonsSection(h, cfg) {
  if (!cfg.addons) return null;
  const names = cfg.addons.join(",");
  const command =
    "node scripts/install.mjs --ed" +
    (MITO_MODE === "on" ? " --mito-mode" : "") +
    " --with " +
    (names || "todo,docs,muse");
  return h(
    "fieldset",
    null,
    h("legend", null, "Add-ons"),
    h("p", null, "Add-ons on: " + (cfg.addons.join(", ") || "none")),
    h(
      "p",
      null,
      "Change them by installing again: " +
        command +
        (names ? " (add or drop names to change them)." : " (the names you want)."),
    ),
  );
}
