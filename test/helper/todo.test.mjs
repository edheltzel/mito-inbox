import "./sandbox.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  existsSync,
  writeFileSync,
  renameSync,
  symlinkSync,
  lstatSync,
  readdirSync,
} from "node:fs";
import fsmod from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { createServer, connect } from "node:net";
import { spawn } from "node:child_process";
import {
  injectSandbox,
  READ_ONLY_FAILED,
  readTodos,
  pack,
  unpack,
  createTodoFeed,
  createDocs,
  packDocs,
  noteRequests,
} from "../../addons/ed/mito-inbox-helper.mjs";
import * as helper from "../../addons/ed/mito-inbox-helper.mjs";
import { unpackChunks, jumpFor } from "../../addons/ed/docs-view.mjs";

const perfTest = (name, fn) =>
  test(
    name,
    { skip: process.env.MITO_PERF === "1" ? false : "run npm run test:perf" },
    fn,
  );

const HELPER_URL = new URL("../../addons/ed/mito-inbox-helper.mjs", import.meta.url).href;
const HELPER = new URL("../../addons/ed/mito-inbox-helper.mjs", import.meta.url).pathname;
const NY = "America/New_York";
const NOON = Date.UTC(2026, 11, 25, 17, 0, 0);

const tag = (raw, key) => new RegExp("(?:^| )" + key + ":(\\S+)").exec(raw)?.[1] ?? null;
const parse = (raw, n) => ({
  n,
  raw,
  done: raw.startsWith("x "),
  priority: /^\(([A-Z])\) /.exec(raw)?.[1] ?? null,
  created: /(?:^|\) |x \S+ )(\d{4}-\d{2}-\d{2}) /.exec(raw)?.[1] ?? null,
  completed: raw.startsWith("x ") ? raw.split(" ")[1] : null,
  projects: [...raw.matchAll(/(?:^| )\+(\S+)/g)].map((m) => m[1]),
  contexts: [...raw.matchAll(/(?:^| )@(\S+)/g)].map((m) => m[1]),
  due: tag(raw, "due"),
  rec: tag(raw, "rec"),
  t: tag(raw, "t"),
});

