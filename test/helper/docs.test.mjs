import { PASSTHROUGH } from "./sandbox.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  appendFileSync,
  linkSync,
  readdirSync,
  utimesSync,
} from "node:fs";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request, createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import {
  readRoutes,
  createDocs,
  injectSandbox,
} from "../../addons/ed/mito-inbox-helper.mjs";

const worlds = [];
const children = new Set();
const PLACES = new URL("./", import.meta.url).pathname;

after(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((done) => child.once("close", done));
      child.kill("SIGKILL");
      await closed;
    }
  }
  for (const root of worlds) rmSync(root, { recursive: true, force: true });
});

const HELPER = new URL("../../addons/ed/mito-inbox-helper.mjs", import.meta.url).pathname;

const row = (raw, n) => ({
  n,
  raw,
  done: raw.startsWith("x "),
  projects: [...raw.matchAll(/(?:^| )\+(\S+)/g)].map((m) => m[1]),
  contexts: [...raw.matchAll(/(?:^| )@(\S+)/g)].map((m) => m[1]),
});

function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mito-docs-")));
  worlds.push(root);
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(home, "todo.txt"), "");
  writeFileSync(join(home, "done.txt"), "");
  const standin = join(bin, "tuxedo");
  writeFileSync(
    standin,
    "#!" +
      process.execPath +
      String.raw`
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify({ cwd: process.cwd(), todo: process.env.TODO_FILE, done: process.env.DONE_FILE, args: process.argv.slice(2) }) + "\n");
const mode = fs.existsSync(path.join(__dirname, "mode")) ? fs.readFileSync(path.join(__dirname, "mode"), "utf8") : "";
if (mode === "garbage") { process.stdout.write("not json"); process.exit(0); }
if (mode === "hang") { process.on("SIGTERM", () => {}); fs.writeFileSync(path.join(__dirname, "pid"), String(process.pid)); setInterval(() => {}, 1000); return; }
if (mode === "slow") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); process.stdout.write(fs.readFileSync(process.env.TODO_FILE + ".json", "utf8")); process.exit(0); }
if (mode === "shape") { process.stdout.write('{"tasks":[]}'); process.exit(0); }
process.stdout.write(fs.readFileSync(process.env.TODO_FILE + ".json", "utf8"));
`,
  );
  chmodSync(standin, 0o755);
  const rows = [];
  const w = {
    root,
    home,
    bin,
    standin,
    rows,
    sync() {
      writeFileSync(
        join(home, "todo.txt.json"),
        JSON.stringify(rows.map((r, i) => ({ ...r, n: i + 1 }))),
      );
    },
    calls() {
      const f = join(bin, "calls.log");
      return existsSync(f)
        ? readFileSync(f, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [];
    },
    mode(m) {
      writeFileSync(join(bin, "mode"), m);
    },
    repo(name, files = {}) {
      const folder = join(root, "repos", name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "todo.txt"), "");
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(join(folder, rel, ".."), { recursive: true });
        writeFileSync(join(folder, rel), text);
      }
      return folder;
    },
    route(folder, { done = false, name = "Demo", tag = "demo" } = {}) {
      const encoded = (folder + "/todo.txt").split(" ").join("%20");
      rows.push(
        row(
          (done ? "x 2026-12-01 2026-11-01 " : "2026-11-01 ") +
            name +
            " +" +
            tag +
            " @route todo:" +
            encoded,
          0,
        ),
      );
      w.sync();
    },
    docs(extra = {}) {
      return createDocs({ home, tuxedo: standin, ...extra });
    },
  };
  w.sync();
  return w;
}

const PLAN = "plan text\n";
const planFiles = {
  "docs/plans/a.human.md": "# A human\n",
  "docs/plans/a.md": "# A full\n",
  "docs/plans/handoffs/2026-12-25-old.md": "old\n",
  "docs/plans/handoffs/2026-12-26-new.md": "new\n",
};
const firstRoute = async (d) => (await d.list()).routes[0];
const idOf = (route, name) => route.plans.find((p) => p.name === name);

test("route reader: one global read, cwd home, both files named", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.error, undefined);
  assert.deepEqual(
    out.routes.map((r) => r.folder),
    [repo],
  );
  assert.equal(out.routes[0].tag, "demo");
  assert.equal(out.routes[0].name, "Demo");
  const calls = w.calls();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    cwd: w.home,
    todo: join(w.home, "todo.txt"),
    done: join(w.home, "done.txt"),
    args: ["--json", "ls"],
  });
});

test("route reader: a space in a path is decoded; an unencoded space is cut and skipped", async () => {
  const w = world();
  const repo = w.repo("AI visibility", planFiles);
  w.route(repo);
  w.rows.push(
    row(
      "2026-11-01 KiZAN +kizan @route todo:" +
        join(w.root, "repos", "KiZAN work") +
        "/todo.txt",
      0,
    ),
  );
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.deepEqual(
    out.routes.map((r) => r.folder),
    [repo],
  );
  assert.equal(out.skipped.length, 1);
});

test("route reader: a missing todo.txt is skipped and reported, the others still read", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(join(w.root, "repos", "gone"), { tag: "gone" });
  w.route(repo);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.deepEqual(
    out.routes.map((r) => r.folder),
    [repo],
  );
  assert.equal(out.skipped.length, 1);
  assert.match(out.skipped[0].reason, /missing/);
});

test("route reader: completed routes, ordinary tasks and the global list itself are not routes", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  const finished = w.repo("old");
  w.route(finished, { done: true, tag: "old" });
  w.rows.push(row("2026-11-01 Buy milk +home", 0));
  w.rows.push(row("2026-11-01 Home +home @route todo:" + join(w.home, "todo.txt"), 0));
  w.route(repo);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.deepEqual(
    out.routes.map((r) => r.folder),
    [repo],
  );
});

test("route reader: relative paths, wrong file names and bad escapes are skipped", async () => {
  const w = world();
  w.rows.push(row("2026-11-01 A +a @route todo:relative/todo.txt", 0));
  w.rows.push(row("2026-11-01 B +b @route todo:" + w.root + "/repos/b/other.txt", 0));
  w.rows.push(row("2026-11-01 C +c @route todo:%E0%A4%A/todo.txt", 0));
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes.length, 0);
  assert.equal(out.skipped.length, 3);
});

test("route reader: tuxedo is only ever run with cwd home, never for a route", async () => {
  const w = world();
  w.route(w.repo("a", planFiles));
  w.route(w.repo("b", planFiles), { tag: "b" });
  const d = w.docs();
  await d.list();
  const r = await firstRoute(d);
  await d.read(idOf(r, "a.human.md").id);
  for (const c of w.calls()) assert.equal(c.cwd, w.home);
});

