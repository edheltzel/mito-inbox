import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
const docs = [
  "README.md",
  "MIGRATING.md",
  "CHANGELOG.md",
  ...readdirSync("docs")
    .filter((f) => f.endsWith(".md"))
    .map((f) => join("docs", f)),
];
let failed = false;
const fail = (message) => {
  console.log("FAIL " + message);
  failed = true;
};

const config = readFileSync("docs/configuration.md", "utf8");
for (const name of Object.keys(manifest.vars || {}))
  if (!config.includes("`" + name + "`"))
    fail("docs/configuration.md does not document " + name);

for (const file of docs) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1].split("#")[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    if (!existsSync(join(dirname(file), target)))
      fail(file + " links to missing " + target);
  }
}
if (!failed)
  console.log(
    "ok   " +
      docs.length +
      " documents, " +
      Object.keys(manifest.vars || {}).length +
      " variables",
  );
process.exit(failed ? 1 : 0);