const STANDIN = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const todo = process.env.TODO_FILE;
const log = (ev) => fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify({ ev, at: Date.now(), cwd: process.cwd(), todo, done: process.env.DONE_FILE, args }) + "\n");
log("start");
if (process.env.STANDIN_CREATES !== "0" && !fs.existsSync(todo)) fs.writeFileSync(todo, "");
const modeFile = todo + ".mode";
const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, "utf8") : "";
const out = () => {
  if (mode === "garbage") return process.stdout.write("not json");
  if (mode === "shape") return process.stdout.write('{"tasks":[]}');
  if (mode === "fail") { process.stderr.write("boom"); process.exit(3); }
  const ls = fs.readFileSync(todo + ".json", "utf8");
  if (args[1] === "lsa") {
    const f = todo + ".lsa.json";
    return process.stdout.write(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : JSON.stringify({ ok: true, action: "listall", todo: JSON.parse(ls), done: [] }));
  }
  process.stdout.write(ls);
};
if (mode === "hang") setTimeout(() => {}, 20000);
else if (mode === "gate") {
  const need = Number(fs.readFileSync(path.join(__dirname, "gate"), "utf8"));
  const until = Date.now() + 30000;
  const tick = () => {
    const started = fs.readFileSync(path.join(__dirname, "calls.log"), "utf8").split("\n").filter((l) => l.includes('"ev":"start"') && l.includes("/repos/")).length;
    if (started >= need || Date.now() > until) { out(); log("end"); } else setTimeout(tick, 10);
  };
  tick();
}
else if (mode === "slow") setTimeout(() => { out(); log("end"); }, 120);
else { out(); log("end"); }
`;

function world(homeName = "home") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mito-todo-")));
  const home = join(root, homeName);
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  const standin = join(bin, "tuxedo");
  writeFileSync(standin, "#!" + process.execPath + STANDIN);
  chmodSync(standin, 0o755);
  const lists = new Map();
  const w = {
    root,
    home,
    bin,
    standin,
    save(folder) {
      const lines = lists.get(folder);
      writeFileSync(join(folder, "todo.txt"), lines.join("\n") + "\n");
      writeFileSync(join(folder, "done.txt"), "");
      writeFileSync(
        join(folder, "todo.txt.json"),
        JSON.stringify(lines.map((l, i) => parse(l, i + 1))),
      );
    },
    list(folder, lines) {
      mkdirSync(folder, { recursive: true });
      lists.set(folder, lines);
      w.save(folder);
      return folder;
    },
    global(lines) {
      return w.list(home, lines);
    },
    addGlobal(line) {
      lists.get(home).push(line);
      w.save(home);
    },
    mode(folder, m) {
      writeFileSync(join(folder, "todo.txt.mode"), m);
    },
    lsa(folder, done) {
      writeFileSync(
        join(folder, "todo.txt.lsa.json"),
        JSON.stringify({
          ok: true,
          action: "listall",
          todo: lists.get(folder).map((l, i) => parse(l, i + 1)),
          done: done.map((l, i) => parse(l, i + 1)),
        }),
      );
    },
    project(name, lines, { open = true } = {}) {
      const folder = join(root, "repos", name);
      w.list(folder, lines);
      const path = (folder + "/todo.txt").split(" ").join("%20");
      w.addGlobal(
        (open ? "" : "x 2026-12-01 ") +
          "2026-11-01 " +
          name +
          " +" +
          name.toLowerCase().split(" ").join("") +
          " @route todo:" +
          path,
      );
      return folder;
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
    sums() {
      const out = {};
      for (const f of ["todo.txt", "done.txt"])
        for (const folder of lists.keys())
          out[join(folder, f)] = createHash("sha256")
            .update(readFileSync(join(folder, f)))
            .digest("hex");
      return out;
    },
  };
  w.global([]);
  return w;
}

const read = (w, o = {}) =>
  readTodos({ home: w.home, tuxedo: w.standin, now: NOON, timeZone: NY, ...o });
const one = async (line, extra = {}) => {
  const w = world();
  w.project("Demo", [line, ...(extra.more || [])]);
  if (extra.done) w.lsa(join(w.root, "repos", "Demo"), extra.done);
  const snap = await read(w);
  assert.equal(snap.error, undefined);
  return snap.items.find((i) => i.raw === line);
};

const STATUS = [
  ["2026-12-01 a +d due:2026-12-28 t:-3d", "ready", ""],
  ["2026-12-01 a +d due:2026-12-29 t:-3d", "later", "From 2026-12-26"],
  ["2026-12-01 a +d due:2026-12-31 t:-1w", "ready", ""],
  ["2026-12-01 a +d due:2027-03-31 t:-1m", "later", "From 2027-02-28"],
  ["2026-12-01 a +d due:2026-12-28 t:-1b", "ready", ""],
  ["2026-12-01 a +d t:2026-12-26", "later", "From 2026-12-26"],
  ["2026-12-01 a +d t:2026-12-25", "ready", ""],
  ["2026-12-01 a +d t:-3d", "ready", "t: has no due date"],
  ["2026-12-01 a +d t:garbage", "ready", "t: not understood"],
  ["2026-12-01 a +d @waiting dep:x t:2026-12-26", "waiting", "Waiting"],
  ["2026-12-01 a +d dep:x", "blocked", "Needs x"],
  ["2026-12-01 a +d dep:x", "ready", ""],
  ["2026-12-01 a +d dep:ghost", "blocked", "Needs ghost (unknown)"],
  ["2026-12-01 a +d dep:x dep:y", "blocked", "Needs y"],
  ["2026-12-01 a +d t:2026-12-26 dep:y", "later", "From 2026-12-26"],
  ["x 2026-12-02 2026-12-01 a +d dep:ghost", "done", ""],
];
const XOPEN = ["2026-11-01 x holder +d id:x"];
const XDONE = ["x 2026-11-20 2026-11-01 x holder +d id:x"];

STATUS.forEach(([line, status, reason], i) => {
  test("status row " + (i + 1) + ": " + line.slice(11), async () => {
    const more = i === 10 ? XOPEN : i === 13 ? ["2026-11-01 y holder +d id:y"] : [];
    const done = i === 9 || i === 11 || i === 13 ? XDONE : undefined;
    const item = await one(line, { more, done });
    assert.equal(item.status, status);
    if (reason) assert.ok(item.reason.startsWith(reason), item.reason);
  });
});

test("status: tuxedo's own t: is read as written, never by guessing", async () => {
  const item = await one("2026-12-01 a +d due:2026-12-29 t:-3d");
  assert.equal(item.t, "-3d");
  assert.equal(item.due, "2026-12-29");
});

test("status: waiting wins over later, later over blocked", async () => {
  const w = world();
  w.project("Demo", [
    "2026-12-01 a +d @waiting t:2026-12-30",
    "2026-12-01 b +d t:2026-12-30 dep:ghost",
    "2026-12-01 c +d dep:ghost",
  ]);
  const items = (await read(w)).items;
  assert.deepEqual(items.map((i) => i.status).sort(), ["blocked", "later", "waiting"]);
});

test("status: midnight in the Mac's time zone moves the day", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 a +d t:2026-12-26"]);
  const before = await read(w, { now: Date.UTC(2026, 11, 26, 4, 59, 59) });
  assert.equal(before.today, "2026-12-25");
  assert.equal(before.items[0].status, "later");
  const after = await read(w, { now: Date.UTC(2026, 11, 26, 5, 0, 0) });
  assert.equal(after.today, "2026-12-26");
  assert.equal(after.items[0].status, "ready");
});

test("status: a 25-hour day (clocks go back) is still one calendar day", async () => {
  const w = world();
  w.project("Demo", [
    "2026-10-01 a +d t:2026-11-02",
    "2026-10-01 b +d due:2026-11-02 t:-1d",
  ]);
  for (const at of [
    Date.UTC(2026, 10, 1, 4, 30),
    Date.UTC(2026, 10, 1, 5, 30),
    Date.UTC(2026, 10, 1, 6, 30),
    Date.UTC(2026, 10, 2, 4, 59, 59),
  ]) {
    const s = await read(w, { now: at });
    assert.equal(s.today, "2026-11-01");
    assert.equal(s.items.find((i) => i.raw.includes(" a ")).status, "later");
    assert.equal(s.items.find((i) => i.raw.includes(" b ")).status, "ready");
  }
  const next = await read(w, { now: Date.UTC(2026, 10, 2, 5, 0) });
  assert.equal(next.today, "2026-11-02");
  assert.equal(next.items.find((i) => i.raw.includes(" a ")).status, "ready");
});

test("status: a 23-hour day (clocks go forward) keeps day math in calendar days", async () => {
  const w = world();
  w.project("Demo", [
    "2026-03-01 a +d due:2026-03-09 t:-1d",
    "2026-03-01 b +d due:2026-03-10 t:-1d",
  ]);
  for (const at of [Date.UTC(2026, 2, 8, 6, 59), Date.UTC(2026, 2, 8, 7, 0)]) {
    const s = await read(w, { now: at });
    assert.equal(s.today, "2026-03-08");
    assert.equal(s.items.find((i) => i.raw.includes(" a ")).status, "ready");
    assert.equal(s.items.find((i) => i.raw.includes(" b ")).status, "later");
  }
});

test("status: business days and short months, leap day clamp", async () => {
  const w = world();
  w.project("Demo", [
    "2026-12-01 a +d due:2026-12-28 t:-2b",
    "2026-12-01 b +d due:2026-12-29 t:-5b",
    "2026-12-01 c +d due:2028-02-29 t:-1y",
    "2026-12-01 d +d due:2026-12-25 t:-1b",
  ]);
  const s = await read(w);
  const by = (k) => s.items.find((i) => i.raw.includes(" " + k + " "));
  assert.equal(by("a").reason, "");
  assert.equal(by("a").status, "ready");
  assert.equal(by("b").status, "ready");
  assert.equal(by("c").status, "later");
  assert.equal(by("c").reason, "From 2027-02-28");
  assert.equal(by("d").status, "ready");
});

test("rank: ready before everything, a ready task with no priority before a blocked (A)", async () => {
  const w = world();
  w.project("Demo", ["(A) 2026-12-01 blocked +d dep:ghost", "2026-12-01 plain +d"]);
  const s = await read(w);
  assert.deepEqual(
    s.items.map((i) => i.status),
    ["ready", "blocked"],
  );
});

test("rank: priority, then due, then project, then line order", async () => {
  const w = world();
  w.project("Beta", [
    "(B) 2026-12-01 b2 +beta due:2026-12-30",
    "(B) 2026-12-01 b1 +beta due:2026-12-29",
    "2026-12-01 nopri +beta",
    "(A) 2026-12-01 top +beta",
  ]);
  w.project("Alpha", [
    "(B) 2026-12-01 a1 +alpha due:2026-12-29",
    "2026-12-01 z1 +alpha",
    "2026-12-01 z2 +alpha",
  ]);
  const s = await read(w);
  const names = s.items.map((i) => i.raw.split(" ")[i.raw.startsWith("(") ? 2 : 1]);
  assert.deepEqual(names, ["top", "a1", "b1", "b2", "z1", "z2", "nopri"]);
});

test("rank: no due sorts after a due date inside one priority", async () => {
  const w = world();
  w.project("Demo", [
    "(B) 2026-12-01 undated +d",
    "(B) 2026-12-01 dated +d due:2027-06-01",
  ]);
  const s = await read(w);
  assert.deepEqual(
    s.items.map((i) => i.raw.split(" ")[2]),
    ["dated", "undated"],
  );
});

test("reads: one global read, one ls per route from its folder with both files named", async () => {
  const w = world();
  const a = w.project("Alpha", ["2026-12-01 a1 +alpha"]);
  const b = w.project("Beta", ["2026-12-01 b1 +beta"]);
  const s = await read(w);
  assert.equal(s.error, undefined);
  const starts = w.calls().filter((c) => c.ev === "start");
  assert.equal(starts.length, 3);
  assert.equal(starts.filter((c) => c.cwd === w.home).length, 1);
  const home = starts.find((c) => c.cwd === w.home);
  assert.deepEqual(home, {
    ev: "start",
    at: home.at,
    cwd: w.home,
    todo: join(w.home, "todo.txt"),
    done: join(w.home, "done.txt"),
    args: ["--json", "ls"],
  });
  for (const folder of [a, b]) {
    const c = starts.find((x) => x.cwd === folder);
    assert.equal(c.todo, join(folder, "todo.txt"));
    assert.equal(c.done, join(folder, "done.txt"));
    assert.deepEqual(c.args, ["--json", "ls"]);
  }
});

test("reads: a snapshot makes exactly one global read, with Personal built from the same rows", async () => {
  const w = world();
  w.addGlobal("2026-12-01 call the dentist @phone");
  w.addGlobal("x 2026-12-02 2026-12-01 buy milk");
  w.project("Alpha", ["2026-12-01 a1 +alpha dep:ghost"]);
  const s = await read(w);
  assert.equal(s.error, undefined);
  assert.equal(s.personal, 2);
  const globals = w
    .calls()
    .filter((c) => c.ev === "start" && c.cwd === w.home && c.args[1] === "ls");
  assert.equal(globals.length, 1);
});

test("reads: routes run 6 at a time", async () => {
  const w = world();
  for (let i = 0; i < 14; i++) {
    const f = w.project("P" + i, ["2026-12-01 t" + i + " +p" + i]);
    w.mode(f, "gate");
  }
  writeFileSync(join(w.bin, "gate"), "6");
  const s = await read(w, { timeout: 60000 });
  assert.equal(s.total, 14);
  let live = 0;
  let peak = 0;
  let firstEnd = -1;
  const events = w.calls().filter((c) => c.cwd !== w.home);
  events.forEach((c, i) => {
    if (c.ev === "end" && firstEnd < 0) firstEnd = i;
    live += c.ev === "start" ? 1 : -1;
    peak = Math.max(peak, live);
  });
  assert.equal(peak, 6);
  assert.equal(firstEnd, 6, "the first reply comes only after all six started");
  const seventh = events
    .map((c, i) => (c.ev === "start" ? i : -1))
    .filter((i) => i >= 0)[6];
  assert.ok(seventh > firstEnd, "the seventh route starts only after a slot is freed");
});

test("reads: ordinary global tasks, open and done, are Personal; route records are in neither Personal nor the total", async () => {
  const w = world();
  w.addGlobal("2026-12-01 call dentist @phone");
  w.addGlobal("x 2026-12-02 2026-12-01 buy milk");
  w.project("Alpha", ["2026-12-01 a1 +alpha", "x 2026-12-02 2026-12-01 a2 +alpha"]);
  w.project("Old", ["2026-12-01 gone +old"], { open: false });
  const s = await read(w);
  assert.equal(s.personal, 2);
  assert.equal(s.total, 4);
  assert.equal(s.items.length, 4);
  assert.ok(s.items.every((i) => !i.contexts.includes("route")));
  assert.deepEqual(
    s.items
      .filter((i) => i.route === null)
      .map((i) => i.status)
      .sort(),
    ["done", "ready"],
  );
  assert.ok(!s.items.some((i) => i.raw.includes("gone")));
  assert.deepEqual(
    s.routes.map((r) => r.name),
    ["Alpha"],
  );
});

test("reads: each item carries its route and tuxedo's own fields", async () => {
  const w = world();
  w.project("Alpha", [
    "(A) 2026-12-01 hello +alpha @home due:2026-12-30 rec:+1w id:h1 note:/n/p.md pr:https://e.test/1 report:/r.md",
  ]);
  const [item] = (await read(w)).items;
  assert.deepEqual({ ...item.route, id: 0 }, { id: 0, tag: "alpha", name: "Alpha" });
  assert.equal(item.priority, "A");
  assert.equal(item.due, "2026-12-30");
  assert.equal(item.rec, "+1w");
  assert.deepEqual(item.contexts, ["home"]);
  assert.equal(item.id, "h1");
  assert.equal(item.note, "…/p.md");
  assert.equal(item.noteOutside, true);
  assert.equal(item.pr, "https://e.test/1");
  assert.equal(item.report, "…/r.md");
});

test("deps: resolved in the global list first, then the routes", async () => {
  const w = world();
  w.addGlobal("2026-12-01 global open +home id:g1");
  w.addGlobal("x 2026-12-02 2026-12-01 global done +home id:g2");
  w.project("Alpha", [
    "2026-12-01 needs open g +alpha dep:g1",
    "2026-12-01 needs done g +alpha dep:g2",
    "2026-12-01 needs route +alpha dep:r1",
    "2026-12-01 holder +alpha id:r1",
  ]);
  const s = await read(w);
  const by = (k) => s.items.find((i) => i.raw.includes(" " + k));
  assert.equal(by("needs open g").reason, "Needs g1");
  assert.equal(by("needs done g").status, "ready");
  assert.equal(by("needs route").reason, "Needs r1");
});

test("deps: an id the lists only hold in done.txt comes from lsa", async () => {
  const w = world();
  const f = w.project("Alpha", ["2026-12-01 waits +alpha dep:old"]);
  w.lsa(f, ["x 2026-11-20 2026-11-01 old +alpha id:old"]);
  const s = await read(w);
  assert.equal(s.items[0].status, "ready");
  assert.ok(w.calls().some((c) => c.args[1] === "lsa"));
});

test("deps: no lsa call when every dep is already resolved", async () => {
  const w = world();
  w.project("Alpha", ["2026-12-01 a +alpha dep:b", "2026-12-01 b +alpha id:b"]);
  await read(w);
  assert.ok(!w.calls().some((c) => c.args[1] === "lsa"));
});

test("reads: a path with a space is read", async () => {
  const w = world();
  w.project("AI visibility", ["2026-12-01 spaced +ai"]);
  const s = await read(w);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].route.name, "AI visibility");
  assert.match(s.items[0].route.id, /^[0-9a-f]{16}$/);
});

test("reads: a missing file is reported and never runs tuxedo; others still show", async () => {
  const w = world();
  w.project("Alpha", ["2026-12-01 a1 +alpha"]);
  w.addGlobal(
    "2026-11-01 Ghost +ghost @route todo:" + join(w.root, "nowhere", "todo.txt"),
  );
  const s = await read(w);
  assert.equal(s.items.length, 1);
  assert.equal(s.skipped.length, 1);
  assert.equal(s.skipped[0].reason, "todo.txt is missing or unreadable");
  assert.ok(!w.calls().some((c) => c.cwd.includes("nowhere")));
});

test("reads: a route that times out is reported and does not hide the rest", async () => {
  const w = world();
  const slow = w.project("Slow", ["2026-12-01 s1 +slow"]);
  w.project("Fast", ["2026-12-01 f1 +fast"]);
  w.mode(slow, "hang");
  const s = await read(w, { timeout: 8000 });
  assert.equal(s.error, undefined);
  assert.equal(s.items.length, 1);
  assert.equal(s.routes.find((r) => r.name === "Slow").error, "tuxedo timed out");
  assert.equal(s.routes.find((r) => r.name === "Fast").count, 1);
});

test("reads: a route that fails to run is reported, others stay", async () => {
  const w = world();
  const bad = w.project("Bad", ["2026-12-01 b +bad"]);
  w.project("Good", ["2026-12-01 g +good"]);
  w.mode(bad, "fail");
  const s = await read(w);
  assert.equal(s.items.length, 1);
  assert.equal(s.routes.find((r) => r.name === "Bad").error, "tuxedo failed");
});

test("reads: bad JSON or a changed shape says tuxedo output changed, with no partial data", async () => {
  for (const mode of ["garbage", "shape"]) {
    const w = world();
    w.project("Good", ["2026-12-01 g +good"]);
    const bad = w.project("Bad", ["2026-12-01 b +bad"]);
    w.mode(bad, mode);
    const s = await read(w);
    assert.deepEqual(s, { error: "tuxedo output changed" });
    const g = world();
    g.project("Good", ["2026-12-01 g +good"]);
    g.mode(g.home, mode);
    assert.deepEqual(await read(g), { error: "tuxedo output changed" });
  }
});

test("reads: a row with the wrong field types says tuxedo output changed", async () => {
  const w = world();
  const f = w.project("Alpha", ["2026-12-01 a +alpha"]);
  writeFileSync(
    join(f, "todo.txt.json"),
    JSON.stringify([{ n: 1, raw: "a", done: "no" }]),
  );
  assert.deepEqual(await read(w), { error: "tuxedo output changed" });
});

test("reads: tuxedo is missing", async () => {
  const w = world();
  const s = await readTodos({
    home: w.home,
    tuxedo: join(w.bin, "nope"),
    now: NOON,
    timeZone: NY,
  });
  assert.equal(s.error, "tuxedo not found");
});

test("reads: tuxedo is resolved once per snapshot", async () => {
  const w = world();
  w.project("Alpha", ["2026-12-01 a +alpha"]);
  const old = process.env.PATH;
  process.env.PATH = w.bin + ":" + old;
  try {
    const s = await readTodos({ home: w.home, now: NOON, timeZone: NY });
    assert.equal(s.items.length, 1);
  } finally {
    process.env.PATH = old;
  }
});

test("reads: list files keep the same checksum before and after", async () => {
  const w = world();
  w.addGlobal("2026-12-01 personal");
  w.project("Alpha", ["2026-12-01 a1 +alpha dep:ghost"]);
  const before = w.sums();
  await read(w);
  await read(w);
  assert.deepEqual(w.sums(), before);
});

test("pack: chunks round-trip", async () => {
  const w = world();
  w.project(
    "Alpha",
    Array.from(
      { length: 300 },
      (_, i) => "2026-12-01 task number " + i + " +alpha due:2026-12-30",
    ),
  );
  const snap = await read(w);
  const chunks = pack(snap);
  assert.ok(chunks.length > 1);
  assert.deepEqual(unpack(chunks), JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(unpack(pack({ error: "tuxedo output changed" })), {
    error: "tuxedo output changed",
  });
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
          resolve({ status: res.statusCode, body, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });

const boot = async (w, args, env = {}) => {
  const port = await freePort();
  const child = spawn(process.execPath, [HELPER, ...args], {
    env: {
      ...process.env,
      HOME: w.home,
      PATH: w.bin + ":" + process.env.PATH,
      MITO_HELPER_PORT: String(port),
      ...env,
    },
    stdio: "ignore",
  });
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

test("server: /todo serves one chunked snapshot; GET only, exact Host, no Origin; refresh reads at once", async () => {
  const w = world();
  w.project("Alpha", ["2026-12-01 a1 +alpha"]);
  const { port, child } = await boot(w, ["todo"]);
  try {
    const ok = await get(port, "/todo");
    assert.equal(ok.status, 200);
    assert.equal(ok.headers["transfer-encoding"], "chunked");
    assert.match(ok.headers["content-type"], /application\/json/);
    const snap = unpack(JSON.parse(ok.body));
    assert.equal(snap.total, 1);
    const reads = () =>
      w.calls().filter((c) => c.ev === "start" && c.cwd === w.home).length;
    const first = reads();
    await get(port, "/todo");
    assert.equal(reads(), first);
    w.addGlobal("2026-12-01 fresh");
    const fresh = unpack(JSON.parse((await get(port, "/todo?refresh=1")).body));
    assert.equal(fresh.total, 2);
    assert.equal((await get(port, "/todo", { method: "POST" })).status, 405);
    assert.equal(
      (await get(port, "/todo", { headers: { origin: "http://x.test" } })).status,
      403,
    );
    assert.equal((await get(port, "/todo", { headers: { origin: "" } })).status, 403);
    assert.equal((await get(port, "/todo", { host: "evil.test" })).status, 403);
    assert.equal((await get(port, "/docs")).status, 404);
  } finally {
    child.kill();
  }
});

test("server: tuxedo output changed is served, not partial data", async () => {
  const w = world();
  w.mode(w.home, "garbage");
  const { port, child } = await boot(w, ["todo"]);
  try {
    const res = await get(port, "/todo");
    assert.equal(res.status, 200);
    assert.deepEqual(unpack(JSON.parse(res.body)), { error: "tuxedo output changed" });
  } finally {
    child.kill();
  }
});

test("server: no todo route unless todo is named", async () => {
  const w = world();
  const { port, child } = await boot(w, ["docs"]);
  try {
    assert.equal((await get(port, "/todo")).status, 404);
  } finally {
    child.kill();
  }
});

const demoFolder = (w) => join(w.root, "repos", "Demo");
const personalCount = (snap, raw) =>
  snap.items.filter((i) => !i.route && i.raw === raw).length;

test("U12-01: a todo.txt swapped for a link into HOME before launch is refused, Personal is not duplicated", async () => {
  const w = world();
  w.addGlobal("2026-12-01 personal one");
  const folder = w.project("Demo", ["2026-12-01 demo task +demo"]);
  writeFileSync(join(w.home, "other.txt"), "2026-12-01 other\n");
  const snap = await read(w, {
    beforeLaunch: (x) => {
      if (x.folder !== folder) return;
      renameSync(join(folder, "todo.txt"), join(folder, "real.txt"));
      symlinkSync(join(w.home, "other.txt"), join(folder, "todo.txt"));
    },
  });
  assert.equal(personalCount(snap, "2026-12-01 personal one"), 1);
  assert.ok(snap.routes[0].error, "route carries an error");
  assert.equal(snap.items.filter((i) => i.route).length, 0);
});

test("U12-13: a project todo.txt that is a real link is skipped and never run", async () => {
  const w = world();
  w.addGlobal("2026-12-01 personal one");
  const folder = w.project("Demo", ["2026-12-01 demo task +demo"]);
  writeFileSync(join(w.home, "other.txt"), "2026-12-01 other\n");
  renameSync(join(folder, "todo.txt"), join(folder, "real.txt"));
  symlinkSync(join(w.home, "other.txt"), join(folder, "todo.txt"));
  assert.ok(lstatSync(join(folder, "todo.txt")).isSymbolicLink());
  const snap = await read(w);
  assert.equal(snap.routes.length, 0);
  assert.equal(snap.skipped.length, 1);
  assert.match(snap.skipped[0].reason, /link/);
  assert.equal(personalCount(snap, "2026-12-01 personal one"), 1);
  assert.equal(w.calls().filter((c) => c.cwd === folder).length, 0);
});

test("U12-01: a project folder that is HOME by identity is refused", async () => {
  const w = world();
  w.addGlobal("2026-12-01 personal one");
  const alias = join(w.root, "alias");
  symlinkSync(w.home, alias);
  w.addGlobal("2026-11-01 Alias +alias @route todo:" + alias + "/todo.txt");
  const snap = await read(w);
  assert.equal(personalCount(snap, "2026-12-01 personal one"), 1);
  assert.equal(snap.routes.filter((r) => r.name === "Alias").length, 0);
});

test("U12-02: todo.txt moved before the ls launch is refused and never recreated", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 demo task +demo"]);
  const snap = await read(w, {
    beforeLaunch: (x) => {
      if (x.folder === folder)
        renameSync(join(folder, "todo.txt"), join(folder, "moved.txt"));
    },
  });
  assert.ok(snap.routes[0].error, "route carries an error");
  assert.equal(snap.items.filter((i) => i.route).length, 0);
  assert.equal(
    existsSync(join(folder, "todo.txt")),
    false,
    "the missing path stays absent",
  );
  assert.deepEqual(snap.created, []);
  assert.equal(w.calls().filter((c) => c.cwd === folder).length, 0);
});

test("U12-02: todo.txt moved before the lsa launch is refused, never recreated, and reported on the route", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 demo task +demo dep:old"]);
  const snap = await read(w, {
    beforeLaunch: (x, verb) => {
      if (x.folder === folder && verb === "lsa")
        renameSync(join(folder, "todo.txt"), join(folder, "moved.txt"));
    },
  });
  assert.equal(
    existsSync(join(folder, "todo.txt")),
    false,
    "the missing path stays absent",
  );
  assert.ok(snap.routes[0].error, "route carries an error");
  assert.equal(snap.items.filter((i) => i.route).length, 0);
  assert.equal(
    w.calls().filter((c) => c.cwd === folder && c.args[1] === "lsa").length,
    0,
  );
});

test("U12-02: todo.txt swapped while tuxedo runs discards the result", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 demo task +demo"]);
  w.mode(folder, "slow");
  const snap = await read(w, {
    beforeLaunch: (x) =>
      x.folder === folder &&
      setTimeout(() => {
        renameSync(join(folder, "todo.txt"), join(folder, "moved.txt"));
        writeFileSync(join(folder, "todo.txt"), "other\n");
      }, 30),
  });
  assert.ok(snap.routes[0].error);
  assert.equal(snap.items.filter((i) => i.route).length, 0);
});

test("U12-03: a malformed lsa result rejects the snapshot", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 a +demo dep:old"]);
  writeFileSync(join(folder, "todo.txt.lsa.json"), "{}");
  const snap = await read(w);
  assert.deepEqual(snap.error, "tuxedo output changed");
});

test("U12-04: a project's own @route row is neither counted nor indexed", async () => {
  const w = world();
  const folder = w.project("Demo", [
    "2026-12-01 a +demo dep:n dep:q",
    "2026-11-01 sub +sub @route todo:/x/todo.txt id:n",
  ]);
  w.lsa(folder, ["x 2026-11-20 2026-11-01 old +sub @route todo:/y/todo.txt id:q"]);
  const snap = await read(w);
  assert.equal(snap.routes[0].open, 1);
  assert.equal(snap.items.filter((i) => i.route).length, 1);
  const item = snap.items.find((i) => i.raw.includes("dep:n"));
  assert.equal(item.status, "blocked");
  assert.ok(
    item.reason.includes("n (unknown)") && item.reason.includes("q (unknown)"),
    item.reason,
  );
});

test("U12-05: a tab before dep: still counts", async () => {
  const item = await one("2026-12-01 a +d\tdep:s", {
    more: ["2026-11-01 s holder +d id:s"],
  });
  assert.equal(item.status, "blocked");
  assert.deepEqual(item.deps, ["s"]);
});

test("U12-06: a burst of five refreshes shares one read", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 a +demo dep:ghost"]);
  const feed = createTodoFeed({
    home: w.home,
    tuxedo: w.standin,
    now: () => NOON,
    timeZone: NY,
  });
  const snaps = await Promise.all([1, 2, 3, 4, 5].map(() => feed.refresh()));
  assert.ok(snaps.every((s) => s === snaps[0]));
  const calls = w.calls().filter((c) => c.ev === "start");
  const per = (cwd, verb) =>
    calls.filter((c) => c.cwd === cwd && c.args[1] === verb).length;
  assert.equal(per(w.home, "ls"), 1);
  assert.equal(per(demoFolder(w), "ls"), 1);
  assert.ok(per(w.home, "lsa") <= 1);
  assert.ok(per(demoFolder(w), "lsa") <= 1);
  const again = await feed.refresh();
  assert.notEqual(again, snaps[0]);
});

const rawGet = (port, lines) =>
  new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () =>
      sock.write(
        "GET /todo HTTP/1.1\r\n" + lines.join("\r\n") + "\r\nConnection: close\r\n\r\n",
      ),
    );
    let body = "";
    sock.on("data", (c) => (body += c));
    sock.on("end", () => resolve(Number(/^HTTP\/1.1 (\d+)/.exec(body)?.[1])));
    sock.on("error", reject);
  });

test("server U12-07/08: one exact Host, no fetch metadata, hardening headers on /todo", async () => {
  const w = world();
  w.project("Alpha", ["2026-12-01 a1 +alpha"]);
  const { port, child } = await boot(w, ["todo"]);
  try {
    const host = "Host: 127.0.0.1:" + port;
    assert.equal(await rawGet(port, [host]), 200);
    assert.equal(await rawGet(port, [host, "Host: evil.test"]), 403);
    assert.equal(await rawGet(port, [host, host]), 403);
    assert.equal(await rawGet(port, ["Host: evil.test", host]), 403);
    for (const h of [
      "Sec-Fetch-Site: cross-site",
      "Sec-Fetch-Dest: image",
      "Referer: http://x.test/",
    ])
      assert.equal(await rawGet(port, [host, h]), 403, h);
    assert.equal(await rawGet(port, [host, "Sec-Fetch-Mode: cors"]), 200);
    const ok = await get(port, "/todo");
    assert.equal(ok.headers["x-frame-options"], "DENY");
    assert.equal(
      ok.headers["content-security-policy"],
      "frame-ancestors 'none'; default-src 'none'",
    );
    assert.equal(ok.headers["cache-control"], "no-store");
  } finally {
    child.kill();
  }
});

const crc32Of = (text) => {
  let c = 0xffffffff;
  for (let i = 0; i < text.length; i++) {
    c ^= text.charCodeAt(i);
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
};

const bigSnapshot = (count, size) => ({
  at: NOON,
  items: Array.from({ length: count }, (_, i) => ({ n: i, raw: "x".repeat(size) })),
});

test("U12-09: an oversize snapshot packs to a compact explicit error", () => {
  const big = bigSnapshot(908, 1100);
  const chunks = pack(big);
  assert.ok(chunks.length < 20);
  const got = unpack(chunks);
  assert.equal(got.error, "snapshot too large");
  assert.ok(got.size > 921600 && got.limit === 921600);
  assert.equal(unpack(pack(bigSnapshot(900, 600))).items.length, 900);
});

test("U12-10: chunks of two snapshots never combine, gaps and repeats are rejected", () => {
  const a = pack(bigSnapshot(40, 200));
  const b = pack({ at: NOON + 1, items: bigSnapshot(40, 200).items });
  assert.ok(a.length > 2 && a.length === b.length);
  assert.equal(unpack(a).items.length, 40);
  assert.throws(() => unpack([a[0], b[1], ...a.slice(2)]));
  assert.throws(() => unpack(a.slice(1)));
  assert.throws(() => unpack(a.slice(0, -1)));
  assert.throws(() => unpack([...a, a[0]]));
  assert.throws(() => unpack([a[0], a[0], ...a.slice(2)]));
  assert.throws(() => unpack([]));
  const lied = a.map((c, i) => (i ? c : { ...c, p0: c.p0.slice(1) }));
  assert.throws(() => unpack(lied));
});

test("U12-13: the sid carries a CRC-32 and the length; an equal-length corrupted chunk is rejected", () => {
  const a = pack(bigSnapshot(40, 200));
  const sid = a[0].text.split(":")[5];
  assert.match(sid, /^[0-9a-f]{12}$/);
  const body = (c) =>
    Object.keys(c)
      .filter((k) => /^p\d+$/.test(k))
      .sort((x, y) => x.slice(1) - y.slice(1))
      .map((k) => c[k])
      .join("");
  const encoded = a.map(body).join("");
  assert.equal(parseInt(sid.slice(8), 16), encoded.length & 0xffff);
  assert.equal(parseInt(sid.slice(0, 8), 16), crc32Of(encoded));
  assert.equal(unpack(a).items.length, 40);
  const flip = (ch) => (ch === "A" ? "B" : "A");
  const bad = a.map((c, i) =>
    i === 1 ? { ...c, p0: flip(c.p0[0]) + c.p0.slice(1) } : c,
  );
  assert.equal(body(bad[1]).length, body(a[1]).length);
  assert.throws(() => unpack(bad), /inconsistent/);
  const swapped = a.map((c) => ({
    ...c,
    text: c.text.replace(sid, sid.slice(0, 8) + "0000"),
  }));
  assert.throws(() => unpack(swapped), /inconsistent/);
});

test("U12-12: a route with a tab before todo: is read", async () => {
  const w = world();
  const folder = w.list(join(w.root, "repos", "Tabbed"), [
    "2026-12-01 tabbed task +tabbed",
  ]);
  w.addGlobal("2026-11-01 Tabbed +tabbed @route\ttodo:" + join(folder, "todo.txt"));
  const snap = await read(w);
  assert.equal(snap.skipped.length, 0);
  assert.equal(snap.routes.length, 1);
  assert.equal(snap.items.filter((i) => i.route).length, 1);
});

test("U12-03: an lsa envelope that is not ok:true action:listall rejects the snapshot", async () => {
  const bad = [
    { ok: false, action: "listall" },
    { ok: true, action: "other" },
    { action: "listall" },
    { ok: true },
  ];
  for (const envelope of bad) {
    const w = world();
    const folder = w.project("Demo", ["2026-12-01 Requires dep:y +demo"]);
    writeFileSync(
      join(folder, "todo.txt.lsa.json"),
      JSON.stringify({
        ...envelope,
        todo: [],
        done: [parse("x 2026-11-20 2026-11-01 archive +demo id:y", 1)],
      }),
    );
    assert.deepEqual(
      await read(w),
      { error: "tuxedo output changed" },
      JSON.stringify(envelope),
    );
  }
});

const emptyHome = () => realpathSync(mkdtempSync(join(tmpdir(), "mito-empty-home-")));

test("U12-11: readTodos never creates a missing global list", async () => {
  const w = world();
  const home = emptyHome();
  const snap = await readTodos({ home, tuxedo: w.standin, now: NOON, timeZone: NY });
  assert.equal(snap.error, "no global list");
  assert.deepEqual(readdirSync(home), []);
  assert.equal(w.calls().length, 0);
});

test("U12-11: a todo.txt that is a folder is not a global list", async () => {
  const w = world();
  const home = emptyHome();
  mkdirSync(join(home, "todo.txt"));
  const snap = await readTodos({ home, tuxedo: w.standin, now: NOON, timeZone: NY });
  assert.equal(snap.error, "no global list");
  assert.equal(w.calls().length, 0);
});

test("U12-11: the feed never creates a missing global list", async () => {
  const w = world();
  const home = emptyHome();
  const feed = createTodoFeed({ home, tuxedo: w.standin, now: () => NOON, timeZone: NY });
  assert.equal((await feed.refresh()).error, "no global list");
  assert.deepEqual(readdirSync(home), []);
});

test("U12-11: server startup and a GET never create a missing global list", async () => {
  const w = world();
  const home = emptyHome();
  const { port, child } = await boot({ home, bin: w.bin }, ["todo"]);
  try {
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(readdirSync(home), [], "after startup");
    const res = await get(port, "/todo?refresh=1");
    assert.equal(res.status, 200);
    assert.equal(unpack(JSON.parse(res.body)).error, "no global list");
    assert.deepEqual(readdirSync(home), [], "after a GET");
  } finally {
    child.kill();
  }
});

test("U12-14: a dependency done in a surviving archive is found after a moved route is dropped", async () => {
  const w = world();
  w.addGlobal("2026-12-01 Task dep:old");
  w.addGlobal("2026-12-01 Other dep:ghost");
  const folder = w.project("Demo", ["x 2026-12-01 2026-11-01 holder +demo id:old"]);
  w.lsa(w.home, ["x 2026-12-01 2026-11-01 archive id:old"]);
  const steady = await read(w);
  assert.equal(steady.items.find((i) => i.raw.includes("Task")).status, "ready");
  const moved = await read(w, {
    beforeLaunch: (x, verb) => {
      if (x.folder === folder && verb === "lsa")
        renameSync(join(folder, "todo.txt"), join(folder, "moved.txt"));
    },
  });
  assert.ok(moved.routes[0].error);
  assert.equal(moved.items.find((i) => i.raw.includes("Task")).status, "ready");
});

test("U12-16: a silent sandbox refusal at the archive lookup stops the snapshot", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Wait dep:old +demo"]);
  const refuse = join(w.bin, "refuse-lsa");
  writeFileSync(
    refuse,
    '#!/bin/sh\ncase "$*" in *lsa*) exit 71;; esac\nshift 2\nexec "$@"\n',
  );
  chmodSync(refuse, 0o755);
  injectSandbox(refuse);
  try {
    const snap = await read(w);
    assert.deepEqual(snap, { error: READ_ONLY_FAILED });
  } finally {
    injectSandbox(process.env.MITO_TEST_PASSTHROUGH);
  }
});

test("U12-16: a project ls the sandbox silently refuses is a read-only error on the route", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Plain +demo"]);
  const refuse = join(w.bin, "refuse-project");
  writeFileSync(
    refuse,
    '#!/bin/sh\ncase "$PWD" in */repos/*) exit 71;; esac\nshift 2\nexec "$@"\n',
  );
  chmodSync(refuse, 0o755);
  injectSandbox(refuse);
  try {
    const snap = await read(w);
    assert.equal(snap.routes[0].error, READ_ONLY_FAILED);
    assert.equal(snap.items.filter((i) => i.route).length, 0);
  } finally {
    injectSandbox(process.env.MITO_TEST_PASSTHROUGH);
  }
});

test("read-only launch: readTodos and its per-list launches fail closed too", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Plain +demo"]);
  injectSandbox(join(w.root, "no-such-sandbox"));
  try {
    assert.deepEqual(await read(w), { error: READ_ONLY_FAILED });
    assert.equal(w.calls().length, 0);
  } finally {
    injectSandbox(process.env.MITO_TEST_PASSTHROUGH);
  }
});

const archiveFailure = async (where, body, timeout) => {
  const w = world();
  w.addGlobal("2026-12-01 Task dep:old");
  w.project("Demo", ["2026-12-01 Other dep:ghost"]);
  w.lsa(w.home, ["x 2026-12-01 2026-11-01 archive id:old"]);
  const fake = join(w.bin, "fail-lsa");
  writeFileSync(
    fake,
    '#!/bin/sh\ncase "$*" in *lsa*) case "$PWD" in ' +
      (where === "home" ? w.home : "*/repos/*") +
      ") printf 'mito-sandbox-entered\\n'; " +
      body +
      ';; esac;; esac\nshift 2\nexec "$@"\n',
  );
  chmodSync(fake, 0o755);
  injectSandbox(fake);
  try {
    return await read(w, timeout ? { timeout } : {});
  } finally {
    injectSandbox(process.env.MITO_TEST_PASSTHROUGH);
  }
};

for (const [name, body, timeout, message] of [
  ["exit 1", "exit 1", 0, "tuxedo failed"],
  ["exit 71 after the sentinel", "exit 71", 0, "tuxedo failed"],
  ["a timeout", "exec sleep 60", 1500, "tuxedo timed out"],
]) {
  test(
    "U12-17: the home archive lookup failing with " + name + " fails the snapshot",
    async () => {
      const snap = await archiveFailure("home", body, timeout);
      assert.deepEqual({ error: snap.error }, { error: message });
      assert.equal(snap.items, undefined);
    },
  );

  test(
    "U12-17: a project archive lookup failing with " + name + " is that route's error",
    async () => {
      const snap = await archiveFailure("project", body, timeout);
      assert.equal(snap.error, undefined);
      assert.equal(snap.routes[0].error, message);
      assert.equal(snap.items.filter((i) => i.route).length, 0);
      assert.equal(snap.items.find((i) => i.raw.includes("Task")).status, "ready");
    },
  );
}

test("U12-18: a task note gets a key from its task id and opens the right file in the docs snapshot", async () => {
  const w = world();
  const folder = w.project("Notes", [
    "2026-12-01 with note +notes id:t1 note:docs/plans/b.md",
    "2026-12-01 no id +notes note:docs/plans/a.md",
    "2026-12-01 no note +notes id:t3",
  ]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# plan a\n");
  writeFileSync(join(folder, "docs", "plans", "b.md"), "# plan b\n");
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  const byId = (id) => snap.items.find((i) => i.id === id);
  assert.equal(byId("t1").noteKey, docs.keyFor("t1"));
  assert.match(byId("t1").noteKey, /^[0-9a-f]{16}$/);
  assert.equal(snap.items.find((i) => i.raw.includes("no id")).noteKey, null);
  assert.equal(byId("t3").noteKey, null);
  assert.equal(snap.items.find((i) => i.raw.includes("no id")).note, "docs/plans/a.md");
  const asked = noteRequests(snap);
  assert.deepEqual(asked, [{ ref: "t1", folder, path: "docs/plans/b.md" }]);
  const shown = unpackChunks(packDocs(await docs.snapshot({ notes: asked })));
  const jump = jumpFor({ data: shown }, byId("t1").noteKey, "docs/plans/b.md");
  assert.equal(jump.text, "# plan b\n");
  assert.equal(jumpFor({ data: shown }, byId("t3").noteKey, "x"), null);
  const feed = createTodoFeed({
    home: w.home,
    tuxedo: w.standin,
    now: () => NOON,
    timeZone: NY,
    keyFor: docs.keyFor,
  });
  assert.equal(
    (await feed.refresh()).items.find((i) => i.id === "t1").noteKey,
    docs.keyFor("t1"),
  );
});

test("U12-19: with todo and docs on, GET /docs opens a task note from the todo feed", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 Alpha +demo id:a note:docs/plans/a.md"]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# a\n");
  const { port, child } = await boot(w, ["todo", "docs"]);
  try {
    const todo = unpack(JSON.parse((await get(port, "/todo")).body));
    const alpha = todo.items.find((i) => i.id === "a");
    assert.match(alpha.noteKey, /^[0-9a-f]{16}$/);
    const shown = unpackChunks(JSON.parse((await get(port, "/docs")).body));
    const jump = jumpFor({ data: shown }, alpha.noteKey, "docs/plans/a.md");
    assert.match(jump.text, /^# a/);
  } finally {
    child.kill();
  }
});

test("U12-19: docs alone still serves /docs without notes", async () => {
  const w = world();
  const { port, child } = await boot(w, ["docs"]);
  try {
    assert.equal((await get(port, "/docs")).status, 200);
  } finally {
    child.kill();
  }
});

test("U12-21: Personal and a project sharing an id get no key and open no file", async () => {
  const w = world();
  w.addGlobal("2026-12-01 Personal id:same note:docs/plans/a.md");
  const folder = w.project("Demo", [
    "2026-12-01 Project +demo id:same note:docs/plans/b.md",
  ]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# a\n");
  writeFileSync(join(folder, "docs", "plans", "b.md"), "# b\n");
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  assert.ok(snap.items.filter((i) => i.id === "same").every((i) => i.noteKey === null));
  const asked = noteRequests(snap);
  assert.deepEqual(asked, []);
  const shown = unpackChunks(packDocs(await docs.snapshot({ notes: asked })));
  assert.equal(jumpFor({ data: shown }, docs.keyFor("same"), "docs/plans/a.md"), null);
});

test("U12-21: a Personal note with a unique id gets no key", async () => {
  const w = world();
  w.addGlobal("2026-12-01 Personal id:solo note:docs/plans/a.md");
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  assert.equal(snap.items.find((i) => i.id === "solo").noteKey, null);
});

const httpTodo = async (w, env = {}) => {
  const { port, child } = await boot(w, ["todo", "docs"], env);
  try {
    return unpack(JSON.parse((await get(port, "/todo")).body));
  } finally {
    child.kill();
  }
};

test("U12-21: two routed projects sharing an id get no key over HTTP", async () => {
  const w = world();
  for (const [name, body] of [
    ["Demo", "# Demo\n"],
    ["Other", "# Other\n"],
  ]) {
    const folder = w.project(name, [
      "2026-12-01 Task +" + name.toLowerCase() + " id:twice note:docs/plans/a.md",
    ]);
    mkdirSync(join(folder, "docs", "plans"), { recursive: true });
    writeFileSync(join(folder, "docs", "plans", "a.md"), body);
  }
  const snap = await httpTodo(w);
  const twice = snap.items.filter((i) => i.id === "twice");
  assert.equal(twice.length, 2);
  assert.ok(twice.every((i) => i.noteKey === null));
});

test("U12-21: a Personal row without a note and a project row with one sharing an id get no key over HTTP", async () => {
  const w = world();
  w.addGlobal("2026-12-01 Personal id:plain");
  const folder = w.project("Demo", [
    "2026-12-01 Task +demo id:plain note:docs/plans/a.md",
  ]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# Demo\n");
  const snap = await httpTodo(w);
  assert.ok(snap.items.filter((i) => i.id === "plain").every((i) => i.noteKey === null));
});

test("U12-21: a unique routed id still gets a key over HTTP", async () => {
  const w = world();
  const folder = w.project("Demo", [
    "2026-12-01 Task +demo id:solo note:docs/plans/a.md",
  ]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# Demo\n");
  const snap = await httpTodo(w);
  assert.match(snap.items.find((i) => i.id === "solo").noteKey, /^[0-9a-f]{16}$/);
});

test("U12-20: root, Windows and UNC notes show as an outside last segment on decoded /todo", async () => {
  const w = world();
  w.project("Demo", [
    "2026-12-01 Root +demo id:r note:/",
    "2026-12-01 Win +demo id:w note:C:\\Work\\Résumé.md",
    "2026-12-01 Fwd +demo id:f note:D:/Work/x.md",
    "2026-12-01 Unc +demo id:u note:\\\\srv\\share\\Plan.md",
  ]);
  const snap = await httpTodo(w);
  const by = (id) => snap.items.find((i) => i.id === id);
  for (const [id, note] of [
    ["r", "…/"],
    ["w", "C:…/Résumé.md"],
    ["f", "D:…/x.md"],
    ["u", "…/Plan.md"],
  ]) {
    assert.equal(by(id).note, note, id);
    assert.equal(by(id).noteOutside, true, id);
    assert.ok(by(id).raw.endsWith("note:" + note), by(id).raw);
  }
  for (const s of strings(snap)) assert.ok(!/[A-Za-z]:\\|\\\\srv/.test(s), s);
});

test("U12-20: equivalent spellings of the project and HOME display project-relative", async () => {
  const w = world();
  const folder = w.project("Demo", ["placeholder"]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "a.md"), "# a\n");
  const link = join(w.root, "lnk");
  symlinkSync(join(w.root, "repos"), link);
  const alias = join(w.root, "homealias");
  symlinkSync(w.home, alias);
  const inHome = w.list(join(w.home, "Mine"), ["placeholder"]);
  mkdirSync(join(inHome, "docs"), { recursive: true });
  writeFileSync(join(inHome, "docs", "m.md"), "# m\n");
  w.list(folder, [
    "2026-12-01 Via link +demo id:l note:" + link + "/Demo/docs/../docs/plans/a.md",
    "2026-12-01 Plain dots +demo id:d note:" + folder + "/docs/../docs/plans/a.md",
  ]);
  w.addGlobal("2026-11-01 Mine +mine @route todo:" + join(inHome, "todo.txt"));
  w.list(inHome, ["2026-12-01 Via alias +mine id:h note:" + alias + "/Mine/docs/m.md"]);
  const snap = await httpTodo(w, { HOME: alias });
  const by = (id) => snap.items.find((i) => i.id === id);
  assert.equal(by("l").note, "docs/plans/a.md");
  assert.equal(by("l").noteOutside, false);
  assert.ok(by("l").raw.endsWith("note:docs/plans/a.md"), by("l").raw);
  assert.equal(by("d").note, "docs/plans/a.md");
  assert.equal(by("d").noteOutside, false);
  assert.equal(by("h").note, "docs/m.md");
  assert.equal(by("h").noteOutside, false);
  assert.ok(by("h").raw.endsWith("note:docs/m.md"), by("h").raw);
});

test("U12-20: the key file is published whole, never over a winner, and a loose state folder is not trusted", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  const idIn = async (stateDir) => (await read(w, { stateDir })).routes[0].id;
  const fresh = join(w.root, "fresh");
  await idIn(fresh);
  assert.equal(lstatSync(fresh).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(fresh), ["route.key"]);
  assert.match(readFileSync(join(fresh, "route.key"), "utf8"), /^[0-9a-f]{64}\n$/);
  const open = join(w.root, "open");
  mkdirSync(open, { mode: 0o755 });
  chmodSync(open, 0o755);
  const mine = "b".repeat(64) + "\n";
  writeFileSync(join(open, "route.key"), mine, { mode: 0o600 });
  const a = await idIn(open);
  assert.notEqual(a, (await read(w, { stateDir: join(w.root, "again") })).routes[0].id);
  const trusted = join(w.root, "trusted");
  mkdirSync(trusted, { mode: 0o700 });
  writeFileSync(join(trusted, "route.key"), mine, { mode: 0o600 });
  const b = await idIn(trusted);
  chmodSync(open, 0o700);
  assert.notEqual(a, b);
  assert.equal(readFileSync(join(trusted, "route.key"), "utf8"), mine);
});

const strings = (value, out = []) => {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => strings(v, out));
  return out;
};

test("U12-20: the decoded GET /todo has no absolute, home or fixture path in any string", async () => {
  const w = world();
  const folder = w.project("Demo", [
    "2026-12-01 Alpha +demo id:a note:docs/plans/a.md",
    "2026-12-01 Beta +demo id:b note:" +
      join(w.root, "repos", "Demo") +
      "/docs/plans/b.md",
    "2026-12-01 Gamma +demo id:g note:" +
      join(w.root, "elsewhere", "g.md") +
      " report:" +
      join(w.home, "r.md"),
  ]);
  w.addGlobal("2026-12-01 Personal id:p note:" + join(w.home, "docs", "p.md"));
  const { port, child } = await boot(w, ["todo"]);
  try {
    const snap = unpack(JSON.parse((await get(port, "/todo")).body));
    assert.equal(snap.error, undefined);
    const text = strings(snap);
    for (const s of text) {
      assert.ok(!s.includes(w.root), s);
      assert.ok(!/(^|[\s:=(])\//.test(s), s);
    }
    const by = (id) => snap.items.find((i) => i.id === id);
    assert.equal(by("a").note, "docs/plans/a.md");
    assert.equal(by("b").note, "docs/plans/b.md");
    assert.ok(by("b").raw.includes("note:docs/plans/b.md"));
    assert.equal(by("g").note, "…/g.md");
    assert.equal(by("g").noteOutside, true);
    assert.equal(by("g").report, "~/r.md");
    assert.equal(by("p").note, "~/docs/p.md");
    assert.match(by("a").key, /^[0-9a-f]{16}#\d+$/);
    assert.equal(by("a").route.id, snap.routes[0].id);
    assert.equal(snap.routes[0].name, "Demo");
    assert.equal(snap.routes[0].folder, undefined);
    assert.equal(by("a").route.folder, undefined);
    assert.equal(folder.length > 0, true);
  } finally {
    child.kill();
  }
});

test("U12-20: the helper keeps folders private and still resolves notes", async () => {
  const w = world();
  const folder = w.project("Demo", [
    "2026-12-01 Beta +demo id:b note:" +
      join(w.root, "repos", "Demo") +
      "/docs/plans/b.md",
  ]);
  mkdirSync(join(folder, "docs", "plans"), { recursive: true });
  writeFileSync(join(folder, "docs", "plans", "b.md"), "# b\n");
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  const asked = noteRequests(snap);
  assert.deepEqual(asked, [
    { ref: "b", folder, path: join(folder, "docs", "plans", "b.md") },
  ]);
  const shown = unpackChunks(packDocs(await docs.snapshot({ notes: asked })));
  assert.match(
    jumpFor({ data: shown }, snap.items[0].noteKey, "docs/plans/b.md").text,
    /^# b/,
  );
});

test("U12-20: a route id survives a helper restart, differs per folder, and the key stays private", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  w.project("Other", ["2026-12-01 Beta +other id:b"]);
  const state = join(w.root, "state");
  const ids = async () => {
    const { port, child } = await boot(w, ["todo"], { MITO_HELPER_STATE: state });
    try {
      const res = await get(port, "/todo");
      const snap = unpack(JSON.parse(res.body));
      return {
        body: res.body,
        routes: Object.fromEntries(snap.routes.map((r) => [r.name, r.id])),
      };
    } finally {
      child.kill();
      await new Promise((r) => child.once("exit", r));
    }
  };
  const first = await ids();
  const second = await ids();
  assert.deepEqual(second.routes, first.routes);
  assert.notEqual(first.routes.Demo, first.routes.Other);
  const key = join(state, "route.key");
  assert.equal(lstatSync(key).mode & 0o777, 0o600);
  const secret = readFileSync(key, "utf8").trim();
  assert.match(secret, /^[0-9a-f]{64}$/);
  assert.ok(!first.body.includes(secret) && !second.body.includes(secret));
  assert.ok(!readdirSync(w.home).includes(".local"));
});

test("U12-20: a different state folder gives different route ids, and a loose key file is not trusted", async () => {
  const w = world();
  const folder = w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  const idIn = async (stateDir) => (await read(w, { stateDir })).routes[0].id;
  const one = await idIn(join(w.root, "s1"));
  assert.equal(await idIn(join(w.root, "s1")), one);
  assert.notEqual(await idIn(join(w.root, "s2")), one);
  const loose = join(w.root, "s3");
  mkdirSync(loose);
  writeFileSync(join(loose, "route.key"), "a".repeat(64) + "\n", { mode: 0o644 });
  chmodSync(join(loose, "route.key"), 0o644);
  const a = await idIn(loose);
  assert.notEqual(a, one);
  assert.equal(readFileSync(join(loose, "route.key"), "utf8").trim(), "a".repeat(64));
  assert.equal(folder.length > 0, true);
});

test("U12-20: leading repeated slashes are absolute and outside, URLs stay", async () => {
  const w = world();
  const folder = w.project("Demo", ["placeholder"]);
  w.project("Demo", [
    "2026-12-01 Dbl +demo id:d note://Work/Folder/a.md",
    "2026-12-01 Tri +demo id:t note:///Work/Folder/b.md",
    "2026-12-01 In +demo id:i note:/" + folder + "/docs/c.md",
    "2026-12-01 Url +demo id:u pr:https://e.test/1 note:docs/a.md",
  ]);
  const snap = await httpTodo(w);
  const by = (id) => snap.items.find((i) => i.id === id);
  for (const [id, name] of [
    ["d", "a.md"],
    ["t", "b.md"],
  ]) {
    assert.equal(by(id).note, "…/" + name, id);
    assert.equal(by(id).noteOutside, true, id);
    assert.ok(by(id).raw.endsWith("note:…/" + name), by(id).raw);
    assert.ok(!by(id).raw.includes("Work"), by(id).raw);
  }
  assert.equal(by("i").note, "docs/c.md");
  assert.equal(by("i").noteOutside, false);
  assert.ok(by("u").raw.includes("pr:https://e.test/1"), by("u").raw);
  assert.equal(by("u").noteOutside, false);
});

const withFs = async (patch, run) => {
  const real = { ...fsmod };
  const over = patch(real);
  const saved = {};
  for (const k of Object.keys(over)) saved[k] = real[k];
  Object.assign(fsmod, over);
  syncBuiltinESMExports();
  try {
    return await run();
  } finally {
    Object.assign(fsmod, saved);
    syncBuiltinESMExports();
  }
};

const keyWorld = () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  const idIn = async (stateDir) => (await read(w, { stateDir })).routes[0].id;
  return { w, idIn };
};

test("U12-22: a short write that then fails leaves no key, no temp file, and falls back", async () => {
  const { w, idIn } = keyWorld();
  const dir = join(w.root, "short");
  let calls = 0;
  const id = await withFs(
    (real) => ({
      writeSync: (fd, buf, off, len) => {
        if (++calls > 1) throw new Error("disk full");
        return real.writeSync(fd, buf, off, 8);
      },
    }),
    () => idIn(dir),
  );
  assert.ok(calls >= 2);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(await idIn(dir), id);
  assert.match(id, /^[0-9a-f]{16}$/);
});

test("U12-22: short writes are looped until the whole key is written", async () => {
  const { w, idIn } = keyWorld();
  const dir = join(w.root, "loop");
  await withFs(
    (real) => ({
      writeSync: (fd, buf, off, len) => real.writeSync(fd, buf, off, Math.min(8, len)),
    }),
    () => idIn(dir),
  );
  assert.deepEqual(readdirSync(dir), ["route.key"]);
  assert.match(readFileSync(join(dir, "route.key"), "utf8"), /^[0-9a-f]{64}\n$/);
});

test("U12-22: a throwing fsync leaves no winner and no temp file", async () => {
  const { w, idIn } = keyWorld();
  const dir = join(w.root, "fsync");
  await withFs(
    () => ({
      fsyncSync: () => {
        throw new Error("io");
      },
    }),
    () => idIn(dir),
  );
  assert.deepEqual(readdirSync(dir), []);
});

test("U12-22: a malformed winner is ignored without crashing", async () => {
  const { w, idIn } = keyWorld();
  const dir = join(w.root, "bad");
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, "route.key"), "abcd\n", { mode: 0o600 });
  assert.match(await idIn(dir), /^[0-9a-f]{16}$/);
  assert.equal(readFileSync(join(dir, "route.key"), "utf8"), "abcd\n");
});

test("U12-23: only a 0700 folder and a 0600 file owned by the user are reused", async () => {
  const { w, idIn } = keyWorld();
  const key = "c".repeat(64) + "\n";
  const make = (name, dirMode, fileMode) => {
    const dir = join(w.root, name);
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(join(dir, "route.key"), key, { mode: 0o600 });
    chmodSync(join(dir, "route.key"), fileMode);
    chmodSync(dir, dirMode);
    return dir;
  };
  const good = await idIn(make("good", 0o700, 0o600));
  assert.equal(await idIn(make("good2", 0o700, 0o600)), good);
  assert.notEqual(await idIn(make("dir0500", 0o500, 0o400)), good);
  assert.notEqual(await idIn(make("file0400", 0o700, 0o400)), good);
  assert.notEqual(await idIn(make("dir0500b", 0o500, 0o600)), good);
  const owned = make("owner", 0o700, 0o600);
  const other = await withFs(
    (real) => ({
      lstatSync: (p, ...rest) => {
        const st = real.lstatSync(p, ...rest);
        return String(p).startsWith(owned + "/")
          ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, {
              uid: st.uid + 1,
            })
          : st;
      },
    }),
    () => idIn(owned),
  );
  assert.notEqual(other, good);
  const linked = make("linkfile", 0o700, 0o600);
  const real = join(w.root, "elsewhere.key");
  writeFileSync(real, key, { mode: 0o600 });
  fsmod.unlinkSync(join(linked, "route.key"));
  symlinkSync(real, join(linked, "route.key"));
  assert.notEqual(await idIn(linked), good);
  const target = make("target", 0o700, 0o600);
  const alias = join(w.root, "alias");
  symlinkSync(target, alias);
  assert.notEqual(await idIn(alias), good);
});

test("U12-20/24: URL tokens are kept whole; invalid scheme prefixes are scrubbed, on decoded /todo", async () => {
  const w = world();
  const comma = "https://e.test/a,//b/c";
  const plain = "https://e.test/1";
  const query = "https://e.test/?q=//Work/Folder/a.md";
  w.project("Demo", [
    "2026-12-01 C +demo id:c note:" + comma + " report:" + comma + " pr:" + comma,
    "2026-12-01 P +demo id:p note:" + plain + " report:" + plain + " pr:" + plain,
    "2026-12-01 Q +demo id:q note:" + query + " report:" + query + " pr:" + query,
    "2026-12-01 D +demo id:d note:123abc://Work/Folder/f.md report:bad_scheme://Work/Folder/f.md",
    "2026-12-01 E +demo id:e note:123://Work/Folder/f.md",
  ]);
  const snap = await httpTodo(w);
  const by = (id) => snap.items.find((i) => i.id === id);
  for (const [id, url] of [
    ["c", comma],
    ["p", plain],
    ["q", query],
  ]) {
    const i = by(id);
    assert.equal(i.note, url, id);
    assert.equal(i.report, url, id);
    assert.equal(i.pr, url, id);
    assert.ok(i.raw.includes("note:" + url + " report:" + url + " pr:" + url), i.raw);
    assert.equal(i.noteOutside, false, id);
  }
  const d = by("d");
  assert.equal(d.note, "123abc:…/f.md");
  assert.equal(d.report, "bad_scheme:…/f.md");
  assert.ok(d.raw.includes("note:123abc:…/f.md report:bad_scheme:…/f.md"), d.raw);
  assert.ok(!d.raw.includes("//Work"), d.raw);
  assert.equal(d.noteOutside, true);
  assert.equal(by("e").note, "123:…/f.md");
  assert.ok(by("e").raw.endsWith("note:123:…/f.md"), by("e").raw);
  assert.equal(by("e").noteOutside, true);
});

const stateIds = async (w, state) => {
  const { port, child } = await boot(w, ["todo"], { MITO_HELPER_STATE: state });
  try {
    return unpack(JSON.parse((await get(port, "/todo")).body)).routes[0].id;
  } finally {
    child.kill();
    await new Promise((r) => child.once("exit", r));
  }
};

test("U12-23: a symlinked state folder is rejected through link/ and link/., on creation and reuse", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  const empty = join(w.root, "emptystate");
  mkdirSync(empty, { mode: 0o700 });
  chmodSync(empty, 0o700);
  const emptyLink = join(w.root, "emptylink");
  symlinkSync(empty, emptyLink);
  for (const spell of [emptyLink + "/", emptyLink + "/.", emptyLink + "//./."]) {
    await stateIds(w, spell);
    assert.deepEqual(readdirSync(empty), [], spell);
  }
  const real = join(w.root, "realstate");
  const known = await stateIds(w, real);
  assert.ok(existsSync(join(real, "route.key")));
  assert.equal(await stateIds(w, real), known);
  const link = join(w.root, "link");
  symlinkSync(real, link);
  for (const spell of [link, link + "/", link + "/.", link + "//./."])
    assert.notEqual(await stateIds(w, spell), known, spell);
  assert.equal(await stateIds(w, real + "/"), known);
  assert.equal(await stateIds(w, real + "/."), known);
});

test("U12-23: special mode bits on the state folder or key file are rejected", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  for (const [dirMode, fileMode] of [
    [0o1700, 0o600],
    [0o700, 0o1600],
  ]) {
    const dir = join(w.root, "m" + dirMode.toString(8) + fileMode.toString(8));
    const known = await stateIds(w, dir);
    assert.equal(await stateIds(w, dir), known);
    chmodSync(dir, dirMode);
    chmodSync(join(dir, "route.key"), fileMode);
    assert.equal(lstatSync(dir).mode & 0o7777, dirMode);
    assert.equal(lstatSync(join(dir, "route.key")).mode & 0o7777, fileMode);
    assert.notEqual(
      await stateIds(w, dir),
      known,
      dirMode.toString(8) + "/" + fileMode.toString(8),
    );
  }
});

test("U12-20/24: file URLs are paths, not URLs: decoded and shown project-relative, ~/ or outside, on decoded /todo", async () => {
  const w = world();
  const folder = w.project("Demo", ["placeholder"]);
  const enc = (path) => "file://" + encodeURI(path);
  const inProject = enc(join(folder, "docs", "a b.html"));
  const inHome = enc(join(w.home, "Documents", "a b.html"));
  const outside = "file:///Users/nobody/Documents/a%20b.html";
  w.list(folder, [
    "2026-12-01 P +demo id:p note:" +
      inProject +
      " report:" +
      inProject +
      " pr:" +
      inProject,
    "2026-12-01 H +demo id:h note:" + inHome + " report:" + inHome + " pr:" + inHome,
    "2026-12-01 O +demo id:o note:" + outside + " report:" + outside + " pr:" + outside,
    "2026-12-01 W +demo id:w note:https://e.test/a%20b.html mailto:a@e.test",
  ]);
  const snap = await httpTodo(w);
  const by = (id) => snap.items.find((i) => i.id === id);
  for (const [id, shown, out] of [
    ["p", "docs/a%20b.html", false],
    ["h", "~/Documents/a%20b.html", false],
    ["o", "…/a%20b.html", true],
  ]) {
    const i = by(id);
    assert.equal(i.note, shown, id);
    assert.equal(i.report, shown, id);
    assert.equal(i.pr, shown, id);
    assert.ok(
      i.raw.includes("note:" + shown + " report:" + shown + " pr:" + shown),
      i.raw,
    );
    assert.equal(i.noteOutside, out, id);
  }
  assert.equal(by("w").note, "https://e.test/a%20b.html");
  assert.ok(by("w").raw.includes("mailto:a@e.test"), by("w").raw);
  assert.equal(by("w").noteOutside, false);
  for (const s of strings(snap)) assert.ok(!/\/Users\/|file:/.test(s), s);
});

const noteOf = async (w, value, extra = "") => {
  const f = join(w.root, "repos", "Demo");
  w.list(f, ["2026-12-01 N +demo id:n note:" + value + extra]);
  w.addGlobal("2026-11-01 Demo2 +demo2 @route todo:" + f + "/todo.txt");
  const snap = await read(w);
  return snap.items.find((i) => i.id === "n");
};

const demoWorld = (homeName) => {
  const w = world(homeName);
  const folder = join(w.root, "repos", "Demo");
  w.project("Demo", ["placeholder"]);
  return { w, folder };
};

const leaks = (snap, w) => {
  for (const s of strings(snap)) {
    assert.ok(!s.includes(w.root), s);
    assert.ok(!s.includes("/Users/"), s);
  }
};

test("U12-25: file URL query and fragment never carry a path", async () => {
  for (const tail of [
    "#%2FUsers%2Fprivate%2Fsecret.md",
    "#/Users/private/secret.md",
    "?/Users/private/secret.md",
    "#HOME/docs/p.md",
    "#frag/../../../../../../outside/x",
  ]) {
    const { w, folder } = demoWorld();
    const t = tail.replace("HOME", w.home);
    const url = "file://" + folder + "/a.md" + t;
    w.list(folder, [
      "2026-12-01 N +demo id:n note:" + url + " report:" + url + " pr:" + url,
    ]);
    const snap = await read(w);
    const i = snap.items.find((x) => x.id === "n");
    for (const v of [i.note, i.report, i.pr]) assert.equal(v, "a.md", tail);
    assert.ok(i.raw.endsWith("note:a.md report:a.md pr:a.md"), i.raw);
    assert.equal(i.noteOutside, false, tail);
    leaks(snap, w);
  }
});

test("U12-26: alternate file URL spellings are normalized", async () => {
  const { w, folder } = demoWorld();
  const cases = [
    ["file:Users/private/secret.md", "…/secret.md", true],
    ["file:%2FUsers%2Fprivate%2Fsecret.md", "…/secret.md", true],
    ["file:/Users/private/secret.md", "…/secret.md", true],
    ["file://LOCALHOST" + folder + "/a%20b", "a%20b", false],
    ["FILE://localhost" + folder + "/a%20b", "a%20b", false],
  ];
  for (const [url, shown, out] of cases) {
    w.list(folder, ["2026-12-01 N +demo id:n note:" + url + " pr:" + url]);
    const snap = await read(w);
    const i = snap.items.find((x) => x.id === "n");
    assert.equal(i.note, shown, url);
    assert.equal(i.pr, shown, url);
    assert.ok(i.raw.endsWith("note:" + shown + " pr:" + shown), i.raw);
    assert.equal(i.noteOutside, out, url);
    leaks(snap, w);
  }
});

test("U12-27: task tags with path-like values and drive paths are scrubbed in raw and fields", async () => {
  const { w, folder } = demoWorld();
  w.list(folder, [
    "2026-12-01 N +demo id://Users/private/id dep://Users/private/d pr://Users/private/pr other://Users/private/other",
    "2026-12-01 D +demo id:d note:C://Users/private/a.md report:C://Users/private/a.md pr:C://Users/private/a.md",
  ]);
  const snap = await read(w);
  const n = snap.items.find((x) => x.n === 1 && x.route);
  assert.equal(n.id, "…/id");
  assert.deepEqual(n.deps, ["…/d"]);
  assert.equal(n.pr, "…/pr");
  assert.ok(n.raw.endsWith("id:…/id dep:…/d pr:…/pr other:…/other"), n.raw);
  const d = snap.items.find((x) => x.n === 2 && x.route);
  for (const v of [d.note, d.report, d.pr]) assert.equal(v, "C:…/a.md");
  assert.equal(d.noteOutside, true);
  assert.ok(d.raw.endsWith("note:C:…/a.md report:C:…/a.md pr:C:…/a.md"), d.raw);
  leaks(snap, w);
});

test("U12-28: + and @ tags with paths are scrubbed in raw as well as projects and contexts", async () => {
  const { w, folder } = demoWorld();
  w.list(folder, ["2026-12-01 N +demo +/Users/private/tag @/Users/private/ctx id:test"]);
  const snap = await read(w);
  const i = snap.items.find((x) => x.id === "test");
  assert.ok(i.raw.endsWith("+demo +…/tag @…/ctx id:test"), i.raw);
  assert.deepEqual(i.projects, ["demo", "…/tag"]);
  assert.deepEqual(i.contexts, ["…/ctx"]);
  leaks(snap, w);
});

test("U12-29: allowlisted URLs survive byte for byte, also with punctuation", async () => {
  const { w, folder } = demoWorld();
  const mail = "mailto:a@e.test?body=/hello/world";
  const par = "(https://e.test/a,//b/c)";
  w.list(folder, [
    "2026-12-01 N +demo id:n note:" + mail + " " + par + " see " + mail + ".",
  ]);
  const snap = await read(w);
  const i = snap.items.find((x) => x.id === "n");
  assert.equal(i.note, mail);
  assert.ok(i.raw.endsWith("note:" + mail + " " + par + " see " + mail + "."), i.raw);
  assert.equal(i.noteOutside, false);
});

test("U12-30: state folder identity is resolved once; .. and backslash names do not alias", async () => {
  const w = world();
  w.project("Demo", ["2026-12-01 Alpha +demo id:a"]);
  const state = join(w.root, "state");
  const idOf = async (dir) => (await read(w, { stateDir: dir })).routes[0].id;
  const known = await idOf(state);
  assert.equal(await idOf(state), known);
  const alias = join(w.root, "alias");
  symlinkSync(state, alias);
  mkdirSync(join(state, "child"), { mode: 0o700 });
  assert.notEqual(await idOf(alias + "/child/.."), known);
  assert.notEqual(await idOf(state + "/child/.."), known);
  const sibling = state + "\\";
  const other = await idOf(sibling);
  assert.notEqual(other, known);
  assert.ok(existsSync(join(sibling, "route.key")));
  assert.equal(await idOf(sibling), other);
});

const FORMS = (w, folder) => [
  "/Users/nobody/secret.md",
  join(w.home, "docs", "a.md"),
  folder + "/docs/a.md",
  "/Users/nobody/a%20b.md",
  "%2FUsers%2Fnobody%2Fsecret.md",
  "file:///Users/nobody/a%20b.md",
  "FILE:///Users/nobody/x.md",
  "file:Users/nobody/x.md",
  "file:%2FUsers%2Fnobody%2Fx.md",
  "file://LOCALHOST/Users/nobody/x.md",
  "file://" + folder + "/a.md?/Users/nobody/q.md",
  "file://" + folder + "/a.md#/Users/nobody/f.md",
  "file://" + join(w.home, "x.md") + "#" + w.home + "/y.md",
  "file:///C:/Users/nobody/x.md",
  "C:\\Users\\nobody\\a.md",
  "C:/Users/nobody/a.md",
  "C://Users/nobody/a.md",
  "pr://Users/nobody/y",
  "123abc://Users/nobody/y",
  "bad_scheme://Users/nobody/y",
  "other://Users/nobody/y",
  "~/docs/a.md",
];
const KEEP = [
  "https://e.test/a,//b/c",
  "mailto:a@e.test?body=/hello/world",
  "https://e.test/?q=//Work/Folder/a.md",
];
const KINDS = ["", "+", "@", "id:", "dep:", "pr:", "note:", "report:", "other:"];
const WRAPS = [(s) => s, (s) => "(" + s + ")", (s) => s + ","];

test("U12-31: every token kind and path form leaves no path, raw agrees with fields, allowed URLs stay whole", async () => {
  const { w, folder } = demoWorld();
  const combos = [];
  for (const kind of KINDS)
    for (const [wi, wrap] of WRAPS.entries())
      for (const form of [...FORMS(w, folder), ...KEEP])
        combos.push({
          kind,
          wi,
          form,
          keep: KEEP.includes(form),
          token: wrap(kind + form),
        });
  w.list(
    folder,
    combos.map((c, i) => "2026-12-01 T" + i + " +demo " + c.token),
  );
  const snap = await read(w);
  assert.equal(snap.error, undefined);
  for (const s of strings(snap)) {
    assert.ok(!s.includes(w.home), s);
    assert.ok(!s.includes("/Users/"), s);
    assert.ok(!s.includes("/private/"), s);
  }
  const keyOf = { "id:": "id", "pr:": "pr", "note:": "note", "report:": "report" };
  combos.forEach((c, i) => {
    const item = snap.items.find((x) => x.route && x.n === i + 1);
    const label = JSON.stringify(c.token);
    const toks = item.raw.split(/\s+/);
    assert.equal(toks.slice(0, 3).join(" "), "2026-12-01 T" + i + " +demo", label);
    const got = toks[3];
    if (c.keep) assert.equal(got, c.token, label);
    if (c.wi !== 0) return;
    const key = keyOf[c.kind];
    if (key) assert.equal(item[key], got.slice(c.kind.length), label);
    if (c.kind === "dep:") assert.deepEqual(item.deps, [got.slice(4)], label);
    if (c.kind === "+") assert.ok(item.projects.includes(got.slice(1)), label);
    if (c.kind === "@") assert.ok(item.contexts.includes(got.slice(1)), label);
    if (c.kind === "") assert.ok(!c.keep || got === c.form, label);
  });
});

const bigToken = (unit, n) => unit.repeat(n) + "x";
const BIG = [
  ["periods", ".", 65536],
  ["plus signs", "+", 65536],
  ["at signs", "@", 65536],
  ["a: runs", "a:", 32768],
  // control: passes on parent
  ["slashes", "/", 65536],
  // control: passes on parent
  ["percent signs", "%", 65536],
  // control: passes on parent
  ["opening brackets", "[", 65536],
  // control: passes on parent
  ["closing brackets", ")", 65536],
  // control: passes on parent
  ["encoded slashes", "%252F", 13000],
  // control: passes on parent
  ["path components", "a/", 32768],
  ["tagged paths", "note:/a/", 8192],
  ["trailing periods", ".", 65536, true],
];

for (const [name, unit, n, leading] of BIG) {
  perfTest(
    "perf: U12-37/38: a 64 KiB token of " +
      name +
      " refreshes the whole feed in under 200 ms",
    async () => {
      const { w, folder } = demoWorld();
      const normal = "2026-12-01 Normal +demo id:ok";
      w.list(folder, [normal, "2026-12-01 T warm"]);
      const feed = createTodoFeed({
        home: w.home,
        tuxedo: w.standin,
        now: () => NOON,
        timeZone: NY,
      });
      await feed.refresh();
      const token = leading ? "x" + unit.repeat(n) : bigToken(unit, n);
      let ms = Infinity;
      let snap;
      for (let attempt = 0; attempt < 3; attempt++) {
        w.list(folder, [normal, "2026-12-01 T" + attempt + " " + token]);
        const start = performance.now();
        snap = unpack(pack(await feed.refresh()));
        ms = Math.min(ms, performance.now() - start);
      }
      assert.equal(snap.error, undefined);
      assert.equal(snap.items.length, 2);
      assert.ok(ms < 200, name + " took " + Math.round(ms) + " ms");
    },
  );
}

test("U12-34: path ids count scopes by the original id, not the display form", async () => {
  const w = world();
  const demo = w.project("Demo", ["placeholder"]);
  const other = w.project("Other", ["placeholder"]);
  w.list(demo, ["2026-12-01 A +demo id:" + demo + "/same note:p.md"]);
  w.list(other, ["2026-12-01 B +other id:" + demo + "/same note:q.md"]);
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  const shared = snap.items.filter((i) => i.route);
  assert.equal(shared.length, 2);
  assert.ok(
    shared.every((i) => i.noteKey === null),
    JSON.stringify(shared.map((i) => i.id)),
  );
  assert.deepEqual(noteRequests(snap), []);
});

test("U12-34: distinct outside path ids that display alike keep their keys", async () => {
  const w = world();
  const demo = w.project("Demo", ["2026-12-01 A +demo id:/srv/a/task note:p.md"]);
  const other = w.project("Other", ["2026-12-01 B +other id:/srv/b/task note:q.md"]);
  const docs = createDocs({ home: w.home, tuxedo: w.standin });
  const snap = await read(w, { keyFor: docs.keyFor });
  const rows = snap.items.filter((i) => i.route);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((i) => i.id),
    ["…/task", "…/task"],
  );
  assert.equal(rows[0].noteKey, docs.keyFor("/srv/a/task"));
  assert.equal(rows[1].noteKey, docs.keyFor("/srv/b/task"));
});

const tokenRow = async (text) => {
  const { w, folder } = demoWorld();
  w.list(folder, ["2026-12-01 N +demo id:n " + text.replaceAll("P", folder)]);
  const snap = await read(w);
  assert.equal(snap.error, undefined);
  return { item: snap.items.find((i) => i.id === "n"), snap, w, folder };
};

const D44 = [
  [
    "U12-32: wrapped absolute note",
    "note:[/Applications/Secret/x]",
    { note: "[…/x]", raw: "note:[…/x]", outside: true },
  ],
  [
    "U12-32: inline code absolute title",
    "see `/Applications/Demo/a.md` now",
    { raw: "see `…/a.md` now" },
  ],
  [
    "U12-32: wrapped file: without slash",
    "note:(file:Users/guest/doc.md)",
    { note: "(…/doc.md)", raw: "note:(…/doc.md)", outside: true },
  ],
  [
    "U12-32: wrapped project file URL with query",
    "note:(file://P/docs/a.md?ignored=/srv/y)",
    { note: "(docs/a.md)", raw: "note:(docs/a.md)", outside: false },
  ],
  [
    "U12-33: double-encoded path with a colon",
    "note:%252FUsers%252Fguest%252Fdir:secret.md",
    { note: "…/dir:secret.md", raw: "note:…/dir:secret.md", outside: true },
  ],
  [
    "U12-33: single-encoded path with a colon",
    "note:%2FUsers%2Fguest%2Fdir:secret.md",
    { note: "…/dir:secret.md", raw: "note:…/dir:secret.md", outside: true },
  ],
  [
    "U12-33: double-encoded path without a colon",
    "note:%252FApplications%252FSecret%252Fdoc.md",
    { note: "…/doc.md", raw: "note:…/doc.md", outside: true },
  ],
  [
    "U12-35: tagged URL with a path in the query",
    "note:docs/page.md pr:https://e.test/?q=/tmp/a",
    {
      note: "docs/page.md",
      raw: "note:docs/page.md pr:https://e.test/?q=/tmp/a",
      outside: false,
      pr: "https://e.test/?q=/tmp/a",
    },
  ],
  // control: passes on parent (fixture changed to /hello/world)
  [
    "U12-35: mailto with a path in the query",
    "note:mailto:alice@example.com?body=/hello/world",
    {
      note: "mailto:alice@example.com?body=/hello/world",
      raw: "note:mailto:alice@example.com?body=/hello/world",
      outside: false,
    },
  ],
  [
    "U12-36: IPv6 host",
    "note:https://[2001:db8::1]",
    { note: "https://[2001:db8::1]", raw: "note:https://[2001:db8::1]", outside: false },
  ],
  [
    "U12-36: dot segment keeps the project root",
    "note:file://P/docs/..",
    { note: ".", raw: "note:.", outside: false },
  ],
  [
    "U12-36: file URL query punctuation",
    "note:file://P/a.md?x=!!",
    { note: "a.md", raw: "note:a.md", outside: false },
  ],
  [
    "U12-39: file:line:column prose",
    "prop validation with file:line:column",
    { raw: "prop validation with file:line:column" },
  ],
  ["D-47: and/or stays unchanged", "and/or", { raw: "and/or" }],
  // control: passes on parent
  [
    "D-44: https with a path query stays whole",
    "https://e.test/?q=/tmp/a",
    { raw: "https://e.test/?q=/tmp/a" },
  ],
  [
    "D-44: https IPv6 stays whole",
    "https://[2001:db8::1]",
    { raw: "https://[2001:db8::1]" },
  ],
];

for (const [name, text, want] of D44) {
  test(name, async () => {
    const { item, snap, w } = await tokenRow(text);
    assert.ok(item.raw.endsWith(want.raw), item.raw);
    if (want.note !== undefined) assert.equal(item.note, want.note);
    if (want.outside !== undefined) assert.equal(item.noteOutside, want.outside);
    if (want.pr !== undefined) assert.equal(item.pr, want.pr);
    for (const s of strings(snap)) {
      assert.ok(!s.includes(w.root), s);
      assert.ok(!s.includes("/Users/"), s);
      assert.ok(!s.includes("/Applications/"), s);
    }
  });
}

// control: passes on parent
test("D-44: another token never sets noteOutside", async () => {
  const { item } = await tokenRow("note:docs/a.md report:/srv/x/y.md see /tmp/z");
  assert.equal(item.noteOutside, false);
  assert.equal(item.note, "docs/a.md");
  assert.ok(item.raw.endsWith("note:docs/a.md report:…/y.md see …/z"), item.raw);
});

// control: passes on parent (fixture dropped the bracket sequence)
test("D-47: relative paths, branch names and slash words stay byte for byte", async () => {
  const text =
    "public/robots.txt docs/plans/x.md feat/site-seo a/b 60/40 go/no-go. github.com/edheltzel/Ecko (src/pages/favorites.astro) report:.empryo/tmp/s8/ Alt+Shift+J/K";
  const { item } = await tokenRow(text);
  assert.ok(item.raw.endsWith(text), item.raw);
  assert.equal(item.noteOutside, false);
});

test("D-47: an absolute start after a separator is shortened", async () => {
  const { item } = await tokenRow("key=/Users/x/y see:/srv/a/b (/opt/c/d) a,/var/e/f");
  assert.ok(item.raw.endsWith("…/y see:…/b (…/d) …/f"), item.raw);
});

// control: passes on parent (expectation updated for the single-letter key rule)
test("D-47: tilde, backslash and drive starts are shortened", async () => {
  const { item } = await tokenRow("~/q/r \\Users\\z\\k C:\\a\\b C:/c/d");
  assert.ok(item.raw.endsWith("~/q/r …/k C:…/b C:…/d"), item.raw);
});

const rowFor = async (build) => {
  const { w, folder } = demoWorld();
  w.list(folder, ["2026-12-01 N +demo id:n " + build(w, folder)]);
  const snap = await read(w);
  assert.equal(snap.error, undefined);
  return { item: snap.items.find((i) => i.id === "n"), snap, w, folder };
};

perfTest(
  "perf: U12-40: a 64 KiB run of trailing periods after x stays linear",
  async () => {
    const { w, folder } = demoWorld();
    const feed = createTodoFeed({
      home: w.home,
      tuxedo: w.standin,
      now: () => NOON,
      timeZone: NY,
    });
    w.list(folder, ["2026-12-01 Normal +demo id:ok", "2026-12-01 T warm"]);
    await feed.refresh();
    let ms = Infinity;
    for (let attempt = 0; attempt < 3; attempt++) {
      w.list(folder, [
        "2026-12-01 Normal +demo id:ok",
        "2026-12-01 T" + attempt + " x" + ".".repeat(65535),
      ]);
      const start = performance.now();
      const snap = unpack(pack(await feed.refresh()));
      ms = Math.min(ms, performance.now() - start);
      assert.equal(snap.items.length, 2);
    }
    assert.ok(ms < 200, "took " + Math.round(ms) + " ms");
  },
);

test("U12-41: wrapped paths after + and @ are scrubbed in raw", async () => {
  const { item } = await rowFor(
    () => "+</Applications/Secret/doc> @</Applications/Secret/doc>",
  );
  assert.ok(item.raw.endsWith("+<…/doc> @<…/doc>"), item.raw);
  assert.ok(item.projects.includes("<…/doc>"));
  assert.ok(item.contexts.includes("<…/doc>"));
});

test("U12-42: a literal percent does not hide an encoded separator", async () => {
  const { item } = await rowFor(() => "note:foo%3D/Users/guest/100%");
  assert.equal(item.note, "…/100%");
  assert.equal(item.noteOutside, true);
  assert.ok(item.raw.endsWith("note:…/100%"), item.raw);
});

for (const [label, value, shown] of [
  ["home and absolute assignments", "foo=~/a/b,other=/srv/c/d", "…/d"],
  ["two absolute assignments", "alpha=/srv/a/one,beta=/srv/b/two", "…/two"],
  ["absolute then relative assignment", "foo=/srv/a/b,other=docs/c/d", "…/d"],
]) {
  test("U12-43: " + label + " leave no path and set outside", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, shown);
    assert.equal(item.noteOutside, true);
    assert.ok(item.raw.endsWith("note:" + shown), item.raw);
  });
}

for (const value of ["~guest/secret/file", "x=~guest/secret/file"]) {
  test("U12-44: named home " + value + " is outside", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, "…/file");
    assert.equal(item.noteOutside, true);
    assert.ok(item.raw.endsWith("note:…/file"), item.raw);
  });
}

for (const [open, close] of [
  ["[", "]"],
  ["<", ">"],
  ["`", "`"],
  ["(", ")"],
]) {
  test("U12-45: wrapped clean URL " + open + close + " stays whole", async () => {
    const url = "https://e.test/?q=/tmp/a";
    const { item } = await rowFor(() => "note:" + open + url + close);
    assert.equal(item.note, open + url + close);
    assert.equal(item.noteOutside, false);
    assert.ok(item.raw.endsWith("note:" + open + url + close), item.raw);
  });
}

test("U12-46: decoding does not change non-path bytes", async () => {
  const { item } = await rowFor(() => "note:foo%20bar=/srv/test/one");
  assert.ok(!item.note.includes(" "), item.note);
  assert.ok(item.raw.endsWith("note:…/one"), item.raw);
  assert.equal(
    item.raw.split(" ").length,
    "2026-12-01 N +demo id:n note:…/one".split(" ").length,
  );
});

test("U12-47: threshold and single-letter keys survive in raw", async () => {
  const { item } = await rowFor(
    () => "t:/Applications/secret/doc u:/Applications/secret/other",
  );
  assert.ok(item.raw.endsWith("t:…/doc u:…/other"), item.raw);
  assert.equal(item.t, "…/doc");
});

test("U12-48: an encoded home or /Users/ path in an allowlisted URL is shortened", async () => {
  const { item, w, snap } = await rowFor(
    (w) => "note:https://example.test/?q=" + encodeURIComponent(w.home + "/secret"),
  );
  assert.equal(item.noteOutside, true);
  assert.ok(item.note.startsWith("…/"), item.note);
  for (const s of strings(snap)) {
    assert.ok(!s.includes(w.home), s);
    assert.ok(!s.includes(encodeURIComponent(w.home)), s);
  }
  const other = await rowFor(() => "note:https://e.test/?q=/Users/guest/private");
  assert.equal(other.item.note, "…/private");
  assert.equal(other.item.noteOutside, true);
  const control = await rowFor(() => "note:https://e.test/?q=/tmp/a");
  assert.equal(control.item.note, "https://e.test/?q=/tmp/a");
});

test("D-47: a tilde before a digit is not a home path", async () => {
  const text = "~20 ~17m, (~208MB ~10 about ~5/6";
  const { item } = await tokenRow(text);
  assert.ok(item.raw.endsWith(text), item.raw);
  const named = await tokenRow("~guest/x ~/q/r");
  assert.ok(named.item.raw.endsWith("…/x ~/q/r"), named.item.raw);
});

test("D-47: ./ and ../ are relative", async () => {
  const text =
    "./cmd/gap ./... ../.recall-rewrite-2026-10-17 (../.recall-rewrite-2026-10-17) ./a/../../Users/x";
  const { item } = await tokenRow(text);
  assert.ok(item.raw.endsWith(text), item.raw);
});

// control: passes on parent
test("D-47: an absolute start after a relative prefix is still shortened", async () => {
  const { item } = await tokenRow("./a,/Users/x ../b=/srv/c/d");
  assert.ok(item.raw.endsWith("…/x …/d"), item.raw);
});

const bad = (w, snap) => {
  for (const s of strings(snap)) {
    assert.ok(!s.includes(w.home), s);
    assert.ok(!s.includes("/Users/"), s);
  }
};

for (const [label, build, last] of [
  ["two home paths", (w) => "note:" + w.home + "/a|" + w.home + "/x", "x"],
  [
    "encoded separator between home paths",
    (w) => "note:~/a%7C" + w.home + "/private",
    "private",
  ],
  ["home then /Users/", () => "note:~/a|/Users/guest/private", "private"],
  [
    "file URL with a second path",
    (w) => "note:file://" + w.home + "/a|/Users/guest/private",
    "private",
  ],
  [
    "nested wrappers and double encoding",
    () => "note:(a:[+<@{~/a%257C%252FUsers%252Fx}>])",
    "x",
  ],
  ["encoded space before /Users/", () => "note:~/a%20%2FUsers%2Fx", "x"],
  ["encoded plus before /Users/", () => "note:~/a%2B%2FUsers%2Fx", "x"],
  ["encoded bang before /Users/", () => "note:~/a%21%2FUsers%2Fx", "x"],
  ["encoded angle before /Users/", () => "note:~/a%3E%2FUsers%2Fx", "x"],
]) {
  test("U12-50: " + label + " end as the last segment and outside", async () => {
    const { item, snap, w } = await rowFor(build);
    assert.ok(item.note.includes("…/" + last), item.note);
    assert.equal(item.noteOutside, true);
    assert.ok(item.raw.includes("…/" + last), item.raw);
    bad(w, snap);
  });
}

for (const [label, prefix] of [
  ["note:", "note:"],
  ["16 keys", "a:".repeat(16)],
]) {
  perfTest(
    "perf: U12-51: mixed invalid escapes after " + label + " stay under 200 ms",
    async () => {
      const { w, folder } = demoWorld();
      const feed = createTodoFeed({
        home: w.home,
        tuxedo: w.standin,
        now: () => NOON,
        timeZone: NY,
      });
      w.list(folder, ["2026-12-01 Normal +demo id:ok", "2026-12-01 T warm"]);
      await feed.refresh();
      const token = (prefix + "%FFx".repeat(16384)).slice(0, 65535) + "x";
      let ms = Infinity;
      for (let attempt = 0; attempt < 3; attempt++) {
        w.list(folder, [
          "2026-12-01 Normal +demo id:ok",
          "2026-12-01 T" + attempt + " " + token,
        ]);
        const start = performance.now();
        const snap = unpack(pack(await feed.refresh()));
        ms = Math.min(ms, performance.now() - start);
        assert.equal(snap.items.length, 2);
      }
      assert.ok(ms < 200, "took " + Math.round(ms) + " ms");
    },
  );
}

for (const value of ["~$100", "~_draft", "~%E2%82%AC"]) {
  test("U12-52: " + value + " is not a home path", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, value);
    assert.equal(item.noteOutside, false);
    assert.ok(item.raw.endsWith("note:" + value), item.raw);
  });
}

for (const value of ["file:~guest", "file:foo=~guest"]) {
  test("U12-53: slashless " + value + " is handled like a named home", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, "file:…/~guest");
    assert.equal(item.noteOutside, true);
    assert.ok(item.raw.endsWith("note:file:…/~guest"), item.raw);
  });
}

test("U12-54: 17 nested keys keep their prefix and a clean URL", async () => {
  const keys = "key:".repeat(17);
  const { item } = await rowFor(() => "note:" + keys + "https://e.test/a");
  assert.equal(item.note, keys + "https://e.test/a");
  assert.equal(item.noteOutside, false);
  assert.ok(item.raw.endsWith("note:" + keys + "https://e.test/a"), item.raw);
});

test("U12-54: 17 nested keys keep their prefix before a shortened path", async () => {
  const keys = "key:".repeat(17);
  const { item } = await rowFor(() => "note:" + keys + "/Users/x");
  assert.equal(item.note, keys + "…/x");
  assert.equal(item.noteOutside, true);
  assert.ok(item.raw.endsWith("note:" + keys + "…/x"), item.raw);
});

const TIMED = [
  ["repeated wrapped keys", "", "a:["],
  ["128 file: keys then malformed escapes", "file:".repeat(128), "%FFx", "Éd home"],
  // control: passes on parent
  ["malformed escape then space", "", "%FF%20"],
  // control: passes on parent
  ["malformed escape then encoded slash", "", "%FF%2FZ"],
  // control: passes on parent
  ["tilde digit", "", "~1"],
  // control: passes on parent
  ["dot dot slash", "", "../"],
  // control: passes on parent
  ["malformed escapes", "", "%FFx"],
  // control: passes on parent
  ["note: then malformed escapes", "note:", "%FFx"],
  // control: passes on parent
  ["16 keys then malformed escapes", "a:".repeat(16), "%FFx"],
  // control: passes on parent
  ["8192 keys then malformed escapes", "a:".repeat(8192), "%FFx"],
  // control: passes on parent
  ["8192 keys then encoded slash", "a:".repeat(8192), "%FF%2FZ"],
];

for (const [name, prefix, unit, homeName] of TIMED) {
  perfTest("perf: U12-56/57: 64 KiB of " + name + " stays under 200 ms", async () => {
    const { w, folder } = demoWorld(homeName);
    const feed = createTodoFeed({
      home: w.home,
      tuxedo: w.standin,
      now: () => NOON,
      timeZone: NY,
    });
    w.list(folder, ["2026-12-01 Normal +demo id:ok", "2026-12-01 T warm"]);
    await feed.refresh();
    const token = (prefix + unit.repeat(65536)).slice(0, 65535) + "x";
    let ms = Infinity;
    for (let attempt = 0; attempt < 3; attempt++) {
      w.list(folder, [
        "2026-12-01 Normal +demo id:ok",
        "2026-12-01 T" + attempt + " " + token,
      ]);
      const start = performance.now();
      const snap = unpack(pack(await feed.refresh()));
      ms = Math.min(ms, performance.now() - start);
      assert.equal(snap.items.length, 2);
    }
    assert.ok(ms < 200, name + " took " + Math.round(ms) + " ms");
  });
}

test("U12-58: a fallback that still matches HOME collapses to an ellipsis", () => {
  const homes = ["/ed"];
  for (const value of ["/srv/ed", "/srv/edwin"]) {
    const note = helper.scrubText(value, [], homes, { outside: false }, false);
    const out = helper.wire({ items: [{ note }] }, homes).items[0].note;
    assert.ok(!note.includes("/ed"), note);
    assert.ok(!out.includes("/ed"), out);
  }
});

const nest = (n) => "%" + "25".repeat(n - 1) + "2F";

test("U12-59: a deeply encoded sensitive root makes a URL unclean", async () => {
  const value = "https://e.test/a" + nest(5) + "Users" + nest(5) + "guest/doc";
  const { item } = await rowFor(() => "note:" + value);
  assert.equal(item.note, "…/doc");
  assert.equal(item.noteOutside, true);
});

test("U12-59: a value encoded past the decode cap is still sensitive and stable", async () => {
  const { item, snap, w } = await rowFor(
    () => "note:~/a/" + nest(13) + "Users" + nest(13) + "guest/doc",
  );
  assert.equal(item.note, "…/doc");
  assert.equal(item.noteOutside, true);
  assert.deepEqual(helper.wire(snap, helper.homesOf(w.home)), snap);
});

test("U12-60: a file URL counts path starts before dot segments are removed", async () => {
  const { item } = await rowFor(
    (w, folder) => "note:file://" + folder + "/one%7C/../two",
  );
  assert.equal(item.note, "…/two");
  assert.equal(item.noteOutside, true);
});

test("U12-61: escapes keep embedded BOMs and malformed bytes", async () => {
  const bom = await rowFor((w, folder) => "note:" + folder + "/foo%EF%BB%BFbar");
  assert.equal(bom.item.note, "foo%EF%BB%BFbar");
  assert.equal(bom.item.noteOutside, false);
  const bad = await rowFor((w, folder) => "note:" + folder + "/x%FFdoc");
  assert.equal(bad.item.note, "x%FFdoc");
  assert.equal(bad.item.noteOutside, false);
});

test("U12-62: a project-relative name that starts with file: is not reread as a URL", async () => {
  const { item, snap, w } = await rowFor(
    (w, folder) => "note:" + folder + "/file:abc/def/readme.md",
  );
  assert.ok(item.note.endsWith("file:abc/def/readme.md"), item.note);
  assert.equal(item.noteOutside, false);
  assert.deepEqual(helper.wire(snap, helper.homesOf(w.home)), snap);
});

test("U12-62: wire is a no-op on every earlier fixture", async () => {
  const { w, folder } = demoWorld();
  const values = [
    ...D44.map((e) => e[2 - 1].replaceAll("P", folder)),
    ...FORMS(w, folder),
    ...KEEP,
    "~guest/secret/file",
    "foo=~/a/b,other=/srv/c/d",
    "foo%3D/Users/guest/100%",
    "file:~guest",
    "key:".repeat(17) + "/Users/x",
    "~/a%7C" + w.home + "/private",
    "https://e.test/?q=" + encodeURIComponent(w.home + "/secret"),
    folder + "/file:abc/def/readme.md",
    "a-/b",
    folder + "/a-/b",
  ];
  w.list(
    folder,
    values.map((v, i) => "2026-12-01 T" + i + " +demo id:i" + i + " note:" + v),
  );
  const snap = await read(w);
  assert.equal(snap.error, undefined);
  assert.equal(snap.items.length, values.length);
  const homes = helper.homesOf(w.home);
  assert.deepEqual(helper.wire(snap, homes), snap);
  assert.deepEqual(
    helper.wire(helper.wire(snap, homes), homes),
    helper.wire(snap, homes),
  );
});

const WORK_KINDS = () => [
  ...BIG.map(([name, unit, n, leading]) => [
    name,
    leading ? "x" + unit.repeat(n) : bigToken(unit, n),
  ]),
  ...TIMED.map(([name, prefix, unit]) => [
    name,
    (prefix + unit.repeat(65536)).slice(0, 65535) + "x",
  ]),
];

test("U12-63: scrub work stays under 64 steps per byte for every 64 KiB token kind", () => {
  const { w, folder } = demoWorld();
  const homes = helper.homesOf(w.home);
  for (const [name, token] of WORK_KINDS()) {
    helper.scrubWork.steps = 0;
    helper.scrubText(token, [folder], homes, { outside: false }, false);
    const steps = helper.scrubWork.steps;
    assert.ok(steps > 0, name + " counted no work");
    assert.ok(
      steps <= 64 * token.length,
      name + " took " + steps + " steps for " + token.length + " bytes",
    );
  }
});

const E = (n, hex) => "%" + "25".repeat(n - 1) + hex;

for (const [label, value, last] of [
  [
    "encoded equals past the cap",
    "foo" + E(33, "3D") + "/Users/guest/private",
    "private",
  ],
  // control: passes on parent
  [
    "encoded equals one before the cap",
    "foo" + E(32, "3D") + "/Users/guest/private",
    "private",
  ],
  [
    "encoded letter past the cap",
    "https://e.test/a/" + E(33, "55") + "sers/guest/doc",
    "doc",
  ],
]) {
  test("U12-64: " + label + " is sensitive", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, "…/" + last);
    assert.equal(item.noteOutside, true);
  });
}

test("U12-65: a decoded question mark does not turn a stable value into prose", async () => {
  const { snap, w } = await rowFor(() => "note:~/draft-~%3F");
  assert.deepEqual(helper.wire(snap, helper.homesOf(w.home)), snap);
});

test("U12-65: file:@~ is a fixed point", async () => {
  const { snap, w } = await rowFor(() => "note:file:@~");
  assert.deepEqual(helper.wire(snap, helper.homesOf(w.home)), snap);
});

test("U12-65: a value that starts with an ellipsis is final", () => {
  const homes = ["/ed/home"];
  const out = helper.wire(
    { items: [{ note: "…/~?", noteOutside: true, raw: "x note:…/~?" }] },
    homes,
  );
  assert.equal(out.items[0].note, "…/~?");
  assert.equal(out.items[0].raw, "x note:…/~?");
});

const SEEDS = [12345, 42, 1, 3735928559, 88442211, 190019];

const fuzzTokens = (count, folder, home, seed) => {
  const next = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  const prefixes = [
    "",
    "note:",
    "+",
    "@",
    "id:",
    "https://e.test/",
    "mailto:a@e.test?body=",
    "file://" + folder + "/",
    "file:",
    folder + "/",
    home + "/",
    "~/",
    "/srv/",
    "x=",
    "a:",
    "t:",
    "(",
    "[",
    "`",
    folder + "/+(",
    folder + "/@[",
    folder + "/key:(",
    folder + "/+file:(",
    home + "/id:{",
    home + "/@(",
    home + "/+(",
    home + "/key:(",
    "+(",
    "key:(",
    "@[",
  ];
  const fragments = [
    "%25",
    "%2F",
    "%2f",
    "%5C",
    "%3F",
    "%3D",
    "%23",
    "%7C",
    "%20",
    "%2B",
    "%21",
    "%3E",
    "%EF%BB%BF",
    "%FF",
    "%C3%A9",
    "~",
    "?",
    "!",
    ",",
    ".",
    ";",
    ":",
    "(",
    ")",
    "[",
    "]",
    "<",
    ">",
    "'",
    '"',
    "|",
    "-",
    "_",
    "/",
    "\\",
    "a",
    "dir",
    "Users",
    "..",
    "file:",
    "docs",
  ];
  const out = [];
  for (let i = 0; i < count; i++) {
    let token = prefixes[next(prefixes.length)];
    const parts = 2 + next(7);
    for (let k = 0; k < parts; k++) token += fragments[next(fragments.length)];
    out.push(token);
  }
  return out;
};

