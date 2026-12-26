import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "./bundle.mjs";
import { replaceFiles } from "./replace-files.mjs";

const HELPER_FILE = "mito-inbox-helper.mjs";
const OWNED = { dist: ["dist"], test: ["test", "out"] };

export async function stageEd(dir) {
  replaceFiles(dir, [
    ["mito-home.mjs", await bundle({ ed: true })],
    ...["manifest.json", HELPER_FILE].map((file) => [
      file,
      readFileSync(join("addons/ed", file)),
    ]),
  ]);
}

export async function stageOwned(
  name,
  { root = join(dirname(fileURLToPath(import.meta.url)), "..") } = {},
) {
  if (!OWNED[name])
    throw new Error("stage-ed stages only: " + Object.keys(OWNED).join(", "));
  const repo = realpathSync.native(root);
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
    if (!realpathSync.native(at).startsWith(repo + sep))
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