test("route reader: missing tuxedo, bad JSON and a changed shape give an error, not partial data", async () => {
  const w = world();
  w.route(w.repo("a", planFiles));
  const none = await readRoutes({ home: w.home, tuxedo: join(w.bin, "nope") });
  assert.match(none.error, /tuxedo/);
  w.mode("garbage");
  assert.equal(
    (await readRoutes({ home: w.home, tuxedo: w.standin })).error,
    "tuxedo output changed",
  );
  w.mode("shape");
  assert.equal(
    (await readRoutes({ home: w.home, tuxedo: w.standin })).error,
    "tuxedo output changed",
  );
});

test("docs: lists plans with twin, the newest handoff, and ids that carry no path", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.folder, undefined);
  assert.deepEqual(
    r.plans.map((p) => p.name),
    ["a.human.md"],
  );
  assert.equal(r.plans[0].twin.name, "a.md");
  assert.equal(r.handoff.name, "2026-12-26-new.md");
  const ids = [r.plans[0].id, r.plans[0].twin.id, r.handoff.id];
  for (const id of ids) {
    assert.match(id, /^[A-Za-z0-9_-]{12,}$/);
    assert.ok(!id.includes("mito") && !id.includes("plans"));
  }
  assert.equal(new Set(ids).size, 3);
  assert.equal((await d.read(r.plans[0].id)).text, "# A human\n");
  assert.equal((await d.read(r.plans[0].twin.id)).text, "# A full\n");
  assert.equal((await d.read(r.handoff.id)).text, "new\n");
  assert.equal((await firstRoute(d)).plans[0].id, r.plans[0].id);
  assert.equal(JSON.stringify([r.plans, r.handoff]).includes(repo), false);
});

test("docs: only ids are read, never paths", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  const d = w.docs();
  await d.list();
  for (const bad of ["/etc/passwd", "../x", "a.human.md", "", undefined, 12])
    assert.equal((await d.read(bad)).status, 404);
});

test("P3A: docs/plans is a symlink out of the repo: nothing listed, nothing read", async () => {
  const w = world();
  const repo = w.repo("mito", {});
  const out = join(w.root, "elsewhere");
  mkdirSync(out);
  writeFileSync(join(out, "x.human.md"), "secret");
  writeFileSync(join(out, "x.md"), "secret");
  mkdirSync(join(repo, "docs"));
  symlinkSync(out, join(repo, "docs", "plans"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.plans.length, 0);
  assert.equal(r.handoff, null);
  assert.equal(r.message, "Plans folder is outside the project");
  assert.equal((await d.note(repo, "docs/plans/x.md")).outside, true);
});

test("P3B: docs is a symlink out of the repo: the same", async () => {
  const w = world();
  const repo = w.repo("mito", {});
  const out = join(w.root, "elsewhere");
  mkdirSync(join(out, "plans"), { recursive: true });
  writeFileSync(join(out, "plans", "x.human.md"), "secret");
  symlinkSync(out, join(repo, "docs"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.plans.length, 0);
  assert.equal(r.message, "Plans folder is outside the project");
  assert.equal((await d.note(repo, "docs/plans/x.human.md")).outside, true);
});

test("P3C: docs/plans is a symlink to another folder inside the repo: allowed", async () => {
  const w = world();
  const repo = w.repo("mito", {
    "elsewhere/a.human.md": "inside\n",
    "elsewhere/handoffs/h.md": "h\n",
  });
  mkdirSync(join(repo, "docs"));
  symlinkSync(join(repo, "elsewhere"), join(repo, "docs", "plans"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.message, undefined);
  assert.deepEqual(
    r.plans.map((p) => p.name),
    ["a.human.md"],
  );
  assert.equal((await d.read(r.plans[0].id)).text, "inside\n");
  assert.equal(r.handoff.name, "h.md");
});

test("P3: docs/plans or the repo itself being the same folder is not strictly inside", async () => {
  const w = world();
  const repo = w.repo("mito", {});
  mkdirSync(join(repo, "docs"));
  symlinkSync(repo, join(repo, "docs", "plans"));
  w.route(repo);
  const r = await firstRoute(w.docs());
  assert.equal(r.plans.length, 0);
  assert.equal(r.message, "Plans folder is outside the project");
});

test("P30: a note with .. is shown as text only", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  writeFileSync(join(w.root, "repos", "secret.md"), "s");
  w.route(repo);
  const d = w.docs();
  const n = await d.note(repo, "../secret.md");
  assert.equal(n.outside, true);
  assert.equal(n.id, undefined);
  assert.equal((await d.note(repo, "docs/plans/../../../secret.md")).outside, true);
});

test("P31: an encoded .. in a note is shown as text only", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  writeFileSync(join(w.root, "repos", "secret.md"), "s");
  w.route(repo);
  const d = w.docs();
  for (const p of [
    "docs/plans/%2e%2e/%2e%2e/../secret.md",
    "%2e%2e/secret.md",
    "docs%2fplans%2f..%2f..%2f..%2fsecret.md",
  ])
    assert.equal((await d.note(repo, p)).outside, true, p);
});

test("P32: a note to ~/.ssh/x.md is shown as text only", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  mkdirSync(join(w.home, ".ssh"));
  writeFileSync(join(w.home, ".ssh", "x.md"), "key");
  w.route(repo);
  const d = w.docs();
  for (const p of ["~/.ssh/x.md", join(w.home, ".ssh", "x.md")]) {
    const n = await d.note(repo, p);
    assert.equal(n.outside, true);
    assert.equal(n.id, undefined);
  }
});

test("P33: a note to Markdown elsewhere in a routed repo is text only; inside the plans folder it opens", async () => {
  const w = world();
  const repo = w.repo("mito", {
    ...planFiles,
    "README.md": "readme",
    "docs/other.md": "o",
  });
  w.route(repo);
  const d = w.docs();
  assert.equal((await d.note(repo, "README.md")).outside, true);
  assert.equal((await d.note(repo, "docs/other.md")).outside, true);
  const n = await d.note(repo, "docs/plans/a.md");
  assert.ok(n.id);
  assert.equal((await d.read(n.id)).text, "# A full\n");
  const abs = await d.note(
    repo,
    join(repo, "docs", "plans", "handoffs", "2026-12-25-old.md"),
  );
  assert.equal((await d.read(abs.id)).text, "old\n");
  assert.equal((await d.note(repo, "docs/plans/a.txt")).outside, true);
});

