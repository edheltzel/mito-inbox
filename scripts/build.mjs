import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { bundle } from "./bundle.mjs";

const text = await bundle();
writeFileSync("mito-home.mjs", text);

rmSync("dist/ed", { recursive: true, force: true });
mkdirSync("dist/ed", { recursive: true });
writeFileSync("dist/ed/mito-home.mjs", text);
for (const file of ["manifest.json", "mito-inbox-helper.mjs"])
  copyFileSync("addons/ed/" + file, "dist/ed/" + file);
