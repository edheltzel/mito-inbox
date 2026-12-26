import { PASSTHROUGH } from "./sandbox.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { unpackChunks } from "../../addons/ed/docs-view.mjs";

const HELPER = new URL("../../addons/ed/mito-inbox-helper.mjs", import.meta.url).pathname;
const worlds = [];
const children = new Set();

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const standIns = () =>
  worlds.flatMap((root) => {
    const log = join(root, "bin", "muse.log");
    return existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l).pid)
      : [];
  });

after(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((done) => child.once("close", done));
      child.kill("SIGKILL");
      await closed;
    }
  }
  const pids = standIns();
  const deadline = Date.now() + 3000;
  while (pids.some(alive) && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 50));
  const leaked = pids.filter(alive);
  for (const pid of leaked) process.kill(pid, "SIGKILL");
  for (const root of worlds) rmSync(root, { recursive: true, force: true });
  assert.deepEqual(leaked, [], "stand-in processes outlived the file");
});

const MUSE_STANDIN = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
fs.appendFileSync(path.join(__dirname, "muse.log"), JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }) + "\n");
const mode = fs.existsSync(path.join(__dirname, "muse-mode")) ? fs.readFileSync(path.join(__dirname, "muse-mode"), "utf8") : "";
if (mode === "exit") process.exit(1);
const url = "http://127.0.0.1:" + (20000 + (process.pid % 20000)) + "/review/" + crypto.randomUUID() + "\n";
if (mode === "slow") setTimeout(() => process.stderr.write(url), 600);
else if (mode !== "silent") process.stderr.write(url);
setInterval(() => {}, 1000);
`;

const row = (raw, n) => ({
  n,
  raw,
  done: false,
  projects: [...raw.matchAll(/(?:^| )\+(\S+)/g)].map((m) => m[1]),
  contexts: [...raw.matchAll(/(?:^| )@(\S+)/g)].map((m) => m[1]),
});

function world(files = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mito-muse-")));
  worlds.push(root);
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(home, "todo.txt"), "");
  writeFileSync(join(home, "done.txt"), "");
  const tuxedo = join(bin, "tuxedo");
  writeFileSync(
    tuxedo,
    "#!" +
      process.execPath +
      "\nprocess.stdout.write(require('node:fs').readFileSync(process.env.TODO_FILE + '.json', 'utf8'));\n",
  );
  chmodSync(tuxedo, 0o755);
  const muse = join(bin, "muse.js");
  writeFileSync(muse, MUSE_STANDIN);
  const repo = join(root, "repos", "mito");
  mkdirSync(join(repo, "docs", "plans"), { recursive: true });
  writeFileSync(join(repo, "todo.txt"), "");
  const all = {
    "docs/plans/a.human.md": "# A human\n",
    "docs/plans/a.md": "# A full\n",
    "docs/plans/b.human.md": "# B human\n",
    "docs/plans/b.md": "# B full\n",
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(join(repo, rel, ".."), { recursive: true });
    writeFileSync(join(repo, rel), text);
  }
  writeFileSync(
    join(home, "todo.txt.json"),
    JSON.stringify([
      row("2026-11-01 Demo +demo @route todo:" + join(repo, "todo.txt"), 1),
    ]),
  );
  return {
    root,
    home,
    bin,
    repo,
    muse,
    calls: () =>
      existsSync(join(bin, "muse.log"))
        ? readFileSync(join(bin, "muse.log"), "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [],
  };
}

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const call = (port, path, { method = "GET", headers = {}, host, body } = {}) =>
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
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, body: text }));
      },
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

const boot = async (w, env = {}) => {
  const port = await freePort();
  const child = spawn(process.execPath, [HELPER, "docs", "muse"], {
    env: {
      ...process.env,
      HOME: w.home,
      PATH: w.bin + ":" + process.env.PATH,
      MITO_HELPER_PORT: String(port),
      MITO_MUSE_BUN: process.execPath,
      MITO_MUSE: w.muse,
      ...env,
    },
    stdio: "ignore",
  });
  children.add(child);
  for (let i = 0; i < 100; i++) {
    try {
      await call(port, "/none");
      return { port, child };
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  child.kill();
  throw new Error("helper did not start");
};

const snap = async (port) => {
  const r = await call(port, "/docs");
  assert.equal(r.status, 200);
  const data = unpackChunks(JSON.parse(r.body));
  const plans = data.routes[0].plans;
  const twin = (name) => plans.find((p) => p.name === name + ".human.md").twin;
  return { data, token: data.muse.token, twin };
};

const open = (port, token, body, extra = {}) =>
  call(port, "/muse/open", {
    method: "POST",
    headers: { "x-mito-token": token, "content-type": "application/json", ...extra },
    body,
  });

const wait = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};

test("snapshot carries a 32-byte token and a number on each full plan, and nothing is written to disk", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    assert.match(s.token, /^[0-9a-f]{64}$/);
    assert.ok(s.twin("a").n && s.twin("b").n && s.twin("a").n !== s.twin("b").n);
    assert.equal(s.data.muse.reason, undefined);
  } finally {
    child.kill();
  }
});

test("P40: an unknown file id is 403 and starts nothing", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const r = await open(port, s.token, { id: "unknownidunknown", n: s.twin("a").n });
    assert.equal(r.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("P41: a missing or wrong token is 403 and starts nothing", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const body = { id: s.twin("a").id, n: s.twin("a").n };
    const none = await call(port, "/muse/open", { method: "POST", body });
    assert.equal(none.status, 403);
    const bad = await open(port, "0".repeat(64), body);
    assert.equal(bad.status, 403);
    const short = await open(port, "abc", body);
    assert.equal(short.status, 403);
    assert.equal(w.calls().length, 0);
    const good = await open(port, s.token, body);
    assert.equal(good.status, 200);
  } finally {
    child.kill();
  }
});

test("P42: a token from before a helper restart is useless", async () => {
  const w = world();
  const first = await boot(w);
  const old = await snap(first.port);
  const body = { id: old.twin("a").id, n: old.twin("a").n };
  first.child.kill();
  await new Promise((r) => first.child.once("close", r));
  const second = await boot(w);
  try {
    await snap(second.port);
    const r = await open(second.port, old.token, body);
    assert.equal(r.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    second.child.kill();
  }
});

test("P43: a number works once; an expired number is refused", async () => {
  const w = world();
  const { port, child } = await boot(w, { MITO_MUSE_NUMBER_TTL_MS: "300" });
  try {
    const s = await snap(port);
    const a = { id: s.twin("a").id, n: s.twin("a").n };
    assert.equal((await open(port, s.token, a)).status, 200);
    assert.equal((await open(port, s.token, a)).status, 403);
    assert.equal(w.calls().length, 1);
    const b = { id: s.twin("b").id, n: s.twin("b").n };
    await new Promise((r) => setTimeout(r, 500));
    assert.equal((await open(port, s.token, b)).status, 403);
    assert.equal(w.calls().length, 1);
  } finally {
    child.kill();
  }
});

test("P43: a number only works for the file it was issued for", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("b").n });
    assert.equal(r.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("P44: a request with an Origin, Referer or wrong Host is 403 and starts nothing", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const body = { id: s.twin("a").id, n: s.twin("a").n };
    assert.equal(
      (await open(port, s.token, body, { origin: "http://127.0.0.1:" + port })).status,
      403,
    );
    assert.equal((await open(port, s.token, body, { origin: "" })).status, 403);
    assert.equal(
      (await open(port, s.token, body, { referer: "http://x.test/" })).status,
      403,
    );
    const host = await call(port, "/muse/open", {
      method: "POST",
      host: "evil.test",
      headers: { "x-mito-token": s.token },
      body,
    });
    assert.equal(host.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("P45: GET on the open route is refused and starts nothing", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const r = await call(port, "/muse/open", {
      headers: { "x-mito-token": s.token },
    });
    assert.equal(r.status, 405);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("P46: a double press gives one session and the same URL; argv is fixed and absolute", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const one = await snap(port);
    const first = await open(port, one.token, {
      id: one.twin("a").id,
      n: one.twin("a").n,
    });
    assert.equal(first.status, 200);
    const url = JSON.parse(first.body).url;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/review\/[0-9a-f-]+$/);
    assert.equal(JSON.parse(first.body).already, false);
    const two = await snap(port);
    const second = await open(port, two.token, {
      id: two.twin("a").id,
      n: two.twin("a").n,
    });
    assert.equal(second.status, 200);
    assert.equal(JSON.parse(second.body).url, url);
    assert.equal(JSON.parse(second.body).already, true);
    const calls = w.calls();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, [
      "open",
      join(w.repo, "docs", "plans", "a.md"),
      "--json",
      "--print-url",
      "--timeout",
      "1800",
    ]);
  } finally {
    child.kill();
  }
});

test("a different plan starts its own session, and the cap is three", async () => {
  const files = {};
  for (const n of ["c", "d"]) {
    files["docs/plans/" + n + ".human.md"] = "h\n";
    files["docs/plans/" + n + ".md"] = "f\n";
  }
  const w = world(files);
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    for (const name of ["a", "b", "c"])
      assert.equal(
        (await open(port, s.token, { id: s.twin(name).id, n: s.twin(name).n })).status,
        200,
      );
    const fourth = await open(port, s.token, { id: s.twin("d").id, n: s.twin("d").n });
    assert.equal(fourth.status, 429);
    assert.equal(w.calls().length, 3);
  } finally {
    child.kill();
  }
});

test("the human twin, a plan without a full twin and a handoff are never passed to Muse", async () => {
  const w = world({
    "docs/plans/solo.human.md": "h\n",
    "docs/plans/handoffs/2026-12-26-x.md": "x\n",
  });
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const human = s.data.routes[0].plans.find((p) => p.name === "a.human.md");
    const a = await open(port, s.token, { id: human.id, n: s.twin("a").n });
    assert.equal(a.status, 403);
    const solo = s.data.routes[0].plans.find((p) => p.name === "solo.human.md");
    assert.equal(solo.twin, null);
    const hand = s.data.routes[0].handoff;
    assert.equal(hand.n, undefined);
    assert.equal((await open(port, s.token, { id: hand.id, n: "x" })).status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("P47: docs/plans swapped for a symlink out of the repo after listing is refused", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "a.md"), "evil\n");
    writeFileSync(join(outside, "a.human.md"), "evil\n");
    const plans = join(w.repo, "docs", "plans");
    renameSync(plans, join(w.repo, "docs", "plans-real"));
    symlinkSync(outside, plans);
    const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.equal(r.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("a plan file swapped for a symlink after listing is refused", async () => {
  const w = world();
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const plan = join(w.repo, "docs", "plans", "a.md");
    const target = join(w.repo, "docs", "plans", "b.md");
    rmSync(plan);
    symlinkSync(target, plan);
    const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.equal(r.status, 403);
    assert.equal(w.calls().length, 0);
  } finally {
    child.kill();
  }
});

test("Muse missing: the snapshot says why, no token is sent, and opening is refused", async () => {
  const w = world();
  const { port, child } = await boot(w, { MITO_MUSE: join(w.root, "nope", "muse") });
  try {
    const r = await call(port, "/docs");
    const data = unpackChunks(JSON.parse(r.body));
    assert.match(data.muse.reason, /Muse is not installed/);
    assert.equal(data.muse.token, undefined);
    const bad = await open(port, "0".repeat(64), { id: "unknownidunknown", n: "x" });
    assert.equal(bad.status, 403);
  } finally {
    child.kill();
  }
});

test("a review that exits is forgotten; a start that prints no URL is a 502 and is killed", async () => {
  const w = world();
  const { port, child } = await boot(w, { MITO_MUSE_URL_WAIT_MS: "500" });
  try {
    writeFileSync(join(w.bin, "muse-mode"), "exit");
    let s = await snap(port);
    const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.equal(r.status, 502);
    writeFileSync(join(w.bin, "muse-mode"), "silent");
    s = await snap(port);
    const quiet = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.equal(quiet.status, 502);
    const pid = w.calls().at(-1).pid;
    assert.ok(
      await wait(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }),
    );
    writeFileSync(join(w.bin, "muse-mode"), "");
    s = await snap(port);
    const ok = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.body).already, false);
  } finally {
    child.kill();
  }
});

test("stopping the helper kills its reviews", async () => {
  const w = world();
  const { port, child } = await boot(w);
  const s = await snap(port);
  const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
  assert.equal(r.status, 200);
  const pid = w.calls()[0].pid;
  child.kill("SIGTERM");
  assert.ok(
    await wait(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    }),
  );
});

test("the token never reaches a log line", async () => {
  const w = world();
  const port = await freePort();
  const child = spawn(process.execPath, [HELPER, "docs", "muse"], {
    env: {
      ...process.env,
      HOME: w.home,
      PATH: w.bin + ":" + process.env.PATH,
      MITO_HELPER_PORT: String(port),
      MITO_MUSE_BUN: process.execPath,
      MITO_MUSE: w.muse,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  for (let i = 0; i < 100; i++) {
    try {
      await call(port, "/none");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  const s = await snap(port);
  await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
  await open(port, "bad", { id: "x" });
  child.kill();
  assert.ok(!out.includes(s.token));
});

const gone = (pid) =>
  wait(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 2000);

test("F1: a helper killed with SIGKILL leaves no review running", async () => {
  const w = world();
  const { port, child } = await boot(w);
  const s = await snap(port);
  const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
  assert.equal(r.status, 200);
  const pid = w.calls()[0].pid;
  const closed = new Promise((done) => child.once("close", done));
  child.kill("SIGKILL");
  await closed;
  assert.ok(await gone(pid), "the review outlived the helper");
});

test("F1: a helper that gets SIGHUP stops its reviews", async () => {
  const w = world();
  const { port, child } = await boot(w);
  const s = await snap(port);
  const r = await open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
  assert.equal(r.status, 200);
  const pid = w.calls()[0].pid;
  child.kill("SIGHUP");
  assert.ok(await gone(pid), "the review outlived SIGHUP");
});

test("F3: a plans folder swapped for a symlink while Muse starts is refused and the review is killed", async () => {
  const w = world();
  writeFileSync(join(w.bin, "muse-mode"), "slow");
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "a.md"), "evil\n");
    writeFileSync(join(outside, "a.human.md"), "evil\n");
    const pending = open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.ok(await wait(() => w.calls().length === 1));
    const plans = join(w.repo, "docs", "plans");
    renameSync(plans, join(w.repo, "docs", "plans-real"));
    symlinkSync(outside, plans);
    const r = await pending;
    assert.ok([403, 409].includes(r.status), "got " + r.status);
    assert.ok(await gone(w.calls()[0].pid));
  } finally {
    child.kill();
  }
});

test("F3: a plan file replaced by another file while Muse starts is refused", async () => {
  const w = world();
  writeFileSync(join(w.bin, "muse-mode"), "slow");
  const { port, child } = await boot(w);
  try {
    const s = await snap(port);
    const pending = open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n });
    assert.ok(await wait(() => w.calls().length === 1));
    const plan = join(w.repo, "docs", "plans", "a.md");
    writeFileSync(plan + ".new", "other\n");
    renameSync(plan + ".new", plan);
    const r = await pending;
    assert.ok([403, 409].includes(r.status), "got " + r.status);
    assert.ok(await gone(w.calls()[0].pid));
  } finally {
    child.kill();
  }
});

test("F5: two viewers with different numbers both get 409 when the plan is replaced during startup", async () => {
  const w = world();
  writeFileSync(join(w.bin, "muse-mode"), "slow");
  const { port, child } = await boot(w);
  try {
    const a = await snap(port);
    const b = await snap(port);
    assert.notEqual(a.twin("a").n, b.twin("a").n);
    const pending = [a, b].map((s) =>
      open(port, s.token, { id: s.twin("a").id, n: s.twin("a").n }),
    );
    assert.ok(await wait(() => w.calls().length === 1));
    await new Promise((r) => setTimeout(r, 150));
    const file = join(w.repo, "docs", "plans", "a.md");
    writeFileSync(file + ".new", "Updated draft");
    renameSync(file + ".new", file);
    const results = await Promise.all(pending);
    assert.deepEqual(
      results.map((r) => r.status),
      [409, 409],
    );
    assert.ok(results.every((r) => !r.body.includes("url")));
    assert.equal(w.calls().length, 1);
    assert.ok(await gone(w.calls()[0].pid));
  } finally {
    child.kill();
  }
});

test("F6: the wrapper refuses any argument shape but one absolute real path and starts nothing", async () => {
  const w = world();
  const marker = join(w.root, "marker");
  const plan = join(w.repo, "docs", "plans", "a.md");
  const run = (...args) =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, [HELPER, "--muse-lifeline", ...args], {
        env: { ...process.env, MITO_MUSE_BUN: process.execPath, MITO_MUSE: w.muse },
        stdio: ["pipe", "ignore", "pipe"],
      });
      children.add(c);
      let err = "";
      c.stderr.on("data", (d) => (err += d));
      c.on("close", (code) => resolve({ code, err }));
      setTimeout(() => c.kill("SIGKILL"), 3000);
    });
  const shapes = [
    [],
    [
      process.execPath,
      "-e",
      "require('fs').writeFileSync(" + JSON.stringify(marker) + ",'x')",
    ],
    ["/bin/sh", "-c", "echo x > " + marker],
    [process.execPath, w.muse, "open", plan],
    [plan, "--json"],
    ["a.md"],
    [w.repo + "/docs/plans/../plans/a.md"],
  ];
  for (const args of shapes) {
    const r = await run(...args);
    assert.equal(r.code, 2, JSON.stringify(args) + " got " + r.code);
    assert.match(r.err, /usage/i);
  }
  assert.equal(existsSync(marker), false);
  assert.equal(w.calls().length, 0);
});

test("F6: the wrapper given one real path starts the configured Muse with the fixed arguments", async () => {
  const w = world();
  const plan = join(w.repo, "docs", "plans", "a.md");
  const c = spawn(process.execPath, [HELPER, "--muse-lifeline", plan], {
    env: { ...process.env, MITO_MUSE_BUN: process.execPath, MITO_MUSE: w.muse },
    stdio: ["pipe", "ignore", "ignore"],
  });
  children.add(c);
  try {
    assert.ok(await wait(() => w.calls().length === 1));
    assert.deepEqual(w.calls()[0].argv, [
      "open",
      plan,
      "--json",
      "--print-url",
      "--timeout",
      "1800",
    ]);
  } finally {
    const closed = new Promise((done) => c.once("close", done));
    c.kill("SIGTERM");
    await closed;
    if (w.calls()[0])
      assert.ok(await gone(w.calls()[0].pid), "the stand-in outlived the wrapper");
  }
});