test("P34: a symlink that leaves the root is neither listed nor read", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  const outside = join(w.root, "outside.md");
  writeFileSync(outside, "secret");
  symlinkSync(outside, join(repo, "docs", "plans", "leak.human.md"));
  symlinkSync(outside, join(repo, "docs", "plans", "handoffs", "2026-12-30-leak.md"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.deepEqual(
    r.plans.map((p) => p.name),
    ["a.human.md"],
  );
  assert.equal(r.handoff.name, "2026-12-26-new.md");
  assert.equal((await d.note(repo, "docs/plans/leak.human.md")).outside, true);
});

test("P35: a symlink that stays inside the same root is allowed", async () => {
  const w = world();
  const repo = w.repo("mito", { ...planFiles, "docs/plans/sub/real.md": "real\n" });
  symlinkSync(
    join(repo, "docs", "plans", "sub", "real.md"),
    join(repo, "docs", "plans", "b.human.md"),
  );
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  const b = idOf(r, "b.human.md");
  assert.equal((await d.read(b.id)).text, "real\n");
});

test("P36: a twin that is a symlink out is dropped; the valid human file does not vouch for it", async () => {
  const w = world();
  const repo = w.repo("mito", { "docs/plans/x.human.md": "human\n" });
  const outside = join(w.root, "outside.md");
  writeFileSync(outside, "secret");
  symlinkSync(outside, join(repo, "docs", "plans", "x.md"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.plans[0].name, "x.human.md");
  assert.equal(r.plans[0].twin, null);
  assert.equal((await d.read(r.plans[0].id)).text, "human\n");
  assert.equal((await d.note(repo, "docs/plans/x.md")).outside, true);
});

test("P37: a file swapped between check and open is refused", async () => {
  for (const how of ["symlink", "other file"]) {
    const w = world();
    const repo = w.repo("mito", planFiles);
    const outside = join(w.root, "outside.md");
    writeFileSync(outside, "secret");
    w.route(repo);
    let armed = false;
    const d = w.docs({
      beforeOpen(path) {
        if (!armed) return;
        if (how === "symlink") {
          rmSync(path);
          symlinkSync(outside, path);
        } else {
          writeFileSync(path + ".new", "swapped");
          renameSync(path + ".new", path);
        }
      },
    });
    const r = await firstRoute(d);
    armed = true;
    const got = await d.read(r.plans[0].id);
    assert.equal(got.status, 403, how);
    assert.equal(got.text, undefined);
  }
});

test("P38: the helper serves the text as data, unchanged, only as JSON", async () => {
  const w = world();
  const evil = "<script>alert(1)</script>\n[x](javascript:alert(1))\n";
  w.route(w.repo("mito", { "docs/plans/e.human.md": evil }));
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal((await d.read(r.plans[0].id)).text, evil);
});

test("P39: an oversized file is not listed, refused, and a file that grows after listing is refused", async () => {
  const w = world();
  const repo = w.repo("mito", {
    "docs/plans/ok.human.md": "x".repeat(512 * 1024),
    "docs/plans/big.human.md": "x".repeat(512 * 1024 + 1),
  });
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.deepEqual(
    r.plans.map((p) => p.name),
    ["ok.human.md"],
  );
  assert.equal((await d.read(r.plans[0].id)).status, 200);
  assert.equal((await d.note(repo, "docs/plans/big.human.md")).outside, true);
  appendFileSync(join(repo, "docs", "plans", "ok.human.md"), "y");
  assert.equal((await d.read(r.plans[0].id)).status, 413);
});

test("every request is rechecked: the plans folder turned into a link out, or a closed route, refuses an old id", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  const id = r.plans[0].id;
  assert.equal((await d.read(id)).status, 200);
  const out = join(w.root, "elsewhere");
  mkdirSync(out);
  writeFileSync(join(out, "a.human.md"), "secret");
  renameSync(join(repo, "docs", "plans"), join(repo, "docs", "plans-old"));
  symlinkSync(out, join(repo, "docs", "plans"));
  const got = await d.read(id);
  assert.equal(got.status, 403);
  assert.equal(got.text, undefined);
  rmSync(join(repo, "docs", "plans"));
  renameSync(join(repo, "docs", "plans-old"), join(repo, "docs", "plans"));
  assert.equal((await d.read(id)).status, 200);
  w.rows.length = 0;
  w.route(repo, { done: true });
  assert.equal((await d.read(id)).status, 404);
});

const swapParent = (repo, outside) => (path) => {
  const dir = join(repo, "docs", "plans", "handoffs");
  if (!existsSync(dir + "-old")) {
    renameSync(dir, dir + "-old");
    symlinkSync(outside, dir);
  }
};

test("U15-01: a parent folder swapped for a link out between the check and the stat or the open is refused", async () => {
  for (const hook of ["beforeStat", "beforeOpen"]) {
    const w = world();
    const repo = w.repo("mito", planFiles);
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "2026-12-26-new.md"), "secret");
    w.route(repo);
    let armed = false;
    const swap = swapParent(repo, outside);
    const d = w.docs({
      [hook]: (path) => {
        if (armed) swap(path);
      },
    });
    const r = await firstRoute(d);
    armed = true;
    const got = await d.read(r.handoff.id);
    assert.equal(got.status, 403, hook);
    assert.equal(got.text, undefined, hook);
  }
});

test("U15-01: the root folder swapped for a link out is refused", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  const outside = join(w.root, "outside");
  mkdirSync(join(outside, "handoffs"), { recursive: true });
  writeFileSync(join(outside, "a.human.md"), "secret");
  w.route(repo);
  let armed = false;
  const d = w.docs({
    beforeStat(path) {
      if (!armed) return;
      const plans = join(repo, "docs", "plans");
      renameSync(plans, plans + "-old");
      symlinkSync(outside, plans);
    },
  });
  const r = await firstRoute(d);
  armed = true;
  const got = await d.read(r.plans[0].id);
  assert.equal(got.status, 403);
  assert.equal(got.text, undefined);
});

test("U15-02: a file swapped for a FIFO is refused at once, not waited on", () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  const script = `
    import { rmSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    import { createDocs } from ${JSON.stringify(HELPER)};
    let armed = false;
    const d = createDocs({ home: ${JSON.stringify(w.home)}, tuxedo: ${JSON.stringify(w.standin)}, beforeOpen(path) {
      if (!armed) return;
      rmSync(path);
      spawnSync("mkfifo", [path]);
    } });
    const r = (await d.list()).routes[0];
    armed = true;
    const got = await d.read(r.plans[0].id);
    console.log(JSON.stringify({ status: got.status, text: got.text }));
  `;
  const started = Date.now();
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 5000,
    killSignal: "SIGKILL",
  });
  assert.equal(out.error, undefined, "helper blocked on the FIFO");
  assert.ok(Date.now() - started < 4000);
  assert.deepEqual(JSON.parse(out.stdout), { status: 403 });
});

test("U15-03: a hard linked file is not listed and not read, even when the link is made after listing", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  const outside = join(w.root, "private.txt");
  writeFileSync(outside, "private");
  linkSync(outside, join(repo, "docs", "plans", "h.human.md"));
  let armed = false;
  w.route(repo);
  const d = w.docs({
    beforeOpen(path) {
      if (armed) linkSync(path, path + ".link");
    },
  });
  const r = await firstRoute(d);
  assert.deepEqual(
    r.plans.map((p) => p.name),
    ["a.human.md"],
  );
  assert.equal((await d.note(repo, "docs/plans/h.human.md")).outside, true);
  armed = true;
  const got = await d.read(r.plans[0].id);
  assert.equal(got.status, 403);
  assert.equal(got.text, undefined);
});

