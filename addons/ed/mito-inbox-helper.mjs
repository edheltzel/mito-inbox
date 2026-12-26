import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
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
import { pathToFileURL } from "node:url";

const MAX_BYTES = 512 * 1024;
const MAX_IDS = 2000;
const MAX_ENTRIES = 1000;
const MAX_PLANS = 200;
const NOTE_TTL = 10 * 60 * 1000;
const OUTSIDE = "Plans folder is outside the project";
const real = realpathSync.native;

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

function readOnly(tuxedo, args) {
  // MITO_TUXEDO_SANDBOX swaps the sandbox binary for tests and checks. It does not
  // weaken the guarantee: findTuxedo resolves tuxedo from PATH, so whoever controls
  // this environment already controls which tuxedo runs.
  const sandbox = process.env.MITO_TUXEDO_SANDBOX || SANDBOX_EXEC;
  try {
    accessSync(tuxedo, constants.X_OK);
  } catch {
    return { error: "tuxedo not found" };
  }
  try {
    accessSync(sandbox, constants.X_OK);
  } catch {
    return { error: READ_ONLY_FAILED };
  }
  return { file: sandbox, args: ["-p", DENY_WRITES, tuxedo, ...args] };
}

const sandboxRefused = (error, stderr) =>
  error.code === 71 && /sandbox_apply|sandbox-exec:/.test(String(stderr));

function runTuxedo(tuxedo, dir, args, timeout) {
  const launch = readOnly(tuxedo, args);
  if (launch.error) return Promise.resolve({ error: launch.error });
  return new Promise((done) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(value);
    };
    const child = execFile(
      launch.file,
      launch.args,
      {
        cwd: dir,
        env: {
          ...process.env,
          TODO_FILE: join(dir, "todo.txt"),
          DONE_FILE: join(dir, "done.txt"),
        },
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) return finish({ out: stdout });
        if (sandboxRefused(error, stderr)) return finish({ error: READ_ONLY_FAILED });
        if (error.code === "ENOENT") return finish({ error: "tuxedo not found" });
        finish({ error: "tuxedo failed" });
      },
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ error: "tuxedo timed out" });
    }, timeout);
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
  if (st.size > MAX_BYTES) return { status: 413 };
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

export function createDocs({
  home,
  tuxedo,
  timeout,
  beforeOpen,
  beforeStat,
  maxIds = MAX_IDS,
  noteTtl = NOTE_TTL,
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
    return checked.path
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
      tag: route.tag,
      name: route.name,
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
      skipped: read.skipped.map(({ name, reason }) => ({ name, reason })),
    };
    if (omitted || described.some((r) => r.truncated))
      Object.assign(out, { truncated: true, omitted });
    return out;
  };

  return {
    size: () => byKey.size,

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
      const found = resolveRoot(entry.folder);
      if (!found.root) return { status: 403 };
      const checked = checkFile(found.root, join(found.root, entry.rel), beforeStat);
      if (!checked.path) return { status: checked.status };
      const opened = openChecked(found.root, checked, { beforeOpen });
      if (opened.status) return { status: opened.status };
      return { status: 200, name: basename(entry.rel), text: opened.text };
    },

    async note(folder, notePath) {
      const outside = { outside: true, path: notePath };
      if (typeof notePath !== "string" || !notePath) return outside;
      const read = await routes();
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

if (isMain) {
  const names = process.argv.slice(2);
  if (names.length === 0) process.exit(0);

  const port = Number(process.env.MITO_HELPER_PORT || 48792);
  const routes = { todo: "todo", docs: "docs", muse: "muse" };
  const docs = names.includes("docs") ? createDocs({ home: process.env.HOME }) : null;

  createServer(async (req, res) => {
    const send = (status, body = "") => {
      res.writeHead(status, JSON_HEADERS);
      res.end(body && JSON.stringify(body));
    };
    try {
      if (req.method !== "GET") return send(405);
      if (!hostOk(req, port)) return send(403);
      if (crossSite(req)) return send(403);
      const { pathname } = new URL(req.url, "http://127.0.0.1");
      if (docs && pathname === "/docs") return send(200, await docs.list());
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
