export const DEFAULT_AGENT = "Mito";
function addonsFrom(value) {
  const text = String(value ?? "").trim();
  if (!text || text === "public") return null;
  if (text === "none") return [];
  return text.split(",").filter((name) => /^[a-z]+$/.test(name));
}
export function configFrom(vars) {
  if (vars === undefined || vars === null)
    return {
      agent: DEFAULT_AGENT,
      boardNotes: true,
      receipts: true,
      rules: true,
      addons: null,
      provided: false,
    };
  const v = vars;
  const on = (key) => /^(on|true|yes|1)$/i.test(String(v[key] ?? "").trim());
  return {
    agent: String(v.AGENT_NAME ?? "").trim() || DEFAULT_AGENT,
    boardNotes: on("BOARD_NOTES"),
    receipts: on("RECEIPTS"),
    rules: on("RULES"),
    addons: addonsFrom(v.ED_ADDONS),
    provided: true,
  };
}
