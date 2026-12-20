import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

const dir = value("--dir") || join(homedir(), ".empryo", "morphs");
mkdirSync(dir, { recursive: true });
copyFileSync("mito-home.mjs", join(dir, "mito-home.mjs"));

const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
if (flag("--mito-mode"))
  for (const name of ["BOARD_NOTES", "RECEIPTS", "RULES"])
    manifest.vars[name].default = "on";
writeFileSync(join(dir, "mito-home.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("installed to " + dir + (flag("--mito-mode") ? " with Mito mode on" : ""));
