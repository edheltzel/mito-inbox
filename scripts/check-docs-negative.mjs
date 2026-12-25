import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(".");
const cases = [
  {
    name: "delete the evidence row",
    file: "docs/features.md",
    change: (t) => t.replace(/^\| EV-1 \|.*\n/m, ""),
    expect: "does not name export:src/evidence.mjs#evidenceFor",
  },
  {
    name: "delete the reply row",
    file: "docs/features.md",
    change: (t) => t.replace(/^\| RD-2 \|.*\n/m, ""),
    expect: "does not name intent:reply",
  },
  {
    name: "add an unused export",
    file: "src/util.mjs",
    change: (t) => t + "\nexport function unlistedHelper() {}\n",
    expect: "does not name export:src/util.mjs#unlistedHelper",
  },
  {
    name: "add a button with a new name",
    file: "mito-home.mjs",
    change: (t) =>
      t.replace(
        '"Refresh now")',
        '"Refresh now"), button({ onClick: () => {} }, "Export everything")',
      ),
    expect: "does not name control:Export everything",
  },
  {
    name: "cite a missing test id",
    file: "docs/features.md",
    change: (t) => t.replace("| Y08 |", "| Z99 |"),
    expect: "cites missing test Z99",
  },
  {
    name: "add an action to the Thread actions menu",
    file: "src/ui/reader.mjs",
    rebuild: true,
    change: (t) =>
      t.replace(
        'button({ onClick: () => triage("Muted") }, icon("bell-off"), "Mute"),',
        'button({ onClick: () => triage("Muted") }, icon("bell-off"), "Mute"), button({ onClick: () => triage("Snoozed", Date.now() + 3600000) }, icon("clock"), "Snooze one hour"),',
      ),
    expect: "does not name control:Snooze one hour",
  },
  {
    name: "add a single-quoted shortcut",
    file: "src/keyboard.mjs",
    rebuild: true,
    change: (t) =>
      t.replace(
        '} else if (key === "x") {',
        "} else if (key === 'a' || key === \"x\") {",
      ),
    expect: "does not name key:a",
  },
  {
    name: "add a button in src without rebuilding",
    file: "src/ui/settings.mjs",
    change: (t) =>
      t.replace(
        '"Refresh now"),',
        '"Refresh now"), button({ onClick: () => {} }, "Reload workspace"),',
      ),
    expect: "mito-home.mjs is older than src/",
  },
  {
    name: "blank a feature's name and description",
    file: "docs/features.md",
    change: (t) => t.replace(/^\| ST-4 \| [^|]+ \| [^|]+ \|/m, "| ST-4 |  |  |"),
    expect: "ST-4 has no feature name",
  },
  {
    name: "compare a row's key property in the keyboard handler",
    file: "src/keyboard.mjs",
    rebuild: true,
    pass: true,
    change: (t) =>
      t.replace(
        "(r) => !r.receipt && r.key === e.target.dataset?.key,",
        '(r) => !r.receipt && r.key !== "archived-row" && r.key === e.target.dataset?.key,',
      ),
    expect: "ok",
  },
  {
    name: "check out the bundle with CRLF line endings",
    file: "mito-home.mjs",
    pass: true,
    change: (t) => t.replace(/\n/g, "\r\n"),
    expect: "ok",
  },
  {
    name: "add one newline at the end of the bundle",
    file: "mito-home.mjs",
    pass: true,
    change: (t) => t + "\n",
    expect: "ok",
  },
  {
    name: "drop the Show project control from its feature",
    file: "docs/features.md",
    change: (t) => t.replace(" `control:Show project`", ""),
    expect: "does not name control:Show project",
  },
];
const tracked = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard"],
  {
    encoding: "utf8",
  },
)
  .split("\n")
  .filter(Boolean);
let failed = false;
const results = await Promise.all(
  cases.map(async (c) => {
    const dir = mkdtempSync(join(tmpdir(), "features-negative-"));
    for (const file of tracked)
      cpSync(join(root, file), join(dir, file), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    symlinkSync(join(root, "test", "vendor"), join(dir, "test", "vendor"));
    symlinkSync(join(root, "test", "out"), join(dir, "test", "out"));
    const path = join(dir, c.file);
    const before = readFileSync(path, "utf8");
    const after = c.change(before);
    if (after === before) return { c, ok: false, why: "the change did not apply" };
    writeFileSync(path, after);
    if (c.rebuild) execFileSync("node", ["scripts/build.mjs"], { cwd: dir });
    const started = Date.now();
    const run = spawnSync("node", ["scripts/check-docs.mjs"], {
      cwd: dir,
      encoding: "utf8",
    });
    const ms = Date.now() - started;
    rmSync(dir, { recursive: true, force: true });
    const out = run.stdout + run.stderr;
    return {
      c,
      ms,
      status: run.status,
      signal: run.signal,
      out,
      ok: c.pass ? run.status === 0 : run.status === 1 && out.includes(c.expect),
      why: c.pass
        ? run.status === 0
          ? "check still passes"
          : "check failed: " +
            out
              .trim()
              .split("\n")
              .find((l) => l.startsWith("FAIL"))
        : run.status === 1
          ? out.includes(c.expect)
            ? c.expect
            : "failed for another reason: " + out.trim().split("\n")[0]
          : "check passed",
    };
  }),
);
for (const { c, ok, why, ms, status, signal, out } of results) {
  if (!ok) failed = true;
  console.log(
    (ok ? "ok   " : "FAIL ") +
      c.name +
      ": " +
      why +
      (ms === undefined ? "" : " (" + ms + " ms)"),
  );
  if (!ok && out !== undefined) {
    console.log(
      "     exit " +
        status +
        (signal ? ", signal " + signal : "") +
        " after " +
        ms +
        " ms; check output:",
    );
    for (const line of out.trim().split("\n").slice(-30)) console.log("     | " + line);
  }
}
process.exit(failed ? 1 : 0);
