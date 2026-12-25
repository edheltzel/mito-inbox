import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { execFile } from "node:child_process";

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
    items.add("reflex:" + (reflex.id || reflex.name));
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
  const quoted = String.raw`(["'\x60])((?:(?!\1).)+)\1`;
  const literal = (text) => Array.from(text.matchAll(new RegExp(quoted, "g")), (m) => m[2]);
  for (const m of keyboard.matchAll(new RegExp(String.raw`\bkey\s*[!=]==?\s*` + quoted, "g")))
    items.add("key:" + m[2]);
  for (const m of keyboard.matchAll(new RegExp(quoted + String.raw`\s*[!=]==?\s*key\b`, "g")))
    items.add("key:" + m[2]);
  for (const m of keyboard.matchAll(/\[([^\]]*)\]\s*\.includes\(\s*key\s*\)/g))
    for (const k of literal(m[1])) items.add("key:" + k);
  for (const m of keyboard.matchAll(new RegExp(String.raw`\bcase\s+` + quoted + String.raw`\s*:`, "g")))
    items.add("key:" + m[2]);
  for (const m of keyboard.matchAll(new RegExp(String.raw`\bkey\s*\.\s*startsWith\(\s*` + quoted, "g")))
    items.add("key:" + m[2] + "*");
  for (const m of keyboard.matchAll(/\/\^\[([^\]]+)\]\$\/\.test\(\s*key\s*\)/g))
    items.add("key:" + m[1]);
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
  ["v=menu&w=321", [345, 760]],
];

export async function renderedControls(root) {
  const chrome =
    process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const page = "file://" + resolve(root, "test", "capture.html");
  const dump = (query, [width, height]) =>
    new Promise((done, failed) =>
      execFile(
        chrome,
        [
          "--headless",
          "--allow-file-access-from-files",
          "--hide-scrollbars",
          "--virtual-time-budget=15000",
          "--window-size=" + width + "," + height,
          "--dump-dom",
          page + "?" + query,
        ],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
        (error, stdout) => {
          const raw = /data-check="([^"]*)"/.exec(stdout || "")?.[1];
          if (!raw) return failed(new Error("the panel did not render for " + query));
          done(JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&")));
        },
      ),
    );
  const items = new Set();
  for (const checks of await Promise.all(VIEWS.map(([query, size]) => dump(query, size))))
    for (const name of [...(checks.controls || []), ...(checks.sheetControls || [])])
      items.add("control:" + name);
  return items;
}