const fuzzCheck = (count, seed) => {
  const { w, folder } = demoWorld();
  for (const name of ["@(.", "+(.", "key:(."])
    fsmod.symlinkSync(name, join(w.home, name));
  const homes = helper.homesOf(w.home);
  const diffs = [];
  for (const x of fuzzTokens(count, folder, w.home, seed)) {
    const once = helper.wire({ items: [{ note: x }] }, homes).items[0].note;
    const twice = helper.wire({ items: [{ note: once }] }, homes).items[0].note;
    if (once !== twice) diffs.push(["wire twice", x, once, twice]);
    const first = helper.scrubText(x, [folder], homes, { outside: false }, false);
    const net = helper.wire({ items: [{ note: first }] }, homes).items[0].note;
    if (first !== net) diffs.push(["wire of scrub", x, first, net]);
  }
  return diffs;
};

for (const seed of SEEDS) {
  test(
    "U12-65: wire is a fixed point on 5,000 deterministic mixed tokens, seed " + seed,
    () => {
      const diffs = fuzzCheck(5000, seed);
      assert.deepEqual(diffs.slice(0, 3), []);
    },
  );

  perfTest(
    "perf: U12-65: wire is a fixed point on 100,000 deterministic mixed tokens, seed " +
      seed,
    () => {
      const diffs = fuzzCheck(100000, seed);
      assert.deepEqual(diffs.slice(0, 3), []);
    },
  );
}