test("U15-04: a route through an alias of HOME is the global list; two aliases of one project are one route", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  const aliasHome = join(w.root, "home-alias");
  symlinkSync(w.home, aliasHome);
  const aliasRepo = join(w.root, "repo-alias");
  symlinkSync(repo, aliasRepo);
  w.rows.push(row("2026-11-01 Home +home @route todo:" + aliasHome + "/todo.txt", 0));
  w.route(repo);
  w.route(aliasRepo, { tag: "again" });
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.deepEqual(
    out.routes.map((r) => r.folder),
    [repo],
  );
  assert.ok(out.skipped.some((s) => /global/.test(s.reason)));
});

test("U15-05: rotating handoff names do not grow the id maps", async () => {
  const w = world();
  const repo = w.repo("mito", { "docs/plans/a.human.md": "a\n" });
  const handoffs = join(repo, "docs", "plans", "handoffs");
  mkdirSync(handoffs);
  w.route(repo);
  const d = w.docs();
  for (let i = 0; i < 40; i++) {
    for (const name of readdirSync(handoffs)) rmSync(join(handoffs, name));
    for (const k of ["a", "b", "c"])
      writeFileSync(join(handoffs, "n" + i + k + ".md"), "x");
    await d.list();
  }
  assert.ok(d.size() <= 2, "ids kept: " + d.size());
});

test("U15-05: only the winning handoff gets an id, and the map has a cap", async () => {
  const w = world();
  const files = { "docs/plans/handoffs/h1.md": "1", "docs/plans/handoffs/h2.md": "2" };
  for (let i = 0; i < 8; i++) files["docs/plans/p" + i + ".human.md"] = "p";
  w.route(w.repo("mito", files));
  const d = w.docs({ maxIds: 5 });
  const listed = await d.list();
  assert.ok(d.size() <= 5, "ids kept: " + d.size());
  const r = listed.routes[0];
  const ids = [...r.plans.flatMap((p) => [p.id, p.twin?.id]), r.handoff?.id].filter(
    Boolean,
  );
  assert.ok(ids.length <= 5, "advertised: " + ids.length);
  assert.equal(listed.truncated, true);
  assert.ok(listed.omitted > 0);
  for (const id of ids) assert.equal((await d.read(id)).status, 200, "id " + id);
  const one = world();
  one.route(
    one.repo("mito", {
      "docs/plans/handoffs/h1.md": "1",
      "docs/plans/handoffs/h2.md": "2",
    }),
  );
  const e = one.docs();
  await e.list();
  assert.equal(e.size(), 1);
});

test("U15-05: a note id outlives a listing for a bounded time, then goes", async () => {
  const w = world();
  const repo = w.repo("mito", { ...planFiles, "docs/plans/note.md": "n\n" });
  w.route(repo);
  const kept = w.docs({ noteTtl: 5000 });
  const n = await kept.note(repo, "docs/plans/note.md");
  await kept.list();
  assert.equal((await kept.read(n.id)).status, 200);
  const realNow = Date.now;
  let clock = 1000;
  Date.now = () => clock;
  try {
    const brief = w.docs({ noteTtl: 50 });
    const m = await brief.note(repo, "docs/plans/note.md");
    assert.ok(m.id);
    clock += 10;
    await brief.list();
    assert.equal((await brief.read(m.id)).status, 200);
    clock += 100;
    await brief.list();
    assert.equal((await brief.read(m.id)).status, 404);
  } finally {
    Date.now = realNow;
  }
});

test("U15-14: a note id that expires during the scan is replaced, not listed", async () => {
  const w = world();
  const repo = w.repo("mito", { "docs/plans/handoffs/h.md": "h\n" });
  w.route(repo);
  const realNow = Date.now;
  let clock = 1000;
  let scanning = false;
  Date.now = () => clock;
  try {
    const d = w.docs({
      maxIds: 1,
      noteTtl: 1,
      beforeStat: () => {
        if (scanning) clock += 10;
      },
    });
    const n = await d.note(repo, "docs/plans/handoffs/h.md");
    assert.ok(n.id);
    scanning = true;
    const listed = await d.list();
    scanning = false;
    const h = listed.routes[0].handoff;
    assert.ok(h);
    assert.notEqual(h.id, n.id);
    assert.equal((await d.read(n.id)).status, 404);
    assert.equal((await d.read(h.id)).status, 200);
  } finally {
    Date.now = realNow;
  }
});

test("U15-06: a tuxedo that ignores SIGTERM is killed at the deadline and the request ends", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  w.mode("hang");
  const started = Date.now();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin, timeout: 300 });
  assert.equal(out.error, "tuxedo timed out");
  assert.ok(Date.now() - started < 5000);
  const pid = Number(readFileSync(join(w.bin, "pid"), "utf8"));
  let alive = true;
  for (let i = 0; i < 200 && alive; i++) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 50));
    } catch {
      alive = false;
    }
  }
  assert.equal(alive, false);
});

test("U15-07: tuxedo fields of the wrong type give the shape error; route matches exactly", async () => {
  const bad = [
    { contexts: { route: 1 } },
    { contexts: "notroute" },
    { contexts: [1] },
    { contexts: ["route", {}] },
    { projects: "x" },
    { projects: [1] },
  ];
  for (const extra of bad) {
    const w = world();
    w.rows.push({
      ...row("2026-11-01 X +x @route todo:" + w.root + "/x/todo.txt", 0),
      ...extra,
    });
    w.sync();
    const out = await readRoutes({ home: w.home, tuxedo: w.standin });
    assert.equal(out.error, "tuxedo output changed", JSON.stringify(extra));
  }
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.rows.push(row("2026-11-01 N +n @notroute todo:" + repo + "/todo.txt", 0));
  w.rows.push({ ...row("2026-11-01 E +e", 0), contexts: null });
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.error, undefined);
  assert.equal(out.routes.length, 0);
});

test("readRoutes also returns the validated global rows from the same single tuxedo call", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.rows.push(row("2026-11-01 Buy milk +home", 0));
  w.route(repo);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes.length, 1);
  assert.ok(out.rows.some((r) => r.raw === "2026-11-01 Buy milk +home"));
  assert.equal(out.rows.length, 2);
  assert.equal(w.calls().length, 1);
});

test("U15-08: a test run leaves no temp folders behind", () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "mito-leak-")));
  try {
    const run = spawnSync(
      process.execPath,
      [
        "--test",
        "--test-name-pattern=route reader: one global read",
        PLACES + "docs.test.mjs",
      ],
      { env: { ...process.env, TMPDIR: tmp }, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stdout);
    assert.deepEqual(readdirSync(tmp), []);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const get = (port, path, { method = "GET", headers = {}, host } = {}) =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: { host: host ?? "127.0.0.1:" + port, ...headers },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body,
            type: res.headers["content-type"],
            headers: res.headers,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });

