import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

const root = new URL("../../", import.meta.url).pathname;
const chrome =
  process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const vendor = join(root, "test/vendor");
const ready =
  existsSync(chrome) &&
  existsSync(join(vendor, "preact.module.js")) &&
  existsSync(join(vendor, "hooks.module.js"));

const unescape = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

async function runEntry(entryName) {
  const dir = mkdtempSync(join(tmpdir(), "mito-docs-dom-"));
  const profile = mkdtempSync(join(tmpdir(), "mito-docs-chrome-"));
  try {
    await build({
      entryPoints: [join(root, "test/fixtures", entryName)],
      bundle: true,
      format: "esm",
      outfile: join(dir, "out.js"),
      alias: {
        preact: join(vendor, "preact.module.js"),
        "preact/hooks": join(vendor, "hooks.module.js"),
        "docs-view": join(root, "addons/ed/docs-view.mjs"),
      },
      logLevel: "error",
    });
    writeFileSync(
      join(dir, "page.html"),
      '<!doctype html><meta charset="utf-8"><div id="app"></div><pre id="result"></pre><script type="module" src="out.js"></script>',
    );
    const run = spawnSync(
      chrome,
      [
        "--headless",
        "--user-data-dir=" + profile,
        "--allow-file-access-from-files",
        "--virtual-time-budget=20000",
        "--dump-dom",
        "file://" + join(dir, "page.html"),
      ],
      { encoding: "utf8", timeout: 60000 },
    );
    const found = /<pre id="result">([\s\S]*?)<\/pre>/.exec(run.stdout || "");
    assert.ok(found && found[1], "no result: " + (run.stdout || "").slice(0, 300));
    return Object.fromEntries(JSON.parse(unescape(found[1])));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(profile, { recursive: true, force: true });
  }
}

test(
  "F8: a spent Muse number stays disabled across plan A, B, A and a fresh number enables it",
  { skip: !ready },
  async () => {
    const log = await runEntry("docs-view-muse.entry.mjs");
    assert.equal(log.error, undefined, log.error);
    assert.deepEqual(log["after A"], { disabled: true, calls: ["NA1"] });
    assert.deepEqual(log["after B"], { disabled: true, calls: ["NA1", "NB"] });
    assert.deepEqual(log["back on A"], { disabled: true, calls: ["NA1", "NB"] });
    assert.deepEqual(log["A pressed again"], { disabled: true, calls: ["NA1", "NB"] });
    assert.deepEqual(log["fresh number"], { disabled: false, calls: ["NA1", "NB"] });
  },
);

test(
  "F9: a spent Muse number stays disabled after Plans, Handoffs, Plans",
  { skip: !ready },
  async () => {
    const log = await runEntry("docs-view-muse.entry.mjs");
    assert.equal(log.error, undefined, log.error);
    assert.deepEqual(log["after tab round trip"], {
      disabled: true,
      calls: ["NA1", "NB"],
    });
  },
);

test(
  "F10: the spent set never outgrows the current snapshot",
  { skip: !ready },
  async () => {
    const log = await runEntry("docs-view-muse.entry.mjs");
    assert.equal(log.error, undefined, log.error);
    assert.deepEqual(log["after many snapshots"], { size: 1 });
    assert.deepEqual(log["after A removed"], { size: 1 });
  },
);

test(
  "F11: a refused or spent number stays disabled after its file is removed and restored",
  { skip: !ready },
  async () => {
    const log = await runEntry("docs-view-muse.entry.mjs");
    assert.equal(log.error, undefined, log.error);
    assert.deepEqual(log["refused then restored"], { disabled: true, sent: 1 });
    assert.deepEqual(log["pressed then restored"], { disabled: true, sent: 1 });
  },
);

test(
  "F11: the spent and refused record stays within its cap",
  { skip: !ready },
  async () => {
    const log = await runEntry("docs-view-muse.entry.mjs");
    assert.equal(log.error, undefined, log.error);
    assert.deepEqual(log["record cap"], { within: true, oldest: false });
  },
);

test(
  "R8-03: with real Preact each tab keeps its own open file across tab switches",
  { skip: !ready },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mito-docs-dom-"));
    const profile = mkdtempSync(join(tmpdir(), "mito-docs-chrome-"));
    try {
      await build({
        entryPoints: [join(root, "test/fixtures/docs-view-dom.entry.mjs")],
        bundle: true,
        format: "esm",
        outfile: join(dir, "out.js"),
        alias: {
          preact: join(vendor, "preact.module.js"),
          "preact/hooks": join(vendor, "hooks.module.js"),
          "docs-view": join(root, "addons/ed/docs-view.mjs"),
        },
        logLevel: "error",
      });
      writeFileSync(
        join(dir, "page.html"),
        '<!doctype html><meta charset="utf-8"><div id="app"></div><pre id="result"></pre><script type="module" src="out.js"></script>',
      );
      const run = spawnSync(
        chrome,
        [
          "--headless",
          "--user-data-dir=" + profile,
          "--allow-file-access-from-files",
          "--virtual-time-budget=20000",
          "--dump-dom",
          "file://" + join(dir, "page.html"),
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      const found = /<pre id="result">([\s\S]*?)<\/pre>/.exec(run.stdout || "");
      assert.ok(found && found[1], "no result: " + (run.stdout || "").slice(0, 300));
      const log = Object.fromEntries(JSON.parse(unescape(found[1])));
      assert.equal(log.error, undefined, log.error);
      assert.match(log["plans open A"], /Back to plans.*A\.human\.md.*Plan A/);
      assert.doesNotMatch(log["handoffs list"], /Back to/);
      assert.match(log["handoffs open B"], /Back to handoffs.*B\.md.*Handoff B/);
      assert.match(log["back on plans"], /Back to plans.*A\.human\.md.*Plan A/);
      assert.doesNotMatch(log["back on plans"], /Handoff B/);
      assert.match(log["back on handoffs"], /Back to handoffs.*B\.md.*Handoff B/);
      assert.match(log["plans after update"], /Plan A updated/);
      assert.doesNotMatch(log["plans after removal"], /Back to/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(profile, { recursive: true, force: true });
    }
  },
);
