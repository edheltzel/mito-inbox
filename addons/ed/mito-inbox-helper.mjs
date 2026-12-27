import { createServer } from "node:http";
import { execFile, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  mkdirSync,
  readFileSync,
  writeFileSync,
  fstatSync,
  openSync,
  opendirSync,
  lstatSync,
  readSync,
  realpathSync,
  statSync,
  existsSync,
  fsyncSync,
  linkSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MAX_BYTES = 512 * 1024;
const MAX_IDS = 2000;
const MAX_ENTRIES = 1000;
const MAX_PLANS = 200;
const NOTE_TTL = 10 * 60 * 1000;
const OUTSIDE = "Plans folder is outside the project";
const real = realpathSync.native;

const museHelperFile = fileURLToPath(import.meta.url);
const LIFELINE = "--muse-lifeline";
const MUSE_TIMEOUT = "1800";
const MUSE_MAX_RUNNING = 3;
const MUSE_MAX_NUMBERS = 4000;
const MUSE_URL = /^http:\/\/127\.0\.0\.1:\d+\/review\/[0-9a-f-]+$/;

export function museArgv(muse, path) {
  return [
    muse.bun,
    [muse.script, "open", path, "--json", "--print-url", "--timeout", MUSE_TIMEOUT],
  ];
}

export function museFromEnv(env = process.env) {
  const number = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
  return {
    bun: env.MITO_MUSE_BUN || "/Users/ed/.vite-plus/bin/bun",
    script: env.MITO_MUSE || "/Users/ed/Developer/Atlas/Muse/plugins/Muse/muse",
    ttl: number(env.MITO_MUSE_NUMBER_TTL_MS, 60000),
    urlWait: number(env.MITO_MUSE_URL_WAIT_MS, 15000),
  };
}

function findTuxedo() {
  const dirs = [
    ...(process.env.PATH || "").split(delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  for (const dir of dirs) {
    if (!dir || !isAbsolute(dir)) continue;
    const file = join(dir, "tuxedo");
    try {
      accessSync(file, constants.X_OK);
      if (!statSync(file).isFile()) continue;
      return file;
    } catch {}
  }
  return null;
}

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
export const READ_ONLY_FAILED = "can't run tuxedo read-only";
const DENY_WRITES = "(version 1)(allow default)(deny file-write*)";
const ENTERED = "mito-sandbox-entered";
const SANDBOX_KEY = Symbol.for("mito.tuxedo.sandbox");

export function injectSandbox(path) {
  globalThis[SANDBOX_KEY] = path || undefined;
}

function readOnly(tuxedo, args) {
  const sandboxExec = globalThis[SANDBOX_KEY] || SANDBOX_EXEC;
  try {
    accessSync(tuxedo, constants.X_OK);
  } catch {
    return { error: "tuxedo not found" };
  }
  try {
    accessSync(sandboxExec, constants.X_OK);
  } catch {
    return { error: READ_ONLY_FAILED };
  }
  return {
    file: sandboxExec,
    args: [
      "-p",
      DENY_WRITES,
      "/bin/sh",
      "-c",
      'printf "%s\\n" "$0"; exec "$@"',
      ENTERED,
      tuxedo,
      ...args,
    ],
  };
}

function runTuxedo(tuxedo, dir, args, timeout) {
  const launch = readOnly(tuxedo, args);
  if (launch.error) return Promise.resolve({ error: launch.error });
  return new Promise((done) => {
    execFile(
      launch.file,
      launch.args,
      {
        cwd: dir,
        env: {
          ...process.env,
          TODO_FILE: join(dir, "todo.txt"),
          DONE_FILE: join(dir, "done.txt"),
          TUXEDO_NO_UPDATE_CHECK: "1",
        },
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error?.killed) return done({ error: "tuxedo timed out" });
        const text = String(stdout ?? "");
        if (!text.startsWith(ENTERED + "\n")) return done({ error: READ_ONLY_FAILED });
        if (error) return done({ error: "tuxedo failed" });
        done({ out: text.slice(ENTERED.length + 1) });
      },
    );
  });
}

const routeName = (raw) => {
  const words = raw
    .replace(/^\([A-Z]\)\s/, "")
    .split(/\s+/)
    .filter(Boolean);
  const kept = [];
  for (const word of words) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(word) && !kept.length) continue;
    if (/^[+@]/.test(word) || word.includes(":")) break;
    kept.push(word);
  }
  return kept.join(" ");
};

const nullableText = (v) => v == null || typeof v === "string";
const nullableStrings = (v) =>
  v == null || (Array.isArray(v) && v.every((s) => typeof s === "string"));

export function validRow(r) {
  return (
    Boolean(r) &&
    typeof r === "object" &&
    Number.isInteger(r.n) &&
    typeof r.raw === "string" &&
    typeof r.done === "boolean" &&
    ["priority", "created", "completed", "due", "rec", "t"].every((k) =>
      nullableText(r[k]),
    ) &&
    nullableStrings(r.projects) &&
    nullableStrings(r.contexts)
  );
}

export async function readRoutes({ home, tuxedo, timeout = 2000 }) {
  const bin = tuxedo || findTuxedo();
  if (!bin) return { error: "tuxedo not found" };
  try {
    if (!statSync(join(home, "todo.txt")).isFile()) return { error: "no global list" };
  } catch {
    return { error: "no global list" };
  }
  const ran = await runTuxedo(bin, home, ["--json", "ls"], timeout);
  if (ran.error) return { error: ran.error };
  let rows;
  try {
    rows = JSON.parse(ran.out);
  } catch {
    return { error: "tuxedo output changed" };
  }
  if (!Array.isArray(rows) || !rows.every(validRow))
    return { error: "tuxedo output changed" };
  let globalStat = null;
  try {
    globalStat = statSync(join(home, "todo.txt"));
  } catch {}
  let homeReal = null;
  try {
    homeReal = real(home);
  } catch {}
  const routes = [];
  const skipped = [];
  const seen = new Set();
  for (const row of rows) {
    if (row.done || !(row.contexts || []).includes("route")) continue;
    const skip = (reason) =>
      skipped.push({ name: routeName(row.raw), line: row.raw, reason });
    const found = /(?:^|\s)todo:(\S+)/.exec(row.raw);
    if (!found) {
      skip("no todo: path");
      continue;
    }
    let path;
    try {
      path = decodeURIComponent(found[1]);
    } catch {
      skip("bad path escape");
      continue;
    }
    if (!isAbsolute(path)) {
      skip("path is not absolute");
      continue;
    }
    path = resolve(path);
    if (basename(path) !== "todo.txt") {
      skip("path does not end in todo.txt");
      continue;
    }
    let folder;
    try {
      if (lstatSync(path).isSymbolicLink()) {
        skip("todo.txt is a link");
        continue;
      }
      accessSync(path, constants.R_OK);
      const st = statSync(path);
      if (!st.isFile()) throw new Error("not a file");
      if (globalStat && st.dev === globalStat.dev && st.ino === globalStat.ino) {
        skip("route is the global list");
        continue;
      }
      folder = real(dirname(path));
      if (folder === homeReal) {
        skip("route is the global list");
        continue;
      }
    } catch {
      skip("todo.txt is missing or unreadable");
      continue;
    }
    if (seen.has(folder)) continue;
    seen.add(folder);
    const name = routeName(row.raw);
    routes.push({ tag: (row.projects || [])[0] || name, name, folder, file: path });
  }
  return { routes, skipped, rows };
}

const POOL = 6;
const CHANGED = "tuxedo output changed";

const clean = (r) => ({
  ...r,
  priority: r.priority ?? null,
  created: r.created ?? null,
  completed: r.completed ?? null,
  due: r.due ?? null,
  rec: r.rec ?? null,
  t: r.t ?? null,
  projects: r.projects ?? [],
  contexts: r.contexts ?? [],
});
const validRows = (rows) => Array.isArray(rows) && rows.every(validRow);
const cleaned = (rows) => (validRows(rows) ? rows.map(clean) : null);

function parseRows(out) {
  try {
    const rows = JSON.parse(out);
    return cleaned(rows);
  } catch {
    return null;
  }
}

function parseListAll(out) {
  try {
    const data = JSON.parse(out);
    if (!data || data.ok !== true || data.action !== "listall") return null;
    const todo = cleaned(data.todo);
    const done = cleaned(data.done);
    return todo && done ? { ...data, todo, done } : null;
  } catch {
    return null;
  }
}

async function pool(items, size, work) {
  const out = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
  return out;
}

const rawTags = (raw, key) =>
  raw
    .split(/\s+/)
    .filter((w) => w.startsWith(key + ":") && w.length > key.length + 1)
    .map((w) => w.slice(key.length + 1));

const dayOf = (now, timeZone) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

function calendar(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
    ? date
    : null;
}

const iso = (date) => date.toISOString().slice(0, 10);

