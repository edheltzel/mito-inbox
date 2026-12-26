import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "./bundle.mjs";
import { replaceFiles } from "./replace-files.mjs";

const HELPER_FILE = "mito-inbox-helper.mjs";
const OWNED = { dist: ["dist"], test: ["test", "out"] };

export async function stageEd(dir) {
  const bundleText = await bundle({ ed: true });
  const manifest = readFileSync(join("addons/ed", "manifest.json"), "utf8");
  const helper = readFileSync(join("addons/ed", HELPER_FILE), "utf8");
  const build = createHash("sha256")
    .update(bundleText + "\0" + manifest + "\0" + helper)
    .digest("hex")
    .slice(0, 16);
  replaceFiles(dir, [
    ["mito-home.mjs", bundleText + "\n// mito-ed-build: " + build + "\n"],
    ["manifest.json", JSON.stringify({ ...JSON.parse(manifest), build }, null, 2) + "\n"],
    [HELPER_FILE, helper + "\n// mito-ed-build: " + build + "\n"],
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
