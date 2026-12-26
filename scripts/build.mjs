import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "./bundle.mjs";
import { replaceFiles } from "./replace-files.mjs";
import { stageOwned } from "./stage-ed.mjs";

replaceFiles(join(dirname(fileURLToPath(import.meta.url)), ".."), [
  ["mito-home.mjs", await bundle()],
]);
await stageOwned("dist");
