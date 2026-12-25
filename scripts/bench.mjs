import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")),
);
const chrome =
  process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = new URL("../test/", import.meta.url).pathname;
execFileSync("sh", [dir + "setup.sh"], { stdio: "inherit" });
mkdirSync(dir + "out", { recursive: true });
writeFileSync(
  dir + "out/base-2.0.1.mjs",
  execFileSync("git", ["show", "v2.0.1:mito-home.mjs"], { encoding: "utf8" }),
);
const query = new URLSearchParams({
  bundle: args.bundle || "current",
  l: args.read || "100",
  n: args.trials || "100",
  ...(args.case ? { case: args.case } : {}),
});
const html = execFileSync(
  chrome,
  [
    "--headless",
    "--allow-file-access-from-files",
    "--virtual-time-budget=" + 20000000,
    "--window-size=1300,900",
    "--dump-dom",
    "file://" + dir + "bench.html?" + query,
  ],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
);
const match = html.match(/<pre id="result">([^<]*)<\/pre>/);
if (!match || !match[1]) {
  console.error("No result: the bench did not finish.");
  process.exit(1);
}
const result = JSON.parse(match[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
const file = dir + "out/bench-" + result.bundle + "-" + result.read + "ms.json";
writeFileSync(file, JSON.stringify(result, null, 2));
const ms = (v) => (v == null ? "-" : v.toLocaleString("en-US") + " ms");
console.log(
  "Bundle " +
    result.bundle +
    ", " +
    result.read +
    " ms read, " +
    result.trials +
    " trials",
);
for (const [name, c] of Object.entries(result.cases))
  console.log(
    name.padEnd(34) +
      ms(c.median).padStart(10) +
      ms(c.p95).padStart(10) +
      ms(c.worst).padStart(10) +
      ("  missed " + c.missed + ", invalid " + c.invalid),
  );
console.log("Saved " + file);
JSON.parse(readFileSync(file, "utf8"));
