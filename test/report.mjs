import { readFileSync } from "node:fs";

const html = readFileSync(process.argv[2], "utf8");
const match = html.match(/<pre id="result">([^<]*)<\/pre>/);
if (!match || !match[1]) {
  console.error("No result: the suite did not finish. Check Chrome and test/vendor.");
  process.exit(1);
}
const text = match[1]
  .replaceAll("&quot;", '"')
  .replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">")
  .replaceAll("&amp;", "&");
const results = JSON.parse(text);
let failed = 0;
for (const [id, { ok, detail }] of Object.entries(results)) {
  if (!ok) failed++;
  console.log((ok ? "PASS " : "FAIL ") + id + "  " + detail);
}
console.log(failed ? failed + " failed" : "all " + Object.keys(results).length + " passed");
process.exit(failed ? 1 : 0);
