import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const value = (name, fallback) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : fallback;

const manifestText = readFileSync(value("--manifest", "mito-home.json"), "utf8");
const manifest = JSON.parse(manifestText);
const bundle = readFileSync(value("--bundle", "mito-home.mjs"), "utf8");

const problems = [];
if ("helper" in manifest) problems.push("public manifest declares a helper");
if (manifestText.includes("127.0.0.1")) problems.push("public manifest has a 127.0.0.1 URL");
for (const name of Object.keys(manifest.vars || {}))
  if (name.startsWith("ED_")) problems.push("public manifest has Ed variable " + name);
for (const word of ["tuxedo", "Muse", "48792"])
  if (bundle.includes(word)) problems.push("public bundle contains " + word);

if (problems.length) {
  for (const problem of problems) console.error("FAIL " + problem);
  process.exit(1);
}
console.log("ok   public build has no add-on trace");
