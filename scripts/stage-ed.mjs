import { copyFileSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "./bundle.mjs";

const HELPER_FILE = "mito-inbox-helper.mjs";
const OWNED = { dist: ["dist"], test: ["test", "out"] };

export async function stageEd(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mito-home.mjs"), await bundle({ ed: true }));
  for (const file of ["manifest.json", HELPER_FILE])
    copyFileSync(join("addons/ed", file), join(dir, file));
}

export async function stageOwned(
  name,
  { root = join(dirname(fileURLToPath(import.meta.url)), "..") } = {},
) {
  if (!OWNED[name])
    throw new Error("stage-ed stages only: " + Object.keys(OWNED).join(", "));
  const repo = realpathSync(root);
  let at = repo;
  for (const part of [...OWNED[name], "ed"]) {
    at = join(at, part);
    let info = null;
    try {
      info = lstatSync(at);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!info) break;
    if (info.isSymbolicLink())
      throw new Error(
        at + " is a symlink; staging writes only to real folders inside the repo",
      );
    if (!realpathSync(at).startsWith(repo + sep))
      throw new Error(at + " is outside the repo");
  }
  await stageEd(join(repo, ...OWNED[name], "ed"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await stageOwned(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