const boot = async (w, args) => {
  const port = await freePort();
  const child = spawn(process.execPath, [HELPER, ...args], {
    env: {
      ...process.env,
      HOME: w.home,
      PATH: w.bin + ":" + process.env.PATH,
      MITO_HELPER_PORT: String(port),
    },
    stdio: "ignore",
  });
  children.add(child);
  for (let i = 0; i < 100; i++) {
    try {
      await get(port, "/none");
      return { port, child };
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  child.kill();
  throw new Error("helper did not start");
};

test("server: docs only when started with docs; GET only, exact Host, no Origin", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  const { port, child } = await boot(w, ["docs"]);
  try {
    const list = await get(port, "/docs");
    assert.equal(list.status, 200);
    assert.match(list.type, /application\/json/);
    const data = JSON.parse(list.body);
    const id = data.routes[0].plans[0].id;
    const one = await get(port, "/docs/" + id);
    assert.equal(one.status, 200);
    assert.equal(JSON.parse(one.body).text, "# A human\n");
    assert.equal((await get(port, "/docs/" + "../etc/passwd")).status, 404);
    assert.equal((await get(port, "/docs/unknownidunknown")).status, 404);
    assert.equal((await get(port, "/docs", { method: "POST" })).status, 405);
    assert.equal((await get(port, "/docs", { method: "HEAD" })).status, 405);
    assert.equal(
      (await get(port, "/docs", { headers: { origin: "http://x.test" } })).status,
      403,
    );
    assert.equal((await get(port, "/docs", { headers: { origin: "" } })).status, 403);
    assert.equal((await get(port, "/docs", { host: "evil.test" })).status, 403);
    assert.equal((await get(port, "/todo")).status, 404);
    assert.equal((await get(port, "/muse")).status, 404);
  } finally {
    child.kill();
  }
});

test("server: started with todo only, the document routes are 404 and no tuxedo call happens", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  const { port, child } = await boot(w, ["todo"]);
  try {
    assert.equal((await get(port, "/docs")).status, 404);
    assert.equal((await get(port, "/docs/abcdefghijkl")).status, 404);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("U15-05: note insertion respects the cap, and an expired note id is 404 with no list in between", async () => {
  const w = world();
  const files = {};
  for (let i = 0; i < 6; i++) files["docs/plans/n" + i + ".md"] = "n";
  const repo = w.repo("mito", files);
  w.route(repo);
  const d = w.docs({ maxIds: 3, noteTtl: 100 });
  for (let i = 0; i < 6; i++) await d.note(repo, "docs/plans/n" + i + ".md");
  assert.ok(d.size() <= 3, "ids kept: " + d.size());
  const n = await d.note(repo, "docs/plans/n0.md");
  assert.ok(n.id);
  assert.equal((await d.read(n.id)).status, 200);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await d.read(n.id)).status, 404);
});

test("U15-09/S15-01: a todo.txt that is a link to another folder's file is refused, and the target's folder is never approved", async () => {
  const w = world();
  const a = w.repo("a", {});
  const b = w.repo("b", planFiles);
  writeFileSync(join(b, "list.txt"), "");
  rmSync(join(a, "todo.txt"));
  symlinkSync(join(b, "list.txt"), join(a, "todo.txt"));
  w.route(a);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.ok(out.routes.every((r) => r.folder !== b));
  assert.equal(out.routes.length, 0);
  assert.ok(out.skipped.some((s) => /link/.test(s.reason)));
});

test("U15-09: a todo.txt that is a link to the global list is refused; a route folder equal to HOME is refused", async () => {
  const w = world();
  const a = w.repo("a", {});
  rmSync(join(a, "todo.txt"));
  symlinkSync(join(w.home, "todo.txt"), join(a, "todo.txt"));
  w.route(a);
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes.length, 0);
  assert.ok(out.skipped.some((s) => /link|global/.test(s.reason)));
  const x = world();
  const other = join(x.root, "other");
  mkdirSync(other);
  writeFileSync(join(other, "list.txt"), "");
  const home2 = join(x.root, "home-link");
  symlinkSync(x.home, home2);
  x.rows.push(row("2026-11-01 H +h @route todo:" + home2 + "/todo.txt", 0));
  x.sync();
  const o2 = await readRoutes({ home: x.home, tuxedo: x.standin });
  assert.equal(o2.routes.length, 0);
});

test("U15-10: docs leaving the repo is refused even when plans inside it points back into the repo", async () => {
  const w = world();
  const repo = w.repo("mito", { "private/secret.human.md": "secret" });
  const out = join(w.root, "elsewhere");
  mkdirSync(out);
  symlinkSync(join(repo, "private"), join(out, "plans"));
  symlinkSync(out, join(repo, "docs"));
  w.route(repo);
  const d = w.docs();
  const r = await firstRoute(d);
  assert.equal(r.plans.length, 0);
  assert.equal(r.handoff, null);
  assert.equal(r.message, "Plans folder is outside the project");
  assert.equal((await d.note(repo, "private/secret.human.md")).outside, true);
});

test("U15-11: every row field U12 uses is type checked", async () => {
  const bad = [
    { done: null },
    { done: undefined },
    { done: "no" },
    { due: {} },
    { created: 5 },
    { completed: [] },
    { priority: 1 },
    { rec: 1 },
    { t: {} },
    { raw: 5 },
  ];
  for (const extra of bad) {
    const w = world();
    w.rows.push({ ...row("2026-11-01 X +x", 0), ...extra });
    w.sync();
    const out = await readRoutes({ home: w.home, tuxedo: w.standin });
    assert.equal(out.error, "tuxedo output changed", JSON.stringify(extra));
    assert.equal(out.rows, undefined);
  }
  const badN = world();
  writeFileSync(
    join(badN.home, "todo.txt.json"),
    JSON.stringify([{ ...row("2026-11-01 X +x", 0), n: "bad" }]),
  );
  assert.equal(
    (await readRoutes({ home: badN.home, tuxedo: badN.standin })).error,
    "tuxedo output changed",
  );
  const later = world();
  later.rows.push({ ...row("2026-11-01 Task due:later", 0), due: "later" });
  later.route(later.repo("mito", planFiles));
  const okRows = await readRoutes({ home: later.home, tuxedo: later.standin });
  assert.equal(okRows.error, undefined);
  assert.equal(okRows.routes.length, 1);
  const { validRow } = await import(HELPER);
  assert.equal(validRow({ ...row("X", 1), due: "later" }), true);
  assert.equal(validRow({ ...row("X", 1), n: "bad" }), false);
  assert.equal(validRow({ ...row("X", 1.5) }), false);
  assert.equal(validRow({ ...row("X", 1), projects: [1] }), false);
  const w = world();
  w.rows.push({
    ...row("(A) 2026-11-01 X +x due:2026-12-01", 0),
    priority: "A",
    created: "2026-11-01",
    completed: null,
    due: "2026-12-01",
    rec: null,
    t: null,
  });
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.error, undefined);
  assert.equal(out.rows.length, 1);
});