for (const [label, build, note, outside] of [
  [
    "an encoded hash",
    (w, f) => "file://" + f + "/name%23file.txt",
    "name#file.txt",
    false,
  ],
  [
    "an encoded question mark",
    (w, f) => "file://" + f + "/name%3Ffile.txt",
    "name?file.txt",
    false,
  ],
  [
    "an encoded hash before a second start",
    (w, f) => "file://" + f + "/one%23a%7C/../two",
    "…/two",
    true,
  ],
  [
    "an encoded question mark before a second start",
    (w, f) => "file://" + f + "/one%3Fa%7C/../two",
    "…/two",
    true,
  ],
  // control: passes on parent
  ["a real query", (w, f) => "file://" + f + "/a.md?x=/Users/y", "a.md", false],
  // control: passes on parent
  ["a real fragment", (w, f) => "file://" + f + "/a.md#/Users/y", "a.md", false],
]) {
  test("U12-66: file URL with " + label + " keeps the path", async () => {
    const { item } = await rowFor((w, folder) => "note:" + build(w, folder));
    assert.equal(item.note, note);
    assert.equal(item.noteOutside, outside);
  });
}

const wireTwice = (snap, w, times) => {
  let cur = snap;
  for (let i = 0; i < times; i++) cur = helper.wire(cur, helper.homesOf(w.home));
  return cur;
};

