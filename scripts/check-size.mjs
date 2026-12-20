import { readFileSync } from "node:fs";

const limit = 16384;
const manifest = JSON.parse(readFileSync("mito-home.json", "utf8"));
const sizes = [];
const walk = (value, path) => {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "css" && typeof child === "string")
      sizes.push([path + ".css", child.length]);
    else walk(child, path + "." + key);
  }
};
walk(manifest, "manifest");
let failed = false;
for (const [path, size] of sizes) {
  console.log((size > limit ? "FAIL " : "ok   ") + path + " " + size + " of " + limit);
  if (size > limit) failed = true;
}
process.exit(failed ? 1 : 0);