test("S15-01: a todo.txt link to ~/done.txt or to another repo's README is refused, no route, no reads", async () => {
  const w = world();
  const a = w.repo("a", planFiles);
  const b = w.repo("b", planFiles);
  writeFileSync(join(b, "README.md"), "readme\n");
  rmSync(join(a, "todo.txt"));
  symlinkSync(join(w.home, "done.txt"), join(a, "todo.txt"));
  rmSync(join(b, "todo.txt"));
  symlinkSync(join(b, "README.md"), join(b, "todo.txt"));
  w.route(a, { tag: "a" });
  w.route(b, { tag: "b" });
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes.length, 0);
  assert.equal(out.skipped.filter((s) => /link/.test(s.reason)).length, 2);
  const listed = await w.docs().list();
  assert.equal(listed.routes.length, 0);
});

test("S15-03: Bun's fetch, the runtime of Empryo's pulse engine, sends no Sec-Fetch-*, Referer or Origin header", async (t) => {
  const bun = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (bun.status !== 0) return t.skip("bun is not installed");
  const seen = [];
  const server = await new Promise((resolve) => {
    const s = createHttpServer((req, res) => {
      seen.push(req.headers);
      res.end("{}");
    }).listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address();
  try {
    const child = spawn("bun", [
      "-e",
      'await fetch("http://127.0.0.1:' +
        port +
        '/x", { headers: { accept: "application/json" } });',
    ]);
    children.add(child);
    const code = await new Promise((done) => child.once("close", done));
    assert.equal(code, 0);
  } finally {
    server.close();
  }
  assert.equal(seen.length, 1);
  assert.deepEqual(
    Object.keys(seen[0]).filter((k) => /^(sec-fetch-|referer$|origin$)/.test(k)),
    [],
  );
});

test("S15-03: Sec-Fetch-Site, Sec-Fetch-Dest, Referer and Origin are refused; Sec-Fetch-Mode alone is not", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  const { port, child } = await boot(w, ["docs"]);
  try {
    for (const h of ["sec-fetch-site", "sec-fetch-dest", "referer", "origin"]) {
      const r = await get(port, "/docs", { headers: { [h]: "x" } });
      assert.equal(r.status, 403, h);
    }
    const page = await get(port, "/docs", {
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" },
    });
    assert.equal(page.status, 403);
    const node = await get(port, "/docs", { headers: { "sec-fetch-mode": "cors" } });
    assert.equal(node.status, 200);
    for (const path of ["/docs", "/docs/unknownidunknown", "/nope"]) {
      const r = await get(port, path);
      assert.equal(r.headers["x-frame-options"], "DENY", path);
      assert.equal(
        r.headers["content-security-policy"],
        "frame-ancestors 'none'; default-src 'none'",
        path,
      );
      assert.equal(r.headers["cache-control"], "no-store", path);
    }
    const refused = await get(port, "/docs", { headers: { referer: "http://x.test/" } });
    assert.equal(refused.headers["x-frame-options"], "DENY");
    assert.equal(
      (await get(port, "/docs", { method: "POST" })).headers["x-frame-options"],
      "DENY",
    );
  } finally {
    child.kill();
  }
});

test("S15-03: a burst of 20 concurrent /docs requests makes one tuxedo call", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  w.mode("slow");
  const { port, child } = await boot(w, ["docs"]);
  try {
    const before = w.calls().length;
    const all = await Promise.all(Array.from({ length: 20 }, () => get(port, "/docs")));
    assert.ok(all.every((r) => r.status === 200));
    assert.equal(w.calls().length - before, 1);
    const direct = world();
    direct.route(direct.repo("mito", planFiles));
    direct.mode("slow");
    const d = direct.docs();
    const lists = await Promise.all(Array.from({ length: 20 }, () => d.list()));
    assert.equal(direct.calls().length, 1);
    assert.ok(lists.every((l) => l === lists[0] || l.routes.length === 1));
  } finally {
    child.kill();
  }
});

test("S15-04: directory reads are capped at 1000 entries and plans at 200, flagged truncated", async () => {
  const w = world();
  const files = {};
  for (let i = 0; i < 1300; i++)
    files["docs/plans/p" + String(i).padStart(4, "0") + ".human.md"] = "p";
  w.route(w.repo("big", files));
  const listed = await w.docs().list();
  const r = listed.routes[0];
  assert.ok(r.plans.length <= 200, "plans: " + r.plans.length);
  assert.ok(r.plans.length > 0);
  assert.equal(r.truncated, true);
  assert.equal(listed.truncated, true);
});

for (const bigFirst of [false, true])
  test(
    "S15-04: a 2000-file repo routed " +
      (bigFirst ? "before" : "after") +
      " a 10-plan repo leaves all 10 readable",
    async () => {
      const w = world();
      const small = {};
      for (let i = 0; i < 10; i++) small["docs/plans/s" + i + ".human.md"] = "s" + i;
      const big = {};
      for (let i = 0; i < 2000; i++) big["docs/plans/b" + i + ".human.md"] = "b";
      const smallRepo = w.repo("small", small);
      const bigRepo = w.repo("big", big);
      if (bigFirst) {
        w.route(bigRepo, { tag: "big" });
        w.route(smallRepo, { tag: "small" });
      } else {
        w.route(smallRepo, { tag: "small" });
        w.route(bigRepo, { tag: "big" });
      }
      const d = w.docs();
      const listed = await d.list();
      const mine = listed.routes.find((r) => r.tag === "small");
      assert.equal(mine.plans.length, 10);
      for (const p of mine.plans) assert.equal((await d.read(p.id)).status, 200, p.name);
      assert.ok(d.size() <= 2000);
    },
  );

test("S15-04: a small id cap is shared per route, and no returned id was evicted in the same call", async () => {
  const w = world();
  const a = {};
  const b = {};
  for (let i = 0; i < 20; i++) {
    a["docs/plans/a" + i + ".human.md"] = "a";
    b["docs/plans/b" + i + ".human.md"] = "b";
  }
  w.route(w.repo("a", a), { tag: "a" });
  w.route(w.repo("b", b), { tag: "b" });
  const d = w.docs({ maxIds: 10 });
  const listed = await d.list();
  for (const r of listed.routes) {
    assert.ok(r.plans.length >= 1, r.tag);
    for (const p of r.plans) assert.equal((await d.read(p.id)).status, 200);
  }
  assert.ok(d.size() <= 10);
});