for (const [label, value, note] of [
  ["a pipe then a home path", "…|~/secret/file", "…/file"],
  ["an equals then a user home", "…=~guest/secret/file", "…/file"],
  ["a pipe then a system home", "…|/home/guest/private", "…/private"],
  ["a segment then a pipe then a path", "…/a|/tmp/private/doc", "…/doc"],
  ["a tilde in the segment", "…/~guest/secret", "…/secret"],
]) {
  test("U12-67: an ellipsis before " + label + " is shortened", async () => {
    const { item } = await rowFor(() => "note:" + value);
    assert.equal(item.note, note);
    assert.equal(item.noteOutside, true);
  });
}

test("U12-67: a generated marker stays as written (control: passes on parent)", async () => {
  const { item } = await rowFor(() => "note:…/plain");
  assert.equal(item.note, "…/plain");
});

test("U12-68: matched closers stay together across three passes", async () => {
  const { item, snap, w } = await rowFor(() => "note:~/a[]]]");
  assert.equal(item.note, "~/a[]]]");
  assert.equal(item.noteOutside, false);
  const again = wireTwice(snap, w, 3);
  assert.equal(again.items[0].note, "~/a[]]]");
  assert.equal(again.items[0].raw, snap.items[0].raw);
});

for (const [label, tail] of [
  ["a query", "?x=…/a"],
  ["a fragment", "#…/b"],
]) {
  test("U12-69: a marker in " + label + " does not replace the file name", async () => {
    const { item } = await rowFor((w, f) => "note:file://" + f + "/readme.md" + tail);
    assert.equal(item.note, "readme.md");
    assert.equal(item.noteOutside, false);
  });
}

