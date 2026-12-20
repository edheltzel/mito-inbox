import { mkdtempSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failed = false;
const expect = (label, ok) => {
  console.log((ok ? "ok   " : "FAIL ") + label);
  if (!ok) failed = true;
};
for (const [mode, expected] of [
  [[], "off"],
  [["--mito-mode"], "on"],
]) {
  const dir = mkdtempSync(join(tmpdir(), "mito-install-"));
  execFileSync("node", ["scripts/install.mjs", "--dir", dir, ...mode], {
    stdio: "ignore",
  });
  const manifest = JSON.parse(readFileSync(join(dir, "mito-home.json"), "utf8"));
  const bundle =
    readFileSync(join(dir, "mito-home.mjs"), "utf8") ===
    readFileSync("mito-home.mjs", "utf8");
  const defaults = ["BOARD_NOTES", "RECEIPTS", "RULES"].map(
    (k) => manifest.vars[k].default,
  );
  expect("install " + (mode[0] || "default") + ": bundle copied", bundle);
  expect(
    "install " + (mode[0] || "default") + ": defaults " + expected,
    defaults.every((v) => v === expected),
  );
}
process.exit(failed ? 1 : 0);
