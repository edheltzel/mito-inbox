import { readFileSync } from "node:fs";
import { transform } from "esbuild";
import { inputsOf } from "./bundle.mjs";

// Threat model: this guard catches add-on code leaking into the public build by accident.
// It is not a defence against an author who hides it on purpose. The structural check on
// the build inputs is the real guard; the string scan is a second net.

const args = process.argv.slice(2);
const value = (name, fallback) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : fallback;

const manifestText = readFileSync(value("--manifest", "mito-home.json"), "utf8");
const manifest = JSON.parse(manifestText);
const bundle = readFileSync(value("--bundle", "mito-home.mjs"), "utf8");
const folded = (
  await transform(bundle, { minifySyntax: true, charset: "utf8", format: "esm" })
).code;
const inputs = args.includes("--inputs")
  ? JSON.parse(readFileSync(value("--inputs"), "utf8"))
  : await inputsOf({ ed: false });

const LOCAL =
  /^(localhost|0\.0\.0\.0|127\.\d+(\.\d+){0,2}|\[?::1?\]?|\[?::ffff:[^\]]*\]?)$/i;
const strings = (node) =>
  typeof node === "string"
    ? [node]
    : node && typeof node === "object"
      ? Object.values(node).flatMap(strings)
      : [];

const problems = [];
if ("helper" in manifest) problems.push("public manifest declares a helper");
for (const text of strings(manifest)) {
  for (const url of text.match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi) || []) {
    let host = "";
    try {
      host = new URL(url).hostname.replace(/\.$/, "");
    } catch {
      problems.push("public manifest has a URL that cannot be parsed: " + url);
    }
    if (LOCAL.test(host)) problems.push("public manifest has a local URL " + url);
  }
}
if (manifestText.includes("127.0.0.1"))
  problems.push("public manifest has a 127.0.0.1 URL");
for (const name of Object.keys(manifest.vars || {}))
  if (name.toUpperCase().startsWith("ED_"))
    problems.push("public manifest has Ed variable " + name);
if ("build" in manifest) problems.push("public manifest has an Ed build field");
for (const file of inputs)
  if (file === "src/ed.mjs" || file.startsWith("addons/"))
    problems.push("public build includes " + file);
if (!inputs.includes("src/ed-off.mjs"))
  problems.push("public build does not use src/ed-off.mjs");
for (const [label, text] of [
  ["bundle", bundle],
  ["folded bundle", folded],
]) {
  for (const word of ["tuxedo", "Muse", "48792"])
    if (text.includes(word)) problems.push("public " + label + " contains " + word);
  if (/ed_addons/i.test(text)) problems.push("public " + label + " contains ED_ADDONS");
  if (text.includes("@@MITO_ED_"))
    problems.push("public " + label + " contains an Ed install marker");
  if (text.includes("mito-ed-build"))
    problems.push("public " + label + " contains the Ed build marker");
  if (/--ed\b|--with\b/.test(text))
    problems.push("public " + label + " contains the --ed or --with install flags");
}

if (problems.length) {
  for (const problem of [...new Set(problems)]) console.error("FAIL " + problem);
  process.exit(1);
}
console.log("ok   public build has no add-on trace");