for (const n of [31, 32, 33, 34]) {
  const control = n < 33 ? " (control: passes on parent)" : "";
  test(
    "U12-70: a cap-exhausted escape in a file path stays sensitive at depth " +
      n +
      control,
    async () => {
      const { item } = await rowFor(
        (w, f) => "note:file://" + f + "/one%23a" + E(n, "7C") + "/../two",
      );
      assert.equal(item.note, "…/two");
      assert.equal(item.noteOutside, true);
    },
  );
}

test("U12-71: long input with nested escapes stays under 64 steps per byte", () => {
  const token = "/~" + E(96, "41") + "x".repeat(65536 - 2 - 96 * 3 + 2 * 0 - 0);
  const text = token.slice(0, 65536).padEnd(65536, "x");
  helper.scrubWork.steps = 0;
  helper.scrubText(text, [], ["/tmp"], {}, false);
  assert.equal(text.length, 65536);
  assert.ok(helper.scrubWork.steps <= 64 * text.length, "took " + helper.scrubWork.steps);
});

test("U12-72: ancestor probes stay linear in the input length", async () => {
  const real = fsmod.realpathSync.native;
  let chars = 0;
  fsmod.realpathSync.native = (p, ...rest) => {
    chars += String(p).length;
    return real(p, ...rest);
  };
  try {
    const probe = await import(HELPER_URL + "?probe-" + Math.random());
    const costs = [];
    for (const n of [512, 1024, 2000]) {
      const text = "/tmp/u12missing/" + "a/".repeat(n) + "x";
      chars = 0;
      probe.scrubWork.steps = 0;
      probe.scrubText(text, [], ["/tmp"], {}, false);
      assert.ok(chars <= 64 * text.length, n + ": " + chars + " characters probed");
      assert.ok(probe.scrubWork.steps >= chars / 2, n + ": probes not charged");
      costs.push(probe.scrubWork.steps / text.length);
    }
    assert.ok(Math.max(...costs) <= 64, "steps per byte " + costs);
  } finally {
    fsmod.realpathSync.native = real;
  }
});

