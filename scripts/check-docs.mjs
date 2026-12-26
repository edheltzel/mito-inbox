import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderedControls, staticInventory, VIEWS } from "../test/feature-inventory.mjs";
import { bundle } from "./bundle.mjs";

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

const features = readFileSync("docs/features.md", "utf8");
const claimed = new Map();
const ids = new Set();
const testIds = new Set(
  ["test/suite.html", "test/clean.html"].flatMap((file) =>
    Array.from(readFileSync(file, "utf8").matchAll(/async (\w+)\(\) \{/g), (m) => m[1]),
  ),
);
const views = new Set(VIEWS.map(([query]) => query));
let rows = 0;
for (const line of features.split("\n")) {
  const cells = line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length !== 7 || cells[0] === "ID" || /^-+$/.test(cells[0])) continue;
  rows++;
  const [id, name, what, , , covers, tests] = cells;
  if (!/^[A-Z]{2}-\d+$/.test(id))
    fail("docs/features.md has a row without a feature id: " + line.slice(0, 60));
  if (!name || name === "-") fail("docs/features.md " + id + " has no feature name");
  if (!what || what === "-" || what.split(/\s+/).length < 4)
    fail("docs/features.md " + id + " does not say what it does");
  if (ids.has(id)) fail("docs/features.md repeats feature " + id);
  ids.add(id);
  const items = Array.from(covers.matchAll(/`([^`]+)`/g), (m) =>
    m[1].replaceAll("\\|", "|"),
  );
  if (!items.length) fail("docs/features.md " + id + " covers nothing");
  for (const item of items) claimed.set(item, id);
  const cited = tests.split(/,\s*/).filter(Boolean);
  if (!cited.length) fail("docs/features.md " + id + " cites no test");
  for (const test of cited) {
    const known = test.startsWith("capture:")
      ? views.has(test.slice(8))
      : testIds.has(test);
    if (!known) fail("docs/features.md " + id + " cites missing test " + test);
  }
}
const internal = features.split("## Internal")[1] || "";
for (const m of internal.matchAll(/^- `([^`]+)`: \S/gm)) claimed.set(m[1], "internal");
const lines = (text) => text.replace(/\r\n?/g, "\n").trimEnd();
if (lines(readFileSync("mito-home.mjs", "utf8")) !== lines(await bundle()))
  fail("mito-home.mjs is older than src/; run npm run build");
execFileSync("sh", ["test/setup.sh"], { stdio: "inherit" });
const inventory = new Set([...staticInventory("."), ...(await renderedControls("."))]);
for (const item of inventory)
  if (!claimed.has(item)) fail("docs/features.md does not name " + item);
for (const [item, id] of claimed)
  if (!inventory.has(item))
    fail(
      "docs/features.md " + id + " names " + item + ", which the product no longer has",
    );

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
      " variables, " +
      rows +
      " features covering " +
      inventory.size +
      " inventory items",
  );
process.exit(failed ? 1 : 0);
