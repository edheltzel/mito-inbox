import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync as read,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory()
      ? files(path)
      : path.endsWith(".mjs")
        ? [path]
        : [];
  });

export function staticInventory(root) {
  const items = new Set();
  const src = files(join(root, "src"));
  const code = src.map((path) => [relative(root, path), readFileSync(path, "utf8")]);
  for (const [path, text] of code) {
    for (const m of text.matchAll(
      /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/gm,
    ))
      items.add("export:" + path + "#" + m[1]);
    if (/^export\s+default\b|^export\s*\{\s*default\s*\}/m.test(text))
      items.add("export:" + path + "#default");
  }
  const manifest = JSON.parse(readFileSync(join(root, "mito-home.json"), "utf8"));
  for (const name of Object.keys(manifest.vars || {})) items.add("var:" + name);
  for (const name of Object.keys(manifest.intents || {})) items.add("intent:" + name);
  for (const ext of manifest.extensions || []) items.add("extension:" + ext.id);
  for (const reflex of manifest.reflexes || [])
    items.add("reflex:" + (reflex.id || reflex.keys));
  for (const pulse of manifest.pulses || []) items.add("pulse:" + pulse.id);
  for (const name of Object.keys(manifest.state || {})) items.add("state:" + name);
  for (const [, text] of code) {
    for (const m of text.matchAll(/cell\.state\.(\w+)/g)) items.add("state:" + m[1]);
    for (const m of text.matchAll(/set:\s*\{([^{}]*)\}/g))
      for (const k of m[1].matchAll(/(?:^|[,{\s])(\w+)\s*:/g)) items.add("state:" + k[1]);
    for (const m of text.matchAll(/set:\s*\{\s*(\w+)\s*[,}]/g))
      items.add("state:" + m[1]);
  }
  const keyboard = readFileSync(join(root, "src", "keyboard.mjs"), "utf8").replace(
    /\/\/.*$/gm,
    "",
  );
  const names = Array.from(
    keyboard.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*\w+\.key\b/g),
    (m) => m[1],
  );
  const v =
    String.raw`(?<![\w$.]\s*)(?:` + names.join("|") + String.raw`)\b(?!\s*[.(\[])`;
  const quoted = String.raw`(["'\x60])((?:(?!\1).)+)\1`;
  const literal = (text) =>
    Array.from(text.matchAll(new RegExp(quoted, "g")), (m) => m[2]);
  const each = (pattern, add) => {
    for (const m of keyboard.matchAll(new RegExp(pattern, "g"))) add(m);
  };
  if (names.length) {
    each(v + String.raw`\s*[!=]==?\s*` + quoted, (m) => items.add("key:" + m[2]));
    each(quoted + String.raw`\s*[!=]==?\s*` + v, (m) => items.add("key:" + m[2]));
    each(String.raw`\[([^\]]*)\]\s*\.includes\(\s*` + v + String.raw`\s*\)`, (m) =>
      literal(m[1]).forEach((k) => items.add("key:" + k)),
    );
    each(
      String.raw`\bswitch\s*\(\s*` + v + String.raw`\s*\)\s*\{([\s\S]*?)\n\s*\}`,
      (m) =>
        Array.from(
          m[1].matchAll(
            new RegExp(String.raw`\bcase\s+` + quoted + String.raw`\s*:`, "g"),
          ),
          (c) => items.add("key:" + c[2]),
        ),
    );
    each(
      String.raw`(?<![\w$.]\s*)(?:` +
        names.join("|") +
        String.raw`)\s*\.\s*startsWith\(\s*` +
        quoted,
      (m) => items.add("key:" + m[2] + "*"),
    );
    each(String.raw`\/\^\[([^\]]+)\]\$\/\.test\(\s*` + v + String.raw`\s*\)`, (m) =>
      items.add("key:" + m[1]),
    );
  }
  return items;
}

export const VIEWS = [
  ["v=list", [1280, 800]],
  ["v=chips", [1280, 800]],
  ["v=reader", [1280, 800]],
  ["v=evidence", [1280, 800]],
  ["v=compose", [1280, 800]],
  ["v=archived&reveal=1", [1280, 800]],
  ["v=bulk", [1280, 800]],
  ["v=settings", [1280, 800]],
  ["v=settings&mode=mito", [1280, 800]],
  ["v=decisions&mode=mito", [1280, 800]],
  ["v=empty", [1280, 800]],
  ["v=sheets", [1280, 800]],
  ["v=triage", [1280, 800]],
  ["v=past&q=release", [1280, 800]],
  ["v=past&q=acme", [1280, 800]],
  ["v=todos", [1280, 800]],
  ["v=list&w=321", [345, 760]],
  ["v=menu&w=321", [345, 760]],
];

export async function renderedControls(root) {
  const inputs = [
    "mito-home.mjs",
    "mito-home.json",
    "test/capture.html",
    "test/icon-names.json",
    "test/feature-inventory.mjs",
    "test/vendor/preact.module.js",
    "test/vendor/hooks.module.js",
  ];
  if (!existsSync(join(root, "node_modules", "lucide-static", "icons")))
    throw new Error("icons missing: symlink node_modules");
  const hash = createHash("sha256");
  for (const file of inputs) hash.update(file + "\0" + read(join(root, file)));
  const cache = join(
    root,
    "test",
    "out",
    "controls-" + hash.digest("hex").slice(0, 16) + ".json",
  );
  if (existsSync(cache)) return new Set(JSON.parse(read(cache, "utf8")));
  const items = await renderControls(root);
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, JSON.stringify([...items]));
  return items;
}

async function renderControls(root) {
  const chrome =
    process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const page = "file://" + resolve(root, "test", "capture.html");
  const dump = (query, [width, height]) =>
    new Promise((done, failed) => {
      const profile = mkdtempSync(join(tmpdir(), "inbox-inventory-"));
      execFile(
        chrome,
        [
          "--headless",
          "--user-data-dir=" + profile,
          "--allow-file-access-from-files",
          "--hide-scrollbars",
          "--virtual-time-budget=15000",
          "--window-size=" + width + "," + height,
          "--dump-dom",
          page + "?" + query,
        ],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
        (error, stdout) => {
          rmSync(profile, { recursive: true, force: true });
          const raw = /data-check="([^"]*)"/.exec(stdout || "")?.[1];
          if (!raw) return failed(new Error("the panel did not render for " + query));
          done(JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&")));
        },
      );
    });
  const items = new Set();
  const queue = [...VIEWS];
  const worker = async () => {
    for (let view = queue.shift(); view; view = queue.shift()) {
      const checks = await dump(...view);
      for (const name of [...(checks.controls || []), ...(checks.sheetControls || [])])
        items.add("control:" + name);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return items;
}