function threshold(t, due) {
  if (!t) return {};
  const absolute = calendar(t);
  if (absolute) return { date: iso(absolute) };
  const offset = /^-(\d{1,4})([dbwmy])$/.exec(t);
  if (!offset) return { label: "t: not understood" };
  const base = calendar(due);
  if (!base) return { label: "t: has no due date" };
  const count = Number(offset[1]);
  const day = base.getUTCDate();
  const date = new Date(base);
  switch (offset[2]) {
    case "d":
      date.setUTCDate(day - count);
      break;
    case "w":
      date.setUTCDate(day - count * 7);
      break;
    case "b":
      for (let left = count; left > 0;) {
        date.setUTCDate(date.getUTCDate() - 1);
        const weekday = date.getUTCDay();
        if (weekday !== 0 && weekday !== 6) left--;
      }
      break;
    default: {
      const months = offset[2] === "y" ? count * 12 : count;
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() - months);
      const last = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
      ).getUTCDate();
      date.setUTCDate(Math.min(day, last));
    }
  }
  return { date: iso(date) };
}

function judge(row, today, known) {
  if (row.done) return { status: "done", reason: "" };
  const held = threshold(row.t, row.due);
  const needs = rawTags(row.raw, "dep").filter((id) => known.get(id) !== true);
  if (row.contexts.includes("waiting")) return { status: "waiting", reason: "Waiting" };
  if (held.date && held.date > today)
    return { status: "later", reason: "From " + held.date };
  if (needs.length)
    return {
      status: "blocked",
      reason:
        "Needs " +
        [...new Set(needs)]
          .map((id) => (known.has(id) ? id : id + " (unknown)"))
          .join(", "),
    };
  return { status: "ready", reason: held.label || "" };
}

const leaf = (folder) => join(folder, "todo.txt");
const idOf = (st) => st.dev + ":" + st.ino;
const REFUSED = "todo.txt is not a plain file in its own folder";
const MOVED = "todo.txt changed while it was read";
const NO_GLOBAL = "no global list";
const notRoute = (r) => !r.contexts.includes("route");

function look(target) {
  try {
    const st = target.strict
      ? lstatSync(leaf(target.folder))
      : statSync(leaf(target.folder));
    if (!st.isFile()) return null;
    return { id: idOf(st), size: st.size, born: st.birthtimeMs };
  } catch {
    return null;
  }
}

function admit(target, homeId) {
  const here = look(target);
  if (!here) return { reason: REFUSED };
  if (target.strict) {
    try {
      if (!lstatSync(target.file).isFile()) return { reason: REFUSED };
      if (idOf(statSync(target.folder)) === homeId)
        return { reason: "project folder is the home folder" };
    } catch {
      return { reason: REFUSED };
    }
  }
  return { here };
}

async function guarded(bin, target, verb, ctx) {
  ctx.hook?.(target, verb);
  const gate = admit(target, ctx.homeId);
  if (gate.reason) return { error: gate.reason, moved: true };
  if (ctx.base.get(target.folder) !== gate.here.id) return { error: MOVED, moved: true };
  const doneFile = join(target.folder, "done.txt");
  const doneBefore = existsSync(doneFile);
  const checked = Date.now();
  const got = await runTuxedo(bin, target.folder, ["--json", verb], ctx.timeout);
  if (!doneBefore && existsSync(doneFile)) ctx.created.push(doneFile);
  const after = look(target);
  if (!after || after.id !== gate.here.id) {
    if (after && after.size === 0 && after.born >= checked - 1000)
      ctx.created.push(leaf(target.folder));
    return { error: MOVED, moved: true };
  }
  return got;
}

const order3 = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const byRank = (a, b) =>
  Number(b.status === "ready") - Number(a.status === "ready") ||
  order3(a.priority || "~", b.priority || "~") ||
  order3(a.due || "~", b.due || "~") ||
  (a.route?.name ?? "Personal").localeCompare(b.route?.name ?? "Personal") ||
  a.n - b.n ||
  a.order - b.order;

const KEY_FILE = "route.key";
const loose = randomBytes(32);
const keys = new Map();

const mineOnly = (st) =>
  typeof process.getuid !== "function" || st.uid === process.getuid();

function readKey(file) {
  const st = lstatSync(file);
  if (!st.isFile() || !mineOnly(st) || (st.mode & 0o7777) !== 0o600) return null;
  const text = readFileSync(file, "utf8").trim();
  return /^[0-9a-f]{64}$/.test(text) ? Buffer.from(text, "hex") : null;
}

function privateDir(dir) {
  const st = lstatSync(dir);
  return st.isDirectory() && mineOnly(st) && (st.mode & 0o7777) === 0o700;
}

function publishKey(dir, file) {
  const fresh = randomBytes(32);
  const tmp = join(dir, ".route-" + randomBytes(6).toString("hex") + ".tmp");
  let fd = openSync(tmp, "wx", 0o600);
  try {
    const bytes = Buffer.from(fresh.toString("hex") + "\n");
    for (let done = 0; done < bytes.length;) {
      const n = writeSync(fd, bytes, done, bytes.length - done);
      if (!(n > 0)) throw new Error("short write");
      done += n;
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = -1;
    linkSync(tmp, file);
    return fresh;
  } catch (err) {
    if (err.code === "EEXIST") return null;
    throw err;
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {}
    }
    try {
      unlinkSync(tmp);
    } catch {}
  }
}

