import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const stage = join("release", "mito-inbox-" + version);
rmSync("release", { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const file of [
  "mito-home.mjs",
  "mito-home.json",
  "LICENSE",
  "README.md",
  "MIGRATING.md",
  "CHANGELOG.md",
])
  copyFileSync(file, join(stage, file));
cpSync("docs", join(stage, "docs"), { recursive: true });
execFileSync("zip", ["-qr", "../mito-inbox-" + version + ".zip", "."], { cwd: stage });
console.log("release/mito-inbox-" + version + ".zip");