test("U12-73: a configured home hidden in an intermediate decode is still found", () => {
  const out = helper.scrubText(
    "abc%2Fhome%2541/test",
    [],
    ["/home%41"],
    { outside: false },
    false,
  );
  assert.equal(out, "…/test");
});

test("U12-73: the same home inside a URL is shortened", () => {
  const found = { outside: false };
  const out = helper.scrubText(
    "https://example.org/a%2Fhome%2541/secret",
    [],
    ["/home%41"],
    found,
    false,
  );
  assert.ok(!out.includes("secret/") && out.startsWith("…/"), out);
  assert.equal(found.outside, true);
});

for (const [label, wrap] of [
  ["brackets", ["[", "]"]],
  ["parentheses", ["(", ")"]],
]) {
  test("U12-74: a wrapped project file name keeps its directory, " + label, async () => {
    const { item, snap, w } = await rowFor(
      (x, f) => "note:" + f + "/" + wrap[0] + "file:docs/readme.md" + wrap[1],
    );
    assert.equal(item.noteOutside, false);
    assert.ok(item.note.includes("docs/readme.md"), item.note);
    assert.ok(!item.note.startsWith("…"), item.note);
    assert.deepEqual(wireTwice(snap, w, 2), snap);
  });
}

test("U12-74: a project name with a file: key part is not reread as a URL", async () => {
  const { item, snap, w } = await rowFor((x, f) => "note:" + f + "/note:file:a/b");
  assert.equal(item.noteOutside, false);
  assert.ok(item.note.includes("a/b"), item.note);
  assert.deepEqual(wireTwice(snap, w, 2), snap);
});

