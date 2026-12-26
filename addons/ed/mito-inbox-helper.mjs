import { createServer } from "node:http";
import { execFile, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  openSync,
  opendirSync,
  lstatSync,
  readSync,
  realpathSync,
  statSync,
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
      if (docs && pathname === "/docs") return send(200, packDocs(await docs.snapshot()));
      const doc = docs && /^\/docs\/([A-Za-z0-9_-]{12,})$/.exec(pathname);
      if (doc) {
        const got = await docs.read(doc[1]);
        return got.status === 200
          ? send(200, { name: got.name, text: got.text })
          : send(got.status);
      }
      const name = routes[pathname.slice(1)];
      if (!name || name === "docs" || !names.includes(name)) return send(404);
      send(200, { stub: "U12 slot", add_on: name, items: [] });
    } catch {
      send(500);
    }
  }).listen(port, "127.0.0.1");
}
