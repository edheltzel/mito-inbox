import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "./bundle.mjs";

const HELPER_FILE = "mito-inbox-helper.mjs";

export async function stageEd(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mito-home.mjs"), await bundle({ ed: true }));
  for (const file of ["manifest.json", HELPER_FILE])
    copyFileSync(join("addons/ed", file), join(dir, file));
}

if (process.argv[1]?.endsWith("stage-ed.mjs") && process.argv[2])
  await stageEd(process.argv[2]);