const plainDir = (dir) => {
  const cut = dir.replace(/(?:\/+\.)*\/*$/, "");
  return cut || (dir.startsWith("/") ? "/" : ".");
};

function resolveState(given) {
  const dir = plainDir(given);
  if (dir.split("/").includes("..")) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (lstatSync(dir).isSymbolicLink()) return null;
  return real(dir);
}

function stateKey(given) {
  if (!given) return loose;
  const dir = plainDir(given);
  if (keys.has(dir)) return keys.get(dir);
  let key = loose;
  try {
    const here = resolveState(given);
    if (here && privateDir(here)) {
      const file = join(here, KEY_FILE);
      try {
        key = readKey(file) ?? loose;
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
        key = publishKey(here, file) ?? readKey(file) ?? loose;
      }
    }
  } catch {}
  keys.set(dir, key);
  return key;
}

export function defaultStateDir(env = process.env) {
  if (env.MITO_HELPER_STATE) return plainDir(env.MITO_HELPER_STATE);
  return env.HOME ? join(env.HOME, ".local", "state", "mito-inbox") : null;
}

const routeIdFor = (stateDir) => (folder) =>
  createHmac("sha256", stateKey(stateDir)).update(folder).digest("hex").slice(0, 16);
const PRIVATE = new WeakMap();
const PERSONAL = Symbol("personal");
const FOREIGN = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const ALLOWED = new Set(["http:", "https:", "mailto:"]);
const HIERARCHICAL = new Set(["http:", "https:"]);
const OPEN = new Set(["(", "[", "{", "<", "`", '"', "'", ",", ";", ":", "!", "?"]);
const OPENERS = new Set(["(", "[", "{", "<"]);
const CLOSE = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
  [">", "<"],
]);
const QUOTES = new Set(["`", '"', "'"]);
const PROSE = new Set([".", ",", ";", ":", "!", "?"]);
const KEY = /[A-Za-z0-9_-]+:/y;
const SCHEME = /[A-Za-z][A-Za-z0-9+.-]*:/y;
const FILE = /file:/iy;
const TILDE = "~(?=$|/|[A-Za-z])";
const ABS_START = new RegExp("(?:^|[^\\p{L}\\p{N}.])(?:[/\\\\]|" + TILDE + ")", "u");
const ABS_EVERY = new RegExp(ABS_START.source, "gu");
const HOME_START = new RegExp("^(?:[/\\\\]|" + TILDE + "|[A-Za-z]:[\\\\/])");
const ESCAPES = /(?:%[0-9A-Fa-f]{2})+/g;
const DRIVE_AT = /(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]/;
const UNSAFE_URL = ["/Users/", "/home/", "/private/", "/var/folders/"];
const DECODES = 32;
const MAX_PATH = 4096;
export const scrubWork = { steps: 0 };
export function homesOf(home) {
  const homes = [resolve(home)];
  try {
    const here = real(home);
    if (!homes.includes(here)) homes.push(here);
  } catch {}
  return homes;
}

const within = (root, path) => path === root || path.startsWith(root + sep);

const ABSENT = new Set(["ENOENT", "ENOTDIR"]);

function canon(path) {
  const abs = resolve(path);
  scrubWork.steps += abs.length + 1;
  try {
    return real(abs);
  } catch (e) {
    if (!ABSENT.has(e?.code)) return null;
  }
  const parts = abs.split(sep);
  const prefix = (k) => parts.slice(0, k).join(sep) || sep;
  let best = null;
  let lo = 1;
  let hi = parts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const head = prefix(mid);
    scrubWork.steps += head.length + 1;
    try {
      best = { k: mid, at: real(head) };
      lo = mid + 1;
    } catch (e) {
      if (!ABSENT.has(e?.code)) return null;
      hi = mid - 1;
    }
  }
  return best ? join(best.at, ...parts.slice(best.k)) : abs;
}

const spellings = (path) => [...new Set([resolve(path), canon(path)].filter(Boolean))];

const lastSeg = (path) => {
  scrubWork.steps += path.length;
  const stack = [];
  for (const part of path.split(/[\\/]+/)) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.pop() ?? "";
};

const outsideLast = (path) => ({ text: "…/" + lastSeg(path), outside: true });

function startCount(value) {
  scrubWork.steps += value.length;
  ABS_EVERY.lastIndex = 0;
  let n = 0;
  while (n < 2 && ABS_EVERY.exec(value)) n++;
  return n;
}

function guardFile(rest) {
  let at = 0;
  for (;;) {
    for (let moved = true; moved;) {
      moved = false;
      while (OPEN.has(rest[at])) {
        at++;
        moved = true;
      }
      while (rest[at] === "+" || rest[at] === "@") {
        at++;
        moved = true;
      }
    }
    if (/^file:/i.test(rest.slice(at, at + 5)))
      return at ? rest.slice(0, at) + "./" + rest.slice(at) : rest;
    const key = /^[A-Za-z0-9_-]+:/.exec(rest.slice(at, at + 256));
    if (!key) return rest;
    at += key[0].length;
  }
}

const shown = (prefix, rest) =>
  ABS_START.test(rest)
    ? { text: "…/" + lastSeg(rest), outside: false }
    : {
        text: prefix ? prefix + rest : guardFile(rest),
        outside: false,
      };

function showPath(path, ctx) {
  const { folders, homes } = ctx;
  if (FOREIGN.test(path) || path.length > MAX_PATH || startCount(path) > 1)
    return outsideLast(path);
  if (/^~[^/]/.test(path)) return outsideLast(path);
  const abs =
    path === "~"
      ? resolve(homes[0])
      : path.startsWith("~/")
        ? resolve(homes[0], path.slice(2))
        : resolve(path);
  const here0 = canon(abs);
  if (here0 === null) return { text: "…/" + lastSeg(abs), outside: true };
  const seen = [...new Set([abs, here0])];
  for (const folder of folders)
    for (const root of spellings(folder))
      for (const here of seen)
        if (within(root, here)) return shown("", relative(root, here) || ".");
  for (const home of homes)
    for (const root of spellings(home))
      for (const here of seen)
        if (within(root, here))
          return relative(root, here)
            ? shown("~/", relative(root, here))
            : { text: "~", outside: false };
  return { text: "…/" + lastSeg(abs), outside: true };
}

function allowedUrl(text) {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:)/.exec(text);
  if (!scheme || !ALLOWED.has(scheme[1].toLowerCase())) return false;
  const rest = text.slice(scheme[1].length);
  if (
    HIERARCHICAL.has(scheme[1].toLowerCase())
      ? !/^\/\/[^/\\?#]/.test(rest)
      : /^[/\\]/.test(rest)
  )
    return false;
  try {
    new URL(text);
    return true;
  } catch {
    return false;
  }
}

const leakText = (text, homes) =>
  text.includes("/Users/") || homes.some((h) => h.length > 1 && text.includes(h));

const sensitiveText = (v, homes) =>
  ABS_START.test(v) ||
  DRIVE_AT.test(v) ||
  (/^file:/i.test(v) && /[\\/]/.test(v)) ||
  homes.some((h) => h.length > 1 && v.includes(h));

const unsafeText = (v, homes) =>
  UNSAFE_URL.some((u) => v.includes(u)) ||
  homes.some((h) => h.length > 1 && v.includes(h));

function byteAt(run, i) {
  return parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16);
}

function decodeRun(run) {
  const n = run.length / 3;
  let out = "";
  for (let i = 0; i < n;) {
    const b0 = byteAt(run, i);
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i++;
      continue;
    }
    const need =
      b0 >= 0xf5
        ? -1
        : b0 >= 0xf0
          ? 3
          : b0 >= 0xe0
            ? 2
            : b0 >= 0xc2 && b0 <= 0xdf
              ? 1
              : -1;
    let ok = need > 0 && i + need < n;
    let cp = need === 1 ? b0 & 0x1f : need === 2 ? b0 & 0x0f : b0 & 0x07;
    for (let k = 1; ok && k <= need; k++) {
      const b = byteAt(run, i + k);
      let lo = 0x80;
      let hi = 0xbf;
      if (k === 1) {
        if (b0 === 0xe0) lo = 0xa0;
        else if (b0 === 0xed) hi = 0x9f;
        else if (b0 === 0xf0) lo = 0x90;
        else if (b0 === 0xf4) hi = 0x8f;
      }
      ok = b >= lo && b <= hi;
      cp = (cp << 6) | (b & 0x3f);
    }
    if (ok) {
      out += String.fromCodePoint(cp);
      i += need + 1;
    } else {
      out += run.slice(i * 3, i * 3 + 3);
      i++;
    }
  }
  return out;
}

let memo = { key: null, homes: null, core: null };

const PIECES = /([^%0-9A-Fa-f]+)/;

function decodePasses(value) {
  let text = value;
  for (let pass = 0; text.includes("%"); pass++) {
    scrubWork.steps += text.length;
    const next = text.replace(ESCAPES, decodeRun);
    if (next === text) break;
    if (pass === DECODES) return { text, capped: true };
    text = next;
  }
  return { text, capped: false };
}

function decodeHome(value, homes) {
  const span = Math.max(...homes.map((h) => h.length));
  let text = value;
  scrubWork.steps += text.length;
  for (let pass = 0; text.includes("%"); pass++) {
    scrubWork.steps += text.length;
    const regions = [];
    const parts = [];
    let last = 0;
    let at = 0;
    ESCAPES.lastIndex = 0;
    for (let m = ESCAPES.exec(text); m; m = ESCAPES.exec(text)) {
      parts.push(text.slice(last, m.index));
      at += m.index - last;
      const one = decodeRun(m[0]);
      if (one !== m[0]) regions.push([at, at + one.length]);
      parts.push(one);
      at += one.length;
      last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    const next = parts.join("");
    if (!regions.length) break;
    if (pass === DECODES) return { text, capped: true, hidden: false };
    text = next;
    let from = -1;
    let to = -1;
    const windows = [];
    for (const [a, b] of regions) {
      const lo = Math.max(0, a - span + 1);
      const hi = Math.min(text.length, b + span - 1);
      if (lo <= to) to = Math.max(to, hi);
      else {
        if (from >= 0) windows.push([from, to]);
        from = lo;
        to = hi;
      }
    }
    if (from >= 0) windows.push([from, to]);
    for (const [lo, hi] of windows) {
      scrubWork.steps += (hi - lo) * homes.length;
      const part = text.slice(lo, hi);
      if (homes.some((h) => h.length > 1 && part.includes(h)))
        return { text, capped: false, hidden: true };
    }
  }
  return { text, capped: false, hidden: false };
}

function decodeCore(value, homes) {
  const homesKey = homes.join("\0");
  if (memo.key === value && memo.homes === homesKey) return memo.core;
  let core;
  if (homes.some((h) => h.includes("%"))) core = decodeHome(value, homes);
  else {
    scrubWork.steps += value.length;
    let capped = false;
    const text = value
      .split(PIECES)
      .map((piece, i) => {
        if (i % 2 || !piece.includes("%")) return piece;
        const done = decodePasses(piece);
        capped ||= done.capped;
        return done.text;
      })
      .join("");
    core = { text, capped, hidden: false };
  }
  memo = { key: value, homes: homesKey, core };
  return core;
}

function decodeAll(value, homes) {
  const pre = /^file:/i.test(value) ? 5 : 0;
  const core = decodeCore(value.slice(pre), homes);
  const text = value.slice(0, pre) + core.text;
  const { capped, hidden } = core;
  scrubWork.steps += (value.length + text.length) * 2;
  const sensitive =
    capped || hidden || sensitiveText(value, homes) || sensitiveText(text, homes);
  const unsafe = capped || hidden || unsafeText(value, homes) || unsafeText(text, homes);
  const leak = capped || hidden || leakText(value, homes) || leakText(text, homes);
  return { text, sensitive, unsafe, leak, capped };
}

const cappedMark = (text) => {
  const parts = text.split(/[\\/]+/).filter((p) => p && p !== "." && p !== "..");
  const last = parts.pop() ?? "";
  scrubWork.steps += text.length;
  return last && !last.includes("%")
    ? { text: "…/" + last, outside: true }
    : { text: "…", outside: true };
};

const SIM_KEY = /[A-Za-z0-9_-]+:/y;

const hexOf = (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");

function encodeEdges(text) {
  if (text === ".") return text;
  scrubWork.steps += text.length;
  const pair = pairsOf(text);
  const matched = new Set(pair.values());
  const [from, to] = peelRange(text, pair, 0, text.length, matched);
  const enc = (part, keep) =>
    [...part]
      .map((c, i) =>
        /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/.test(c) && c !== "/" && !keep(i)
          ? hexOf(c)
          : c,
      )
      .join("");
  return (
    enc(text.slice(0, from), (i) => matched.has(i)) +
    text.slice(from, to) +
    enc(text.slice(to), () => false)
  );
}

function mark(found, shown, ctx) {
  let final = shown;
  const first = decodeAll(final.text, ctx.homes);
  if (first.leak) {
    final = first.capped ? cappedMark(first.text) : outsideLast(first.text);
    const again = decodeAll(final.text, ctx.homes);
    if (again.leak) final = { text: "…", outside: true };
  }
  if (found && final.outside) found.outside = true;
  const render = (value) =>
    encodeEdges(/^file:/i.test(value) ? "./" + value : value).replace(
      /\s/g,
      encodeURIComponent,
    );
  let out = render(final.text);
  for (let i = 0; i < 4; i++) {
    const d = decodeAll(out, ctx.homes);
    if (!d.sensitive || d.capped || HOME_START.test(d.text)) break;
    const next = "…/" + lastSeg(d.text.slice(lastStart(d.text)));
    const nextOut = render(next);
    if (nextOut === out) break;
    out = nextOut;
  }
  const pair = pairsOf(out);
  let [at, end] = peelRange(out, pair, 0, out.length);
  const edges = [[0, at]];
  const settle = () => {
    if (at < end && OPEN.has(out[at])) {
      const [from, to] = peelRange(out, pair, at, end);
      edges.push([at, from]);
      at = from;
      end = to;
    }
  };
  while (at < end) {
    const c = out[at];
    if ((c === "+" || c === "@") && end - at > 1) {
      at++;
      settle();
      continue;
    }
    SIM_KEY.lastIndex = at;
    const key = SIM_KEY.exec(out);
    if (key && at + key[0].length < end) {
      at += key[0].length;
      settle();
      continue;
    }
    break;
  }
  const wrapped = end < out.length || edges.some(([x, y]) => y > x);
  if (wrapped && at < end) {
    const core = out.slice(at, end);
    const d = decodeAll(core, ctx.homes);
    if (d.sensitive && !d.capped && !HOME_START.test(d.text)) {
      const next = render("…/" + lastSeg(d.text.slice(lastStart(d.text))));
      if (next !== core) {
        const hex = (part) =>
          part.replace(/[\x21-\x2e\x3a-\x40\x5b-\x60\x7b-\x7e]/g, hexOf);
        let rebuilt = "";
        let last = 0;
        for (const [x, y] of edges) {
          rebuilt += out.slice(last, x) + hex(out.slice(x, y));
          last = y;
        }
        out = rebuilt + out.slice(last, end) + hex(out.slice(end));
      }
    }
  }
  return out;
}

const startsAt = (v, i) =>
  "/\\".includes(v[i]) ||
  (v[i] === "~" && /^(?:$|\/|[A-Za-z])/.test(v.slice(i + 1, i + 2)));

function lastStart(v) {
  let at = v.length - 1;
  while (at > 0 && !(startsAt(v, at) && !/[\p{L}\p{N}.]/u.test(v[at - 1]))) at--;
  scrubWork.steps += v.length - at;
  return at;
}

function display(decoded, ctx, found) {
  const v = decoded.text;
  if (decoded.capped) return mark(found, cappedMark(v), ctx);
  if (HOME_START.test(v)) {
    const path = /^\\(?!\\)/.test(v) ? v.replace(/\\/g, "/") : v;
    return mark(found, showPath(path, ctx), ctx);
  }
  return mark(found, outsideLast(v.slice(lastStart(v))), ctx);
}

function pairsOf(token) {
  scrubWork.steps += token.length;
  const pair = new Map();
  const stack = [];
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (OPENERS.has(c)) stack.push(i);
    else if (
      CLOSE.has(c) &&
      stack.length &&
      token[stack[stack.length - 1]] === CLOSE.get(c)
    )
      pair.set(i, stack.pop());
  }
  return pair;
}

function peelRange(token, pair, from, to, stop) {
  while (from < to && OPEN.has(token[from]) && !(stop && stop.has(from))) {
    from++;
    scrubWork.steps++;
  }
  while (to > from) {
    scrubWork.steps++;
    const c = token[to - 1];
    if (CLOSE.has(c)) {
      const open = pair.get(to - 1);
      if (open !== undefined && open >= from) break;
      to--;
    } else if (c === ".") {
      let run = 0;
      while (to - run > from && token[to - 1 - run] === ".") {
        run++;
        scrubWork.steps++;
      }
      if (run <= 2 && to - run - 1 >= from && token[to - run - 1] === "/") break;
      to -= run;
    } else if (QUOTES.has(c) || PROSE.has(c)) to--;
    else break;
  }
  return [from, to];
}

function fileValue(whole, ctx, found, capped) {
  const parts = /^file:(?:\/\/([^/]*))?([\s\S]*)$/i.exec(whole);
  const authority = parts[1];
  let path = parts[2];
  if (capped) return mark(found, cappedMark(path), ctx);
  if (startCount(path) > 1) return mark(found, outsideLast(path), ctx);
  if (authority && authority.toLowerCase() !== "localhost")
    return mark(found, outsideLast(path), ctx);
  if (!path.startsWith("/")) path = "/" + path;
  if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  return mark(found, showPath(path || "/", ctx), ctx);
}

function scrubOnce(token, ctx, found, bare) {
  const pair = pairsOf(token);
  let [at, end] = peelRange(token, pair, 0, token.length);
  if (at >= end) return token;
  let out = token.slice(0, at);
  const tails = [token.slice(end)];
  const { homes } = ctx;
  let fileOk;
  const settle = () => {
    if (OPEN.has(token[at])) {
      const [from, to] = peelRange(token, pair, at, end);
      out += token.slice(at, from);
      tails.push(token.slice(to, end));
      at = from;
      end = to;
    }
    return at < end;
  };
  for (;;) {
    scrubWork.steps++;
    const c = token[at];
    if ((c === "+" || c === "@") && end - at > 1) {
      out += c;
      bare = true;
      at++;
      if (!settle()) break;
      continue;
    }
    SCHEME.lastIndex = at;
    const scheme = SCHEME.exec(token);
    if (scheme && ALLOWED.has(scheme[0].toLowerCase())) {
      const value = token.slice(at, end);
      if (allowedUrl(value)) {
        const decoded = decodeAll(value, homes);
        out += decoded.unsafe ? display(decoded, ctx, found) : value;
        break;
      }
    }
    FILE.lastIndex = at;
    if (
      fileOk !== false &&
      FILE.test(token) &&
      !/^file:(?:[(\[{<`"',;:!?]|(?![A-Za-z]:[\\/])[A-Za-z0-9_-]+:)/i.test(
        token.slice(at, end),
      )
    ) {
      const value = token.slice(at, end);
      const cut = value.search(/[?#]/);
      const decoded = decodeAll(cut < 0 ? value : value.slice(0, cut), homes);
      fileOk =
        /[\\/]/.test(decoded.text) && !/^file:…(?:\/[^/\\]*)?$/i.test(decoded.text);
      if (fileOk) {
        let ti = tails.length - 1;
        while (ti > 0 && tails[ti] === "") ti--;
        if (cut >= 0 && /^[.,;:!?]+$/.test(tails[ti])) tails[ti] = "";
        out += fileValue(decoded.text, ctx, found, decoded.capped);
        break;
      }
    }
    KEY.lastIndex = at;
    const key = KEY.exec(token);
    if (key && at + key[0].length < end) {
      out += key[0];
      bare = false;
      at += key[0].length;
      settle();
      continue;
    }
    const value = token.slice(at, end);
    if (bare && /^\/+$/.test(value)) out += value;
    else {
      const decoded = decodeAll(value, homes);
      out += decoded.sensitive ? display(decoded, ctx, found) : value;
    }
    break;
  }
  const tail = tails.reverse().join("");
  return (/…\/$/.test(out) && tail.startsWith(".") ? out.slice(0, -1) : out) + tail;
}

function scrubToken(token, ctx, found, bare) {
  let result = scrubOnce(token, ctx, found, bare);
  const plain = { folders: [], homes: ctx.homes };
  for (let i = 0; i < 3 && result !== token; i++) {
    const next = scrubOnce(result, plain, { outside: false }, bare);
    if (next === result) break;
    result = next;
  }
  return result;
}

function mapTokens(text, change) {
  scrubWork.steps += text.length;
  return text
    .split(/(\s+)/)
    .map((token, i) => (i % 2 || !token ? token : change(token)))
    .join("");
}

export const scrubText = (text, folders, homes, found, bare = true) =>
  mapTokens(text, (token) => scrubToken(token, { folders, homes }, found, bare));

export function wire(snapshot, homes) {
  const walk = (value) => {
    if (typeof value === "string") return scrubText(value, [], homes);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return value;
  };
  const { items, ...rest } = snapshot;
  const out = walk(rest);
  if (!Array.isArray(items)) return { ...out, ...(items === undefined ? {} : { items }) };
  out.items = items.map((item) => {
    const shown = walk(item);
    if (typeof item.note === "string" && shown.note !== item.note)
      shown.noteOutside = true;
    return shown;
  });
  return Object.fromEntries(Object.keys(snapshot).map((k) => [k, out[k]]));
}

export async function readTodos(options = {}) {
  const snapshot = await readTodosPrivate(options);
  const out = wire(snapshot, homesOf(options.home));
  const requests = PRIVATE.get(snapshot);
  if (requests) PRIVATE.set(out, requests);
  return out;
}

async function readTodosPrivate({
  home,
  tuxedo,
  timeout = 2000,
  now = Date.now(),
  timeZone,
  beforeLaunch,
  keyFor,
  stateDir,
} = {}) {
  const routeId = routeIdFor(stateDir);
  const bin = tuxedo || findTuxedo();
  if (!bin) return { error: "tuxedo not found" };
  const homeBefore = look({ folder: home, strict: false });
  if (!homeBefore) return { error: NO_GLOBAL, at: Number(now) };
  const read = await readRoutes({ home, tuxedo: bin, timeout });
  if (read.error) return { error: read.error };
  const homeAfter = look({ folder: home, strict: false });
  if (!homeAfter || homeAfter.id !== homeBefore.id) return { error: MOVED };
  const globalRows = cleaned(read.rows);
  if (!globalRows) return { error: CHANGED };

  let homeId = null;
  try {
    homeId = idOf(statSync(home));
  } catch {}
  const ctx = { homeId, timeout, hook: beforeLaunch, created: [], base: new Map() };
  const target = (route) => ({ folder: route.folder, file: route.file, strict: true });
  const homeTarget = { folder: home, strict: false };
  ctx.base.set(home, homeBefore.id);
  const refused = new Map();
  for (const route of read.routes) {
    const gate = admit(target(route), homeId);
    if (gate.reason) refused.set(route, gate.reason);
    else ctx.base.set(route.folder, gate.here.id);
  }

  const ran = await pool(read.routes, POOL, async (route) => {
    if (refused.has(route)) return { route, error: refused.get(route) };
    const got = await guarded(bin, target(route), "ls", ctx);
    if (got.error) return { route, error: got.error };
    const parsed = parseRows(got.out);
    return parsed ? { route, rows: parsed.filter(notRoute) } : { route, changed: true };
  });
  if (ran.some((r) => r.changed)) return { error: CHANGED };

  let sources = [
    { route: null, rows: globalRows.filter((r) => !r.contexts.includes("route")) },
    ...ran.filter((r) => r.rows),
  ];
  const index = () => {
    const known = new Map();
    for (const { rows } of sources)
      for (const row of rows)
        for (const id of rawTags(row.raw, "id"))
          if (!known.has(id)) known.set(id, row.done);
    return known;
  };
  let known = index();

  const wanted = new Set(
    sources.flatMap(({ rows }) =>
      rows.flatMap((r) => (r.done ? [] : rawTags(r.raw, "dep"))),
    ),
  );
  const missing = [...wanted].filter((id) => !known.has(id));
  if (missing.length) {
    const lists = [homeTarget, ...ran.filter((r) => r.rows).map((r) => target(r.route))];
    const all = await pool(lists, POOL, async (list) => {
      const got = await guarded(bin, list, "lsa", ctx);
      if (got.moved) return { moved: true };
      if (got.error === READ_ONLY_FAILED) return { fatal: got.error };
      if (got.error) return { failed: got.error };
      return parseListAll(got.out) ?? { changed: true };
    });
    const fatal = all.find((data) => data?.fatal);
    if (fatal) return { error: fatal.fatal };
    if (all.some((data) => data?.changed)) return { error: CHANGED };
    if (all[0]?.moved) return { error: MOVED };
    if (all[0]?.failed) return { error: all[0].failed };
    const lost = new Set();
    all.forEach((data, i) => {
      if (!data?.moved && !data?.failed) return;
      const entry = ran.find((r) => r.route.folder === lists[i].folder);
      entry.error = data.moved ? MOVED : data.failed;
      delete entry.rows;
      lost.add(entry);
    });
    if (lost.size) {
      sources = sources.filter((src) => !lost.has(src));
      known = index();
    }
    for (const data of all)
      for (const row of data?.done ? [...data.done, ...data.todo].filter(notRoute) : [])
        for (const id of rawTags(row.raw, "id"))
          if (wanted.has(id) && !known.has(id) && row.done) known.set(id, true);
  }

  const today = dayOf(now, timeZone);
  let order = 0;
  const items = [];
  const homes = homesOf(home);
  const origin = new Map();
  const idScopes = new Map();
  const idRows = [];
  for (const { route, rows } of sources) {
    const rid = route && routeId(route.folder);
    const where = route && { id: rid, tag: route.tag, name: route.name };
    const folders = route ? [route.folder, resolve(route.folder)] : [];
    for (const row of rows) {
      const { status, reason } = judge(row, today, known);
      const id = rawTags(row.raw, "id")[0] ?? null;
      const privateNote = rawTags(row.raw, "note")[0] ?? null;
      const found = { outside: false };
      const note = privateNote && scrubText(privateNote, folders, homes, found, false);
      const scrub = (value) => scrubText(value, folders, homes);
      const field = (value) => scrubText(value, folders, homes, undefined, false);
      const tagged = (key) => {
        const value = rawTags(row.raw, key)[0] ?? null;
        return value && field(value);
      };
      const item = {
        key: (route ? rid : "home") + "#" + row.n,
        route: where,
        n: row.n,
        raw: scrub(row.raw),
        done: row.done,
        priority: row.priority,
        created: row.created,
        completed: row.completed,
        projects: row.projects.map(field),
        contexts: row.contexts.map(field),
        due: row.due,
        rec: row.rec,
        t: row.t,
        id: id && field(id),
        deps: rawTags(row.raw, "dep").map(field),
        note,
        noteOutside: found.outside,
        noteKey: route && note && id && keyFor ? keyFor(id) : null,
        pr: tagged("pr"),
        report: tagged("report"),
        status,
        reason,
        order: order++,
      };
      items.push(item);
      if (id) {
        idScopes.set(id, new Set(idScopes.get(id)).add(route ? rid : PERSONAL));
        idRows.push({ item, id });
      }
      if (route) origin.set(item, { folder: route.folder, note: privateNote, id });
    }
  }
  for (const { item, id } of idRows) if (idScopes.get(id).size > 1) item.noteKey = null;
  items.sort(byRank);
  for (const item of items) delete item.order;
  const requests = items
    .filter((item) => item.noteKey && origin.has(item))
    .map((item) => origin.get(item))
    .map(({ id, folder, note }) => ({ ref: id, folder, path: note }));
  const snapshot = {
    at: Number(now),
    today,
    items,
    routes: ran.map(({ route, rows, error }) => ({
      id: routeId(route.folder),
      tag: route.tag,
      name: route.name,
      count: rows ? rows.length : 0,
      open: rows ? rows.filter((r) => !r.done).length : 0,
      ...(error ? { error } : {}),
    })),
    skipped: read.skipped,
    created: [...new Set(ctx.created)],
    personal: sources[0].rows.length,
    total: items.length,
  };
  PRIVATE.set(snapshot, requests);
  return snapshot;
}

const BAD_CHUNKS = "snapshot chunks inconsistent";

export function pack(snapshot) {
  const at = snapshot.at ?? Date.now();
  let shown = snapshot;
  let json = JSON.stringify(shown);
  const size = Buffer.byteLength(json);
  if (Math.ceil(size / 3) * 4 > MAX_CHUNKS * CHUNK) {
    shown = { error: TOO_LARGE, at, size, limit: LIMIT };
    json = JSON.stringify(shown);
  }
  const encoded = Buffer.from(json).toString("base64");
  const parts = encoded.match(new RegExp(".{1," + CHUNK + "}", "g"));
  const sid = checksum(encoded);
  return parts.map((part, i) => ({
    id: sid + "-" + i,
    text: [at, i, parts.length, shown.items?.length ?? 0, encoded.length, sid].join(":"),
    ...Object.fromEntries(
      part
        .match(new RegExp(".{1," + VALUE + "}", "g"))
        .map((value, j) => ["p" + j, value]),
    ),
  }));
}

export function unpack(chunks) {
  const heads = chunks.map((chunk) => {
    const f = typeof chunk?.text === "string" ? chunk.text.split(":") : [];
    const [at, i, total, items, length] = f.slice(0, 5).map(Number);
    if (
      f.length !== 6 ||
      !/^[0-9a-f]{12}$/.test(f[5]) ||
      ![at, i, total, items, length].every(Number.isInteger)
    )
      throw new Error(BAD_CHUNKS);
    return {
      chunk,
      key: [at, total, items, length, f[5]].join(":"),
      i,
      total,
      length,
      sid: f[5],
    };
  });
  const first = heads[0];
  if (
    !first ||
    heads.length !== first.total ||
    heads.some((h) => h.key !== first.key) ||
    new Set(heads.map((h) => h.i)).size !== heads.length ||
    heads.some((h) => h.i < 0 || h.i >= first.total)
  )
    throw new Error(BAD_CHUNKS);
  let encoded = "";
  for (const { chunk } of [...heads].sort((x, y) => x.i - y.i))
    for (let j = 0; chunk["p" + j] !== undefined; j++) encoded += chunk["p" + j];
  if (encoded.length !== first.length || checksum(encoded) !== first.sid)
    throw new Error(BAD_CHUNKS);
  return JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
}

export function createTodoFeed({
  home,
  tuxedo,
  timeout,
  now = () => Date.now(),
  timeZone,
  keyFor,
  stateDir,
} = {}) {
  let snapshot = null;
  let pending = null;
  const read = async () => {
    try {
      snapshot = await readTodos({
        home,
        tuxedo,
        timeout,
        now: now(),
        timeZone,
        keyFor,
        stateDir,
      });
    } catch {
      snapshot = { error: "todo read failed", at: now() };
    }
    return snapshot;
  };
  const refresh = () => {
    pending ??= read().finally(() => {
      pending = null;
    });
    return pending;
  };
  return {
    refresh,
    current: () =>
      snapshot && !pending ? Promise.resolve(snapshot) : (pending ?? refresh()),
  };
}

export function noteRequests(snapshot) {
  return PRIVATE.get(snapshot) ?? [];
}

const inside = (root, path) => path.startsWith(root + sep);

function resolveRoot(folder) {
  let repo;
  let plans;
  try {
    repo = real(folder);
    const docs = real(join(repo, "docs"));
    if (!statSync(docs).isDirectory()) return { none: true };
    if (!inside(repo, docs)) return { message: OUTSIDE };
    plans = real(join(docs, "plans"));
    if (!statSync(plans).isDirectory()) return { none: true };
  } catch {
    return { none: true };
  }
  if (!inside(repo, plans)) return { message: OUTSIDE };
  return { root: plans };
}

function checkFile(root, candidate, beforeStat) {
  let path;
  let st;
  try {
    path = real(candidate);
    if (!inside(root, path)) return { status: 403 };
    beforeStat?.(path);
    st = statSync(path);
  } catch {
    return { status: 404 };
  }
  if (!st.isFile() || extname(path) !== ".md") return { status: 403 };
  if (st.nlink > 1) return { status: 403 };
  if (st.size > MAX_BYTES) return { status: 413, st };
  return { path, st };
}

// Threat model. This protects against static symlinks, hard links, FIFOs and devices, and paths
// outside the roots: the file is re-resolved and must sit inside the root with the same dev and
// ino as the open descriptor, one link, no symlink. It does not defend against a concurrent
// process with Ed's privileges racing renames; that process already has his file access, and the
// helper only shows files to Ed. The bytes returned are those of the inode opened, not a snapshot.
function openChecked(root, checked, hooks) {
  hooks.beforeOpen?.(checked.path);
  let fd;
  try {
    fd = openSync(
      checked.path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch {
    return { status: 403 };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink > 1) return { status: 403 };
    if (st.ino !== checked.st.ino || st.dev !== checked.st.dev) return { status: 403 };
    let now;
    try {
      if (real(root) !== root) return { status: 403 };
      now = real(checked.path);
      if (now !== checked.path || !inside(root, now)) return { status: 403 };
      const again = statSync(now);
      const link = lstatSync(now);
      if (link.isSymbolicLink() || again.dev !== st.dev || again.ino !== st.ino)
        return { status: 403 };
    } catch {
      return { status: 403 };
    }
    if (st.size > MAX_BYTES) return { status: 413 };
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    for (;;) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (n === 0) break;
      length += n;
      if (length > MAX_BYTES) return { status: 413 };
    }
    return { text: buffer.subarray(0, length).toString("utf8") };
  } finally {
    closeSync(fd);
  }
}

function entriesOf(dir) {
  const names = [];
  let capped = false;
  let handle;
  try {
    handle = opendirSync(dir);
    for (;;) {
      const entry = handle.readSync();
      if (!entry) break;
      if (names.length >= MAX_ENTRIES) {
        capped = true;
        break;
      }
      names.push(entry.name);
    }
  } catch {
  } finally {
    try {
      handle?.closeSync();
    } catch {}
  }
  return { names: names.sort(), capped };
}

const RESPONSE_LIMIT = 760000;
const WRAP = 1.43;
const MAX_CHUNKS = 400;
const CHUNK = 3072;
const VALUE = 192;
const TOO_LARGE = "snapshot too large";
const LIMIT = ((MAX_CHUNKS * CHUNK) / 4) * 3;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(text) {
  let c = 0xffffffff;
  for (let i = 0; i < text.length; i++)
    c = CRC_TABLE[(c ^ text.charCodeAt(i)) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const checksum = (encoded) =>
  crc32(encoded).toString(16).padStart(8, "0") +
  (encoded.length & 0xffff).toString(16).padStart(4, "0");

const responseBytes = (rows) => Buffer.byteLength(JSON.stringify(rows));

function chunkRows(snapshot, at) {
  const encoded = Buffer.from(JSON.stringify(snapshot)).toString("base64");
  const parts = encoded.match(new RegExp(".{1," + CHUNK + "}", "g"));
  const sid = checksum(encoded);
  const count = (snapshot.routes || []).length;
  return parts.map((part, i) => ({
    id: sid + "-" + i,
    text: [at, i, parts.length, count, encoded.length, sid].join(":"),
    ...Object.fromEntries(
      part
        .match(new RegExp(".{1," + VALUE + "}", "g"))
        .map((value, j) => ["p" + j, value]),
    ),
  }));
}

export function packDocs(snapshot, { limit = RESPONSE_LIMIT } = {}) {
  const at = snapshot.at ?? Date.now();
  const rows = chunkRows(snapshot, at);
  if (rows.length <= MAX_CHUNKS && responseBytes(rows) <= limit) return rows;
  return chunkRows({ error: TOO_LARGE, at }, at);
}

const label = (value) => {
  const text = String(value ?? "");
  if (!/[\\/\\\\]/.test(text) && !text.startsWith("~")) return text;
  const last =
    text
      .split(/[\\/\\\\]+/)
      .filter(Boolean)
      .pop() || "";
  return last === "~" ? "route" : last || "route";
};

export function createDocs({
  home,
  tuxedo,
  timeout,
  beforeOpen,
  beforeStat,
  maxIds = MAX_IDS,
  noteTtl = NOTE_TTL,
  limit = RESPONSE_LIMIT,
  muse = null,
}) {
  const byId = new Map();
  const byKey = new Map();
  const noteLive = (entry) => entry.noteAt && Date.now() - entry.noteAt <= noteTtl;
  const drop = (key, entry) => {
    byKey.delete(key);
    byId.delete(entry.id);
  };
  const idFor = (folder, rel, note) => {
    const key = folder + "\0" + rel;
    let entry = byKey.get(key);
    if (!entry) {
      if (note) {
        for (const [k, e] of [...byKey]) if (!e.listed && !noteLive(e)) drop(k, e);
        if (byKey.size >= maxIds)
          for (const [k, e] of byKey) {
            if (!e.listed && e.noteAt) {
              drop(k, e);
              break;
            }
          }
        if (byKey.size >= maxIds) return null;
      }
      entry = {
        id: randomBytes(9).toString("base64url"),
        folder,
        rel,
        noteAt: 0,
        listed: false,
      };
      byKey.set(key, entry);
      byId.set(entry.id, entry);
    }
    if (note) entry.noteAt = Date.now();
    return entry.id;
  };
  const prune = (live) => {
    for (const [key, entry] of [...byKey]) {
      entry.listed = live.has(key);
      if (!entry.listed && !noteLive(entry)) drop(key, entry);
    }
    for (const [key, entry] of [...byKey]) {
      if (byKey.size <= maxIds) break;
      if (!entry.listed) drop(key, entry);
    }
  };
  const routes = () => readRoutes({ home, tuxedo, timeout });

  const probe = (root, rel) => {
    const checked = checkFile(root, join(root, rel), beforeStat);
    return checked.path || checked.status === 413
      ? { rel, name: basename(rel), size: checked.st.size, mtimeMs: checked.st.mtimeMs }
      : null;
  };
  // Each route gets floor(maxIds / routes) first (zero allowed); the rest goes in route order to missing handoffs, then human plans, then twins of kept plans. Equal handoff times: greatest filename within a route.
  const take = (folder, found, live, budget) => {
    const { rel, ...rest } = found;
    const key = folder + "\0" + rel;
    if (!live.has(key)) {
      if (budget.left <= 0) return null;
      budget.left--;
      live.add(key);
    }
    return { id: idFor(folder, rel, false), ...rest };
  };
  const item = (folder, root, rel, note) => {
    const found = probe(root, rel);
    if (!found) return null;
    const { rel: r, ...rest } = found;
    const id = idFor(folder, r, note);
    return id ? { id, ...rest } : null;
  };
  const routeIds = new Map();
  const routeId = (folder) => {
    let id = routeIds.get(folder);
    if (!id) {
      id = randomBytes(9).toString("base64url");
      routeIds.set(folder, id);
    }
    return id;
  };

  const describe = (route) => {
    const out = {
      tag: label(route.tag),
      name: label(route.name),
      route: routeId(route.folder),
      plans: [],
      handoff: null,
    };
    const cand = { route, out, slots: [], handoff: null };
    const found = resolveRoot(route.folder);
    if (found.message) out.message = found.message;
    if (!found.root) return cand;
    const { root } = found;
    const scan = entriesOf(root);
    if (scan.capped) out.truncated = true;
    for (const name of scan.names) {
      if (!name.endsWith(".human.md")) continue;
      if (cand.slots.length >= MAX_PLANS) {
        out.truncated = true;
        break;
      }
      const human = probe(root, name);
      if (!human) continue;
      const twin = probe(root, name.replace(/\.human\.md$/, ".md"));
      cand.slots.push({ human, twin, humanItem: null, twinItem: null });
    }
    let dir = null;
    try {
      dir = real(join(root, "handoffs"));
      if (!inside(root, dir) || !statSync(dir).isDirectory()) dir = null;
    } catch {}
    if (dir) {
      let best = null;
      const sweep = entriesOf(dir);
      if (sweep.capped) out.truncated = true;
      const files = sweep.names.filter((n) => n.endsWith(".md"));
      for (const name of files) {
        const entry = probe(root, "handoffs/" + name);
        if (!entry) continue;
        if (
          !best ||
          entry.mtimeMs > best.mtimeMs ||
          (entry.mtimeMs === best.mtimeMs && entry.name > best.name)
        )
          best = entry;
      }
      cand.handoff = best;
    }
    return cand;
  };

  const allocate = (cands, live) => {
    const share = Math.floor(maxIds / Math.max(1, cands.length));
    for (const c of cands) {
      const budget = { left: share };
      const { folder } = c.route;
      if (c.handoff) c.out.handoff = take(folder, c.handoff, live, budget);
      for (const s of c.slots) {
        s.humanItem = take(folder, s.human, live, budget);
        if (s.humanItem && s.twin) s.twinItem = take(folder, s.twin, live, budget);
      }
    }
    const spare = { left: maxIds - live.size };
    for (const c of cands)
      if (c.handoff && !c.out.handoff)
        c.out.handoff = take(c.route.folder, c.handoff, live, spare);
    for (const c of cands)
      for (const s of c.slots)
        if (!s.humanItem) s.humanItem = take(c.route.folder, s.human, live, spare);
    for (const c of cands)
      for (const s of c.slots)
        if (s.humanItem && s.twin && !s.twinItem)
          s.twinItem = take(c.route.folder, s.twin, live, spare);
    let omitted = 0;
    for (const c of cands) {
      if (c.handoff && !c.out.handoff) omitted++;
      for (const s of c.slots) {
        if (!s.humanItem) omitted++;
        else if (s.twin && !s.twinItem) omitted++;
      }
      c.out.plans = c.slots
        .filter((s) => s.humanItem)
        .map((s) => ({ ...s.humanItem, twin: s.twinItem }));
    }
    return omitted;
  };

  const readEntry = (entry) => {
    const found = resolveRoot(entry.folder);
    if (!found.root) return { status: 403 };
    const checked = checkFile(found.root, join(found.root, entry.rel), beforeStat);
    if (!checked.path) return { status: checked.status };
    const opened = openChecked(found.root, checked, { beforeOpen });
    if (opened.status) return { status: opened.status };
    return { status: 200, name: basename(entry.rel), text: opened.text };
  };

  let flight = null;
  const scan = async () => {
    const read = await routes();
    if (read.error) return { error: read.error };
    const live = new Set();
    const cands = read.routes.map(describe);
    for (const [key, entry] of [...byKey])
      if (!entry.listed && !noteLive(entry)) drop(key, entry);
    const omitted = allocate(cands, live);
    const described = cands.map((c) => c.out);
    const current = new Set(read.routes.map((r) => r.folder));
    for (const folder of [...routeIds.keys()])
      if (!current.has(folder)) routeIds.delete(folder);
    prune(live);
    const ok = (x) => x && byId.has(x.id);
    for (const r of described) {
      r.plans = r.plans.filter(ok);
      for (const p of r.plans) if (p.twin && !ok(p.twin)) p.twin = null;
      if (r.handoff && !ok(r.handoff)) r.handoff = null;
    }
    const out = {
      routes: described,
      skipped: read.skipped.map(({ name, reason }) => ({ name: label(name), reason })),
    };
    if (omitted || described.some((r) => r.truncated))
      Object.assign(out, { truncated: true, omitted });
    return out;
  };

  const secret = randomBytes(32);
  const keyFor = (ref) =>
    typeof ref === "string" && ref.length > 0 && !ref.includes("\0")
      ? createHmac("sha256", secret).update(ref).digest("hex").slice(0, 16)
      : null;

  const noteIn = (read, folder, notePath) => {
    const outside = { outside: true, path: notePath };
    if (typeof notePath !== "string" || !notePath) return outside;
    if (read.error || !read.routes.some((r) => r.folder === folder)) return outside;
    const found = resolveRoot(folder);
    if (!found.root) return outside;
    const { root } = found;
    const raws = new Set([notePath]);
    try {
      raws.add(decodeURIComponent(notePath));
    } catch {}
    for (const raw of raws) {
      const expanded =
        raw === "~" || raw.startsWith("~/") ? join(home, raw.slice(1)) : raw;
      const lexical = resolve(folder, expanded);
      let rel = null;
      try {
        const target = real(lexical);
        if (inside(root, target)) rel = relative(root, target);
      } catch {}
      if (!rel) continue;
      const entry = item(folder, root, rel.split(sep).join("/"), true);
      if (entry?.id) return { id: entry.id, name: entry.name };
    }
    return outside;
  };

  const withText = (found, base) => {
    const entry = byId.get(found.id);
    const out = {
      ...base,
      where: "docs/plans/" + (entry ? entry.rel : found.name),
      text: null,
    };
    return { out, entry };
  };

  const museToken = muse ? randomBytes(32).toString("hex") : null;
  const numbers = new Map();
  const running = new Map();
  const digest = (text) => createHash("sha256").update(String(text)).digest();
  const museReason = () => {
    try {
      accessSync(muse.bun, constants.X_OK);
    } catch {
      return "bun is not installed at " + muse.bun;
    }
    try {
      accessSync(muse.script, constants.R_OK);
    } catch {
      return "Muse is not installed at " + muse.script;
    }
    return null;
  };
  const issue = (id) => {
    const now = Date.now();
    for (const [n, v] of numbers) {
      if (now - v.at <= muse.ttl && numbers.size < MUSE_MAX_NUMBERS) break;
      numbers.delete(n);
    }
    const n = randomBytes(12).toString("base64url");
    numbers.set(n, { id, at: now });
    return n;
  };
  const museTarget = (entry) => {
    const found = resolveRoot(entry.folder);
    if (!found.root) return null;
    const { root } = found;
    if (entry.rel.includes("/") || !entry.rel.endsWith(".md")) return null;
    if (entry.rel.endsWith(".human.md")) return null;
    const lexical = join(root, entry.rel);
    try {
      if (lstatSync(lexical).isSymbolicLink()) return null;
    } catch {
      return null;
    }
    const checked = checkFile(root, lexical, beforeStat);
    if (!checked.path || checked.path !== lexical) return null;
    const twin = checkFile(root, join(root, entry.rel.replace(/\.md$/, ".human.md")));
    if (!twin.path && !twin.st) return null;
    return checked.path;
  };
  const identity = (path) => {
    try {
      const st = statSync(path);
      return real(path) + "\0" + st.dev + "\0" + st.ino;
    } catch {
      return null;
    }
  };
  const museStop = (rec) => {
    rec.child.stdin?.destroy();
    rec.child.kill("SIGTERM");
  };
  const museStart = (path) => {
    const child = execFile(
      process.execPath,
      [museHelperFile, LIFELINE, path],
      {
        maxBuffer: 1024 * 1024,
        killSignal: "SIGKILL",
        detached: true,
        env: { ...process.env, MITO_MUSE_BUN: muse.bun, MITO_MUSE: muse.script },
      },
      () => {
        if (running.get(path) === rec) running.delete(path);
      },
    );
    const rec = { child, url: null, ready: null, result: null };
    rec.ready = new Promise((resolve) => {
      let seen = "";
      const timer = setTimeout(() => finish(null), muse.urlWait);
      const finish = (url) => {
        clearTimeout(timer);
        rec.url ??= url;
        if (!url) {
          museStop(rec);
          if (running.get(path) === rec) running.delete(path);
        }
        resolve(url);
      };
      child.stderr.on("data", (chunk) => {
        if (rec.url) return;
        seen += chunk;
        const end = seen.indexOf("\n");
        if (end >= 0)
          finish(
            MUSE_URL.test(seen.slice(0, end).trim()) ? seen.slice(0, end).trim() : null,
          );
        else if (seen.length > 4096) finish(null);
      });
      child.once("error", () => finish(null));
      child.once("close", () => finish(null));
    });
    running.set(path, rec);
    return rec;
  };
  const museLaunch = async (entry) => {
    const path = museTarget(entry);
    if (!path) return { status: 403 };
    let rec = running.get(path);
    const already = Boolean(rec);
    if (!rec) {
      if (running.size >= MUSE_MAX_RUNNING) return { status: 429 };
      rec = museStart(path);
    }
    if (!already) {
      const before = identity(path);
      rec.result = (async () => {
        const url = await rec.ready;
        if (!url) return { status: 502 };
        const now = museTarget(entry);
        if (!before || now !== path || identity(path) !== before) {
          museStop(rec);
          if (running.get(path) === rec) running.delete(path);
          return { status: 409 };
        }
        return { status: 200, url };
      })();
    }
    const got = await rec.result;
    return got.status === 200 ? { ...got, already } : got;
  };

  let snapFlight = null;
  const build = async (notes) => {
    const listed = await (notes.length
      ? scan()
      : (flight ?? (flight = scan().finally(() => (flight = null)))));
    if (listed.error) return { at: Date.now(), error: listed.error };
    const at = Date.now();
    const jobs = new Map();
    const place = (found) => {
      const entry = byId.get(found.id);
      const out = {
        ...found,
        where: "docs/plans/" + (entry ? entry.rel : found.name),
        text: null,
      };
      jobs.set(out, entry);
      return out;
    };
    const routesOut = listed.routes.map((r) => {
      const plans = r.plans.map((p) => {
        const plan = place(p);
        plan.twin = p.twin ? place(p.twin) : null;
        return plan;
      });
      return { ...r, plans, handoff: r.handoff ? place(r.handoff) : null };
    });
    const reason = muse ? museReason() : null;
    if (muse && !reason)
      for (const r of routesOut)
        for (const p of r.plans) if (p.twin) p.twin.n = issue(p.twin.id);
    const known = new Set();
    for (const out of jobs.keys()) known.add(out.id);
    if (notes.length) {
      const read = await routes();
      const byRoute = new Map(listed.routes.map((r, i) => [r.route, routesOut[i]]));
      const asked = notes
        .map((note) => ({ ...note, key: keyFor(note.ref) }))
        .filter((note) => note.key !== null);
      const counts = new Map();
      for (const note of asked) counts.set(note.key, (counts.get(note.key) || 0) + 1);
      const said = new Set();
      asked.forEach((note) => {
        const key = note.key;
        const target = byRoute.get(routeIds.get(note.folder));
        if (!target) return;
        if (counts.get(key) > 1) {
          if (said.has(key)) return;
          said.add(key);
          target.notes ??= [];
          return target.notes.push({ key, ambiguous: true });
        }
        const got = noteIn(read, note.folder, note.path);
        target.notes ??= [];
        if (!got.id) return target.notes.push({ key, outside: true });
        if (known.has(got.id)) return target.notes.push({ key, id: got.id });
        known.add(got.id);
        const out = place({ id: got.id, name: got.name });
        target.notes.push({ key, ...out });
        jobs.set(target.notes[target.notes.length - 1], jobs.get(out));
        jobs.delete(out);
      });
    }
    const order = [
      ...routesOut.flatMap((r) => (r.handoff ? [r.handoff] : [])),
      ...routesOut.flatMap((r) => r.plans),
      ...routesOut.flatMap((r) => r.plans.flatMap((p) => (p.twin ? [p.twin] : []))),
      ...routesOut.flatMap((r) => r.notes || []).filter((n) => jobs.has(n)),
    ];
    const candidates = [];
    for (const out of order) {
      const got = readEntry(jobs.get(out));
      if (got.status === 413) out.tooLarge = "file";
      else if (got.status !== 200) out.unreadable = got.status;
      else {
        out.tooLarge = "budget";
        candidates.push({ out, text: got.text });
      }
    }
    const snapshot = {
      at,
      routes: routesOut,
      skipped: listed.skipped.map(({ name, reason }) => ({ name: label(name), reason })),
    };
    if (muse) snapshot.muse = reason ? { reason } : { token: museToken };
    if (listed.truncated)
      Object.assign(snapshot, { truncated: true, omitted: listed.omitted });
    const guide = Math.floor(limit / WRAP);
    let size = Buffer.byteLength(JSON.stringify(snapshot));
    if (size > guide) return { at, error: TOO_LARGE };
    for (const c of candidates) {
      const cost = Buffer.byteLength(JSON.stringify(c.text)) - 4 - 20;
      if (size + cost > guide) continue;
      size += cost;
      c.out.text = c.text;
      delete c.out.tooLarge;
    }
    const over = () => {
      const rows = chunkRows(snapshot, at);
      return rows.length > MAX_CHUNKS || responseBytes(rows) > limit;
    };
    for (let i = candidates.length - 1; i >= 0 && over(); i--) {
      const c = candidates[i];
      if (c.out.text == null) continue;
      c.out.text = null;
      c.out.tooLarge = "budget";
    }
    return over() ? { at, error: TOO_LARGE } : snapshot;
  };

  return {
    size: () => byKey.size,
    keyFor,

    async openInMuse({ token, id, n }) {
      if (!muse || museReason()) return { status: 403 };
      const given = digest(token);
      if (typeof token !== "string" || !timingSafeEqual(given, digest(museToken)))
        return { status: 403 };
      const entry = typeof id === "string" ? byId.get(id) : undefined;
      const issued = typeof n === "string" ? numbers.get(n) : undefined;
      if (!entry || !entry.listed || !issued || issued.id !== id) return { status: 403 };
      numbers.delete(n);
      if (Date.now() - issued.at > muse.ttl) return { status: 403 };
      const read = await routes();
      if (read.error || !read.routes.some((r) => r.folder === entry.folder))
        return { status: 403 };
      return museLaunch(entry);
    },

    stopMuse() {
      for (const rec of running.values()) museStop(rec);
      running.clear();
    },

    list() {
      flight ??= scan().finally(() => {
        flight = null;
      });
      return flight;
    },

    async read(id) {
      const entry = typeof id === "string" ? byId.get(id) : undefined;
      if (!entry || (!entry.listed && !noteLive(entry))) return { status: 404 };
      const read = await routes();
      if (read.error) return { status: 503, message: read.error };
      if (!read.routes.some((r) => r.folder === entry.folder)) return { status: 404 };
      return readEntry(entry);
    },

    async note(folder, notePath) {
      if (typeof notePath !== "string" || !notePath)
        return { outside: true, path: notePath };
      return noteIn(await routes(), folder, notePath);
    },

    snapshot({ notes = [] } = {}) {
      if (notes.length) return build(notes);
      snapFlight ??= build([]).finally(() => {
        snapFlight = null;
      });
      return snapFlight;
    },
  };
}

export const JSON_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'; default-src 'none'",
};

export function hostOk(req, port) {
  const hosts = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2)
    if (req.rawHeaders[i].toLowerCase() === "host") hosts.push(req.rawHeaders[i + 1]);
  return hosts.length === 1 && hosts[0] === "127.0.0.1:" + port;
}

export function crossSite(req) {
  return req.rawHeaders.some(
    (header, i) =>
      i % 2 === 0 && /^(origin|referer|sec-fetch-site|sec-fetch-dest)$/i.test(header),
  );
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(real(process.argv[1])).href;

if (isMain && process.argv[2] === LIFELINE) {
  const given = process.argv.slice(3);
  const target = given[0];
  let valid = given.length === 1 && typeof target === "string" && isAbsolute(target);
  if (valid)
    try {
      valid = real(target) === target;
    } catch {
      valid = false;
    }
  if (!valid) {
    process.stderr.write(
      "usage: " + LIFELINE + " <absolute real path of the plan file>\n",
    );
    process.exit(2);
  }
  const [bin, args] = museArgv(museFromEnv(), target);
  const kill = () => {
    child.kill("SIGKILL");
    try {
      process.kill(-process.pid, "SIGKILL");
    } catch {}
    process.exit(1);
  };
  const child = spawn(bin, args, { stdio: ["ignore", "inherit", "inherit"] });
  child.once("error", kill);
  child.once("exit", (code) => process.exit(code ?? 1));
  process.once("SIGTERM", kill);
  process.once("SIGHUP", kill);
  process.stdin.once("end", kill);
  process.stdin.once("close", kill);
  process.stdin.once("error", kill);
  process.stdin.resume();
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) kill();
  }, 500);
} else if (isMain) {
  const names = process.argv.slice(2);
  if (names.length === 0) process.exit(0);

  const port = Number(process.env.MITO_HELPER_PORT || 48792);
  const routes = { todo: "todo", docs: "docs", muse: "muse" };
  const museOn = names.includes("docs") && names.includes("muse");
  const docs = names.includes("docs")
    ? createDocs({ home: process.env.HOME, muse: museOn ? museFromEnv() : null })
    : null;
  const stop = () => {
    docs?.stopMuse();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  process.on("SIGINT", stop);
  process.on("exit", () => docs?.stopMuse());
  const parent = Number(process.env.EMPRYO_PARENT_PID);
  if (docs && Number.isInteger(parent) && parent > 1)
    setInterval(() => {
      try {
        process.kill(parent, 0);
      } catch (error) {
        if (error.code === "ESRCH") stop();
      }
    }, 2000).unref();
  const feed = names.includes("todo")
    ? createTodoFeed({
        home: process.env.HOME,
        keyFor: docs?.keyFor,
        stateDir: defaultStateDir(),
      })
    : null;
  if (feed) {
    feed.refresh();
    setInterval(() => feed.refresh(), 15000);
  }

  createServer(async (req, res) => {
    const send = (status, body = "") => {
      res.writeHead(status, JSON_HEADERS);
      res.end(body && JSON.stringify(body));
    };
    try {
      const { pathname } = new URL(req.url, "http://127.0.0.1");
      if (museOn && pathname === "/muse/open") {
        if (req.method !== "POST") return send(405);
        if (!hostOk(req, port) || crossSite(req)) return send(403);
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 2048) return send(403);
        }
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return send(403);
        }
        const got = await docs.openInMuse({
          token: req.headers["x-mito-token"],
          id: body?.id,
          n: body?.n,
        });
        return got.status === 200
          ? send(200, { ok: true, url: got.url, already: got.already })
          : send(got.status);
      }
      if (req.method !== "GET") return send(405);
      if (!hostOk(req, port)) return send(403);
      if (crossSite(req)) return send(403);
      if (feed && pathname === "/todo") {
        const chunks = pack(
          new URL(req.url, "http://127.0.0.1").searchParams.get("refresh") === "1"
            ? await feed.refresh()
            : await feed.current(),
        );
        res.writeHead(200, JSON_HEADERS);
        res.write("[");
        chunks.forEach((chunk, i) => res.write((i ? "," : "") + JSON.stringify(chunk)));
        return res.end("]");
      }
      if (docs && pathname === "/docs")
        return send(
          200,
          packDocs(
            await docs.snapshot({
              notes: feed ? noteRequests(await feed.current()) : [],
            }),
          ),
        );
      const doc = docs && /^\/docs\/([A-Za-z0-9_-]{12,})$/.exec(pathname);
      if (doc) {
        const got = await docs.read(doc[1]);
        return got.status === 200
          ? send(200, { name: got.name, text: got.text })
          : send(got.status);
      }
      send(404);
    } catch {
      send(500);
    }
  }).listen(port, "127.0.0.1");
}