test("S15-04: note ids evict expired and note-only ids before live listing ids", async () => {
  const w = world();
  const files = { "docs/plans/a.human.md": "a" };
  for (let i = 0; i < 4; i++) files["docs/plans/n" + i + ".md"] = "n";
  const repo = w.repo("mito", files);
  w.route(repo);
  const d = w.docs({ maxIds: 3 });
  const listed = await d.list();
  const live = listed.routes[0].plans[0].id;
  for (let i = 0; i < 4; i++) {
    const n = await d.note(repo, "docs/plans/n" + i + ".md");
    if (n.id) assert.equal((await d.read(n.id)).status, 200);
  }
  assert.equal((await d.read(live)).status, 200);
});

test("S15-04: case variants of a note path map to one id", async (t) => {
  const w = world();
  const repo = w.repo("mito", { "docs/plans/Note.md": "n\n" });
  w.route(repo);
  if (!existsSync(join(repo, "docs/plans/note.md")))
    return t.skip("case-sensitive filesystem");
  const d = w.docs();
  const one = await d.note(repo, "docs/plans/Note.md");
  const two = await d.note(repo, "docs/plans/note.md");
  const three = await d.note(repo, "DOCS/plans/NOTE.md");
  assert.ok(one.id);
  assert.equal(two.id, one.id);
  assert.equal(three.id, one.id);
  assert.equal(d.size(), 1);
});

test("S15-05: /docs carries no absolute path and no raw todo.txt line; routes get an opaque id", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  w.rows.push(
    row("2026-11-01 Gone +gone secret-words @route todo:/Users/ed/private/todo.txt", 0),
  );
  w.rows.push(row("2026-11-01 Broken +broken @route", 0));
  w.sync();
  const d = w.docs();
  const listed = await d.list();
  const text = JSON.stringify(listed);
  assert.ok(!text.includes(w.root), "root leaked");
  assert.ok(!text.includes("/Users/ed"), "path leaked");
  assert.ok(!text.includes("secret-words"), "raw line leaked");
  const r = listed.routes[0];
  assert.equal(r.folder, undefined);
  assert.match(r.route, /^[A-Za-z0-9_-]{12,}$/);
  assert.ok(!r.route.includes("mito"));
  assert.equal(listed.skipped.length, 2);
  for (const s of listed.skipped)
    assert.deepEqual(Object.keys(s).sort(), ["name", "reason"]);
  assert.equal((await d.list()).routes[0].route, r.route);
});

test("S15-05: readRoutes still returns folder, file and the raw line for U12", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  w.rows.push(row("2026-11-01 Broken +broken @route", 0));
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes[0].folder, repo);
  assert.equal(out.routes[0].file, join(repo, "todo.txt"));
  assert.ok(out.skipped[0].line.includes("Broken"));
});

const probeFindTuxedo = (w, PATH) => {
  const script = join(w.root, "probe-tuxedo.mjs");
  writeFileSync(
    script,
    "import { readRoutes } from " +
      JSON.stringify(HELPER) +
      ";\nconst r = await readRoutes({ home: " +
      JSON.stringify(w.home) +
      " });\nconsole.log(JSON.stringify({ error: r.error ?? null }));\n",
  );
  return spawnSync(process.execPath, [script], {
    cwd: w.root,
    env: {
      PATH,
      HOME: w.home,
      NODE_OPTIONS: process.env.NODE_OPTIONS,
      MITO_TEST_PASSTHROUGH: process.env.MITO_TEST_PASSTHROUGH,
    },
    encoding: "utf8",
  });
};

test("S15-06: a relative PATH entry is never searched for tuxedo", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  probeFindTuxedo(w, "bin");
  assert.equal(w.calls().length, 0);
});

test("S15-06: a directory named tuxedo on PATH is skipped for the real executable after it", async () => {
  const w = world();
  w.route(w.repo("mito", planFiles));
  const trap = join(w.root, "trap");
  mkdirSync(join(trap, "tuxedo"), { recursive: true });
  const out = probeFindTuxedo(w, trap + ":" + w.bin);
  assert.equal(
    JSON.parse(out.stdout.trim().split("\n").pop()).error,
    null,
    out.stdout + out.stderr,
  );
  assert.equal(w.calls().length, 1);
});

test("S15-04: an expired-free note id is evicted before another route's only plan", async () => {
  const w = world();
  const a = w.repo("a", { "docs/plans/a.human.md": "a", "docs/plans/n.md": "n" });
  const b = w.repo("b", { "docs/plans/b.human.md": "b" });
  w.route(a, { tag: "a" });
  w.route(b, { tag: "b" });
  const d = w.docs({ maxIds: 2 });
  const note = await d.note(a, "docs/plans/n.md");
  assert.ok(note.id);
  const listed = await d.list();
  for (const r of listed.routes) {
    assert.equal(r.plans.length, 1, r.tag);
    assert.equal((await d.read(r.plans[0].id)).status, 200, r.tag);
  }
  assert.ok(d.size() <= 2, "ids kept: " + d.size());
  assert.equal((await d.read(note.id)).status, 404);
});

test("U15-12: spare slots go to a big route's handoff and plans", async () => {
  const w = world();
  for (let i = 0; i < 10; i++)
    w.route(w.repo("empty" + i, {}), { tag: "e" + i, name: "E" + i });
  const files = { "docs/plans/handoffs/h.md": "h" };
  for (let i = 0; i < 181; i++)
    files["docs/plans/p" + String(i).padStart(3, "0") + ".human.md"] = "p";
  w.route(w.repo("big", files), { tag: "big", name: "Big" });
  const d = w.docs();
  const listed = await d.list();
  const big = listed.routes.find((r) => r.tag === "big");
  assert.equal(big.plans.length, 181);
  assert.ok(big.handoff);
  assert.equal((await d.read(big.handoff.id)).status, 200);
  assert.ok(d.size() <= 2000);
});

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const shape = (listed) => ({
  plans: listed.routes.map((r) => r.plans.map((p) => p.name)),
  handoffs: listed.routes.map((r) => r.handoff?.name ?? null),
  omitted: listed.omitted ?? 0,
});

test("U15-13: with one id, the handoff wins on a fresh helper and after a note expires, every listing", async () => {
  const w = world();
  w.route(w.repo("a", { "docs/plans/p.human.md": "p" }), { tag: "a" });
  const b = w.repo("b", { "docs/plans/handoffs/h.md": "h" });
  w.route(b, { tag: "b" });
  const want = { plans: [[], []], handoffs: [null, "h.md"], omitted: 1 };
  const d = w.docs({ maxIds: 1, noteTtl: 1 });
  for (let i = 0; i < 3; i++) assert.deepEqual(shape(await d.list()), want, "fresh " + i);
  await d.note(b, "docs/plans/handoffs/h.md");
  await settle(15);
  for (let i = 0; i < 3; i++) assert.deepEqual(shape(await d.list()), want, "noted " + i);
  assert.ok(d.size() <= 1);
});

