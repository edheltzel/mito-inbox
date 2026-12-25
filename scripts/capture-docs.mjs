import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const chrome =
  process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const page = "file://" + resolve("test/capture.html");
const out = "docs/images";
mkdirSync(out, { recursive: true });

const wide = [1280, 800];
const narrow = [345, 760];
const shots = [
  {
    name: "hero",
    query: "v=list",
    size: wide,
    expect: (c) =>
      c.rows >= 6 && c.chips.Tasks === 3 && /Mito working · cache \d+m/.test(c.health),
  },
  { name: "filters", query: "v=chips", size: wide, expect: (c) => c.scope === true },
  {
    name: "reader",
    query: "v=reader",
    size: wide,
    expect: (c) => c.questionFirst === true && c.details === true && c.reply === true,
  },
  {
    name: "archived",
    query: "v=archived&reveal=1",
    size: wide,
    expect: (c) => c.rows === 2 && c.moves === 2,
  },
  {
    name: "bulk",
    query: "v=bulk",
    size: wide,
    expect: (c) => /^3 selected/.test(c.bar || ""),
  },
  {
    name: "narrow-reader",
    query: "v=reader&w=321",
    size: narrow,
    expect: (c) =>
      c.questionFirst === true &&
      c.details === true &&
      c.reply === true &&
      c.detailsVisible === true,
  },
  {
    name: "settings",
    query: "v=settings",
    size: wide,
    expect: (c) => /Action buttons/.test(c.legend || ""),
  },
  {
    name: "settings-mito",
    query: "v=settings&mode=mito",
    size: wide,
    expect: (c) => /Action buttons/.test(c.legend || ""),
  },
  {
    name: "narrow-list",
    query: "v=list&w=321",
    size: narrow,
    expect: (c) => c.rows >= 6,
  },
  {
    name: "narrow-menu",
    query: "v=menu&w=321",
    size: narrow,
    expect: (c) =>
      c.sheet === true &&
      c.sheetLeftSpread <= 1 &&
      c.sheetRightSpread <= 1 &&
      c.projectCountsMatch === true,
  },
];

let failed = false;
for (const theme of ["dark", "light"]) {
  for (const shot of shots) {
    const url = page + "?" + shot.query + "&theme=" + theme;
    const [width, height] = shot.size;
    const profile = mkdtempSync(join(tmpdir(), "inbox-capture-"));
    const base = [
      "--headless",
      "--user-data-dir=" + profile,
      "--allow-file-access-from-files",
      "--hide-scrollbars",
      "--virtual-time-budget=15000",
      "--window-size=" + width + "," + height,
    ];
    const dom = execFileSync(chrome, [...base, "--dump-dom", url], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    });
    const raw = /data-check="([^"]*)"/.exec(dom)?.[1] || "{}";
    if (process.argv.includes("--check"))
      rmSync(profile, { recursive: true, force: true });
    const checks = JSON.parse(raw.replaceAll("&quot;", '"'));
    const ok =
      shot.expect(checks) &&
      checks.overflowX === false &&
      checks.icons >= 30 &&
      checks.overlaps === 0 &&
      checks.clipped === 0 &&
      checks.lowContrast === 0;
    if (!ok) failed = true;
    const file = out + "/" + shot.name + "-" + theme + ".png";
    if (process.argv.includes("--check")) {
      console.log((ok ? "ok   " : "FAIL ") + shot.name + " " + theme);
      continue;
    }
    execFileSync(chrome, [...base, "--screenshot=" + resolve(file), url], {
      stdio: "ignore",
    });
    rmSync(profile, { recursive: true, force: true });
    try {
      execFileSync("optipng", ["-quiet", "-o2", file]);
    } catch {}
    console.log(
      (ok ? "ok   " : "FAIL ") +
        file +
        " " +
        Math.round(statSync(file).size / 1024) +
        " KB " +
        raw.slice(0, 80),
    );
  }
}
process.exit(failed ? 1 : 0);
