import { addonsFrom } from "./ed.mjs";
export const DEFAULT_AGENT = "Mito";
export function configFrom(vars) {
  if (vars === undefined || vars === null)
    return {
      agent: DEFAULT_AGENT,
      boardNotes: true,
      receipts: true,
      rules: true,
      addons: addonsFrom(),
      provided: false,
    };
  const v = vars;
  const on = (key) => /^(on|true|yes|1)$/i.test(String(v[key] ?? "").trim());
  return {
    agent: String(v.AGENT_NAME ?? "").trim() || DEFAULT_AGENT,
    boardNotes: on("BOARD_NOTES"),
    receipts: on("RECEIPTS"),
    rules: on("RULES"),
    addons: addonsFrom(),
    provided: true,
  };
}