test("U15-13: an unlisted twin is not counted as omitted when its parent is dropped", async () => {
  const w = world();
  w.route(w.repo("a", { "docs/plans/p.human.md": "p", "docs/plans/p.md": "p" }), {
    tag: "a",
  });
  const b = w.repo("b", { "docs/plans/handoffs/h.md": "h" });
  w.route(b, { tag: "b" });
  const d = w.docs({ maxIds: 1, noteTtl: 1 });
  const want = { plans: [[], []], handoffs: [null, "h.md"], omitted: 1 };
  assert.deepEqual(shape(await d.list()), want);
  await d.note(b, "docs/plans/handoffs/h.md");
  await settle(15);
  for (let i = 0; i < 3; i++)
    assert.deepEqual(shape(await d.list()), want, "listing " + i);
  const two = w.docs({ maxIds: 2 });
  const listed = await two.list();
  assert.deepEqual(shape(listed), {
    plans: [["p.human.md"], []],
    handoffs: [null, "h.md"],
    omitted: 1,
  });
  assert.equal(listed.routes[0].plans[0].twin, null);
});

test("U15-12: equal handoff times go to the earlier route, then the greatest filename, stably", async () => {
  const w = world();
  const stamp = new Date("2026-12-01T00:00:00Z");
  const a = w.repo("a", {
    "docs/plans/handoffs/h-a.md": "a",
    "docs/plans/handoffs/h-b.md": "b",
  });
  const b = w.repo("b", { "docs/plans/handoffs/h-z.md": "z" });
  for (const [dir, name] of [
    [a, "h-a.md"],
    [a, "h-b.md"],
    [b, "h-z.md"],
  ])
    utimesSync(join(dir, "docs/plans/handoffs", name), stamp, stamp);
  w.route(a, { tag: "a" });
  w.route(b, { tag: "b" });
  const want = { plans: [[], []], handoffs: ["h-b.md", null], omitted: 1 };
  const d = w.docs({ maxIds: 1, noteTtl: 1 });
  for (let i = 0; i < 3; i++) assert.deepEqual(shape(await d.list()), want, "fresh " + i);
  await d.note(b, "docs/plans/handoffs/h-z.md");
  await settle(15);
  for (let i = 0; i < 3; i++) assert.deepEqual(shape(await d.list()), want, "noted " + i);
  const early = w.docs({ maxIds: 1, noteTtl: 60000 });
  await early.note(b, "docs/plans/handoffs/h-z.md");
  for (let i = 0; i < 3; i++)
    assert.deepEqual(shape(await early.list()), want, "early " + i);
  const both = await w.docs({ maxIds: 2 }).list();
  assert.deepEqual(shape(both).handoffs, ["h-b.md", "h-z.md"]);
});

test("server: a duplicate Host header is refused with 403 and the exports behave", async () => {
  const { connect } = await import("node:net");
  const { hostOk, crossSite, JSON_HEADERS } = await import(HELPER);
  assert.equal(hostOk({ rawHeaders: ["Host", "127.0.0.1:9"] }, 9), true);
  assert.equal(
    hostOk({ rawHeaders: ["Host", "127.0.0.1:9", "host", "127.0.0.1:9"] }, 9),
    false,
  );
  assert.equal(crossSite({ rawHeaders: ["Sec-Fetch-Mode", "cors"] }), false);
  assert.equal(crossSite({ rawHeaders: ["Referer", "x"] }), true);
  assert.equal(JSON_HEADERS["x-frame-options"], "DENY");
  const w = world();
  w.route(w.repo("mito", planFiles));
  const { port, child } = await boot(w, ["docs"]);
  try {
    const raw = await new Promise((resolve, reject) => {
      const sock = connect(port, "127.0.0.1", () =>
        sock.write(
          "GET /docs HTTP/1.1\r\nHost: 127.0.0.1:" +
            port +
            "\r\nHost: 127.0.0.1:" +
            port +
            "\r\nConnection: close\r\n\r\n",
        ),
      );
      let out = "";
      sock.on("data", (c) => (out += c));
      sock.on("close", () => resolve(out));
      sock.on("error", reject);
    });
    assert.match(raw, /^HTTP\/1\.1 403/);
  } finally {
    child.kill();
  }
});

test("U12-11: a missing or non-file global list is never created and tuxedo is never launched", async () => {
  for (const make of [() => {}, (home) => mkdirSync(join(home, "todo.txt"))]) {
    const w = world();
    rmSync(join(w.home, "todo.txt"));
    rmSync(join(w.home, "done.txt"));
    make(w.home);
    const before = readdirSync(w.home).sort();
    const routes = await readRoutes({ home: w.home, tuxedo: w.standin });
    assert.equal(routes.error, "no global list");
    const listed = await w.docs().list();
    assert.equal(listed.error, "no global list");
    assert.equal((await w.docs().read("abcdefghijkl")).status, 404);
    const { port, child } = await boot(w, ["docs"]);
    try {
      const got = await get(port, "/docs");
      assert.equal(JSON.parse(got.body).error, "no global list");
    } finally {
      child.kill();
    }
    assert.deepEqual(readdirSync(w.home).sort(), before);
    assert.equal(w.calls().length, 0);
  }
});

test("U12-12: a route with a tab before todo: is read", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  w.rows[0].raw = w.rows[0].raw.replace(" todo:", "\ttodo:");
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.skipped.length, 0);
  assert.equal(out.routes.length, 1);
});

test("U15-17: a fully tab-separated route keeps its name and fallback tag", async () => {
  const w = world();
  const repo = w.repo("mito", planFiles);
  w.route(repo);
  w.rows[0].raw = w.rows[0].raw.replaceAll(" ", "\t");
  w.rows[0].projects = [];
  w.sync();
  const out = await readRoutes({ home: w.home, tuxedo: w.standin });
  assert.equal(out.routes.length, 1);
  assert.equal(out.routes[0].name, "Demo");
  assert.equal(out.routes[0].tag, "Demo");
});

const REAL_TUXEDO = "/opt/homebrew/bin/tuxedo";
test(
  "U15-16: a global list renamed just before tuxedo starts is not recreated",
  { skip: !existsSync("/usr/bin/sandbox-exec") || !existsSync(REAL_TUXEDO) },
  async () => {
    const w = world();
    writeFileSync(join(w.home, "todo.txt"), "2026-12-01 keep me\n");
    const mover = join(w.bin, "mover");
    writeFileSync(
      mover,
      '#!/bin/sh\nmv "$TODO_FILE" "$TODO_FILE.saved"\nexec /usr/bin/sandbox-exec "$@"\n',
    );
    chmodSync(mover, 0o755);
    injectSandbox(mover);
    try {
      const out = await createDocs({ home: w.home, tuxedo: REAL_TUXEDO }).list();
      assert.ok(out.error, "a vanished list is an error, not an empty listing");
      assert.equal(existsSync(join(w.home, "todo.txt")), false);
      assert.equal(
        readFileSync(join(w.home, "todo.txt.saved"), "utf8"),
        "2026-12-01 keep me\n",
      );
    } finally {
      injectSandbox(PASSTHROUGH);
    }
  },
);
