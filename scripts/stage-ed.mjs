import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "./bundle.mjs";

export async function stageEd(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mito-home.mjs"), await bundle({ ed: true }));
  for (const file of ["manifest.json", "mito-inbox-helper.mjs"])
    copyFileSync(join("addons/ed", file), join(dir, file));
}