for (const n of [31, 32, 33]) {
  test(
    "U12-75: a slashless file: value stays under 64 steps per byte at depth " + n,
    () => {
      const text = ("file:" + E(n, "41")).padEnd(65536, "x");
      helper.scrubWork.steps = 0;
      helper.scrubText(text, [], ["/tmp"], {}, false);
      assert.ok(
        helper.scrubWork.steps <= 64 * text.length,
        "took " + helper.scrubWork.steps,
      );
    },
  );
}

const withNative = async (failFor, run) => {
  const real = fsmod.realpathSync.native;
  fsmod.realpathSync.native = (p, ...rest) => {
    if (failFor(String(p))) throw Object.assign(new Error("EINTR"), { code: "EINTR" });
    return real(p, ...rest);
  };
  try {
    return await run(await import(HELPER_URL + "?native-" + Math.random()));
  } finally {
    fsmod.realpathSync.native = real;
  }
};

const aliasWorld = () => {
  const D = fsmod.mkdtempSync(join("/tmp", "u18demo-"));
  const P = join(D, "project");
  fsmod.mkdirSync(join(P, "folder"), { recursive: true });
  fsmod.symlinkSync(P, join(D, "alias"));
  return { D, P };
};

test("U12-76: a resolvable symlink child survives a transient failure on its parent", async () => {
  const { D, P } = aliasWorld();
  try {
    const found = { outside: false };
    const out = await withNative(
      (p) => p === join(D, "alias"),
      (probe) => probe.scrubText(D + "/alias/folder", [P], [join(D, "h")], found, false),
    );
    assert.equal(out, "folder");
    assert.equal(found.outside, false);
  } finally {
    fsmod.rmSync(D, { recursive: true, force: true });
  }
});

test("U12-76: a contradicting probe falls back to the conservative display (control: passes on parent)", async () => {
  const { D, P } = aliasWorld();
  try {
    const found = { outside: false };
    const out = await withNative(
      (p) => p === join(D, "alias"),
      (probe) =>
        probe.scrubText(D + "/alias/missing/x", [P], [join(D, "h")], found, false),
    );
    assert.equal(out, "…/x");
    assert.equal(found.outside, true);
  } finally {
    fsmod.rmSync(D, { recursive: true, force: true });
  }
});

test("U12-77: an ellipsis value with a trailing tilde keeps its transformation (control: passes on parent)", () => {
  const out = helper.scrubText("…/draft-~?", [], ["/ed/home"], { outside: false }, false);
  assert.equal(out, "…/~?");
  assert.equal(helper.scrubText(out, [], ["/ed/home"], { outside: false }, false), out);
});

for (const [label, value] of [
  ["a hyphen and a tilde", "(draft-~)"],
  ["brackets", "[draft-~]"],
  ["a pipe and a tilde", "(|~)"],
]) {
  test(
    "U12-78: a wrapped " + label + " in a project folder is a fixed point",
    async () => {
      const { item, snap, w } = await rowFor((x, f) => "note:" + f + "/" + value);
      assert.equal(item.noteOutside, false);
      assert.ok(item.note.includes("~"), item.note);
      assert.ok(!item.note.startsWith("…") && !item.note.includes("(…"), item.note);
      assert.deepEqual(wireTwice(snap, w, 2), snap);
    },
  );
}

test("U12-78: a query-free file URL with encoded wrappers is a fixed point", () => {
  const { w, folder } = demoWorld();
  const homes = helper.homesOf(w.home);
  const once = helper.scrubText(
    "file://" + folder + "/<%3F%7C~]%3E.",
    [folder],
    homes,
    { outside: false },
    false,
  );
  assert.equal(helper.wire({ items: [{ note: once }] }, homes).items[0].note, once);
});

test("U12-79: a project file name with file: after a plus is kept as written", async () => {
  const { item, snap, w } = await rowFor((x, f) => "note:" + f + "/docs/x+file:demo.md");
  assert.equal(item.note, "docs/x+file:demo.md");
  assert.equal(item.noteOutside, false);
  assert.deepEqual(wireTwice(snap, w, 2), snap);
});

test("U12-79: a home file name with file: after a bang is kept as written", async () => {
  const { item, snap, w } = await rowFor(
    (x) => "note:" + x.home + "/Documents/draft!file:abc",
  );
  assert.equal(item.note, "~/Documents/draft!file:abc");
  assert.equal(item.noteOutside, false);
  assert.deepEqual(wireTwice(snap, w, 2), snap);
});

for (const [label, build] of [
  ["a query", (e) => ("file:" + e).padEnd(65534, "x") + "?z"],
  ["a fragment", (e) => ("file:" + e).padEnd(65535, "x") + "#"],
  ["a plus", (e) => ("file:+" + e).padEnd(65536, "x")],
]) {
  test(
    "U12-80: a slashless file: value with " + label + " stays under 64 steps per byte",
    () => {
      const text = build(E(32, "41"));
      helper.scrubWork.steps = 0;
      helper.scrubText(text, [], ["/tmp"], {}, false);
      assert.ok(
        helper.scrubWork.steps <= 64 * text.length,
        "took " + helper.scrubWork.steps,
      );
    },
  );
}

for (const [label, build] of [
  ["plain", (e) => e.padEnd(65536, "x")],
  ["with file:", (e) => ("file:" + e).padEnd(65536, "x")],
]) {
  test("U12-81: a percent home stays under 64 steps per byte, " + label, () => {
    const text = build(E(32, "41"));
    helper.scrubWork.steps = 0;
    helper.scrubText(text, [], ["/h%41"], {}, false);
    assert.ok(
      helper.scrubWork.steps <= 64 * text.length,
      "took " + helper.scrubWork.steps,
    );
  });
}

for (const [label, value, has] of [
  ["a tag then an opener", "+(file:a/b)", "a/b"],
  ["an at tag then an opener", "@(file:a/b)", "a/b"],
  ["a key then an opener (control: passes on parent)", "key:(file:a/b)", "a/b"],
  ["a key then wrapped tilde", "key:(draft-~)", "draft-~"],
  ["a tag then wrapped tilde", "+(draft-~)", "draft-~"],
  ["an at tag then wrapped tilde", "@[draft-~]", "draft-~"],
  ["a tag, a key and wrapped tilde", "+key:(draft-~)", "draft-~"],
]) {
  test(
    "U12-82/83: a project name with " + label + " keeps its directory and is stable",
    async () => {
      const { item, snap, w, folder } = await rowFor((x, f) => "note:" + f + "/" + value);
      assert.equal(item.noteOutside, false);
      assert.ok(item.note.includes(has), item.note);
      assert.ok(!item.note.includes("…"), item.note);
      assert.deepEqual(wireTwice(snap, w, 2), snap);
      const homes = helper.homesOf(w.home);
      const first = helper.scrubText(
        folder + "/" + value,
        [folder],
        homes,
        { outside: false },
        false,
      );
      assert.equal(helper.wire({ items: [{ note: first }] }, homes).items[0].note, first);
    },
  );
}

test("U12-87: a home file name with a tag and an opener survives a symlink loop on the second pass", () => {
  const H = fsmod.mkdtempSync(join("/tmp", "u12-home-"));
  try {
    const note = H + "/@(file:demo.md)";
    fsmod.writeFileSync(note, "hello");
    fsmod.symlinkSync("@(.", H + "/@(.");
    const homes = helper.homesOf(H);
    const once = helper.wire({ items: [{ note }] }, homes);
    const twice = helper.wire(once, homes);
    assert.equal(once.items[0].note, "~/@(file:demo.md)");
    assert.equal(twice.items[0].note, "~/@(file:demo.md)");
  } finally {
    fsmod.rmSync(H, { recursive: true, force: true });
  }
});

test("U12-84/87: a home file name with file: after a plus is kept as written", async () => {
  const { item, snap, w } = await rowFor((x) => "note:" + x.home + "/+file:demo.md");
  assert.equal(item.note, "~/+file:demo.md");
  assert.deepEqual(wireTwice(snap, w, 2), snap);
});
