import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stageEd } from "./stage-ed.mjs";

let failed = false;
const expect = (label, ok) => {
  console.log((ok ? "ok   " : "FAIL ") + label);
  if (!ok) failed = true;
};
const tmp = (name) => mkdtempSync(join(tmpdir(), "mito-" + name + "-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edFrom = tmp("ed-build");
await stageEd(edFrom);
const install = (dir, ...flags) =>
  execFileSync(
    "node",
    ["scripts/install.mjs", "--dir", dir, "--ed-from", edFrom, ...flags],
    {
      stdio: "pipe",
    },
  );
const failsIn = (dir, ...flags) => {
  try {
    install(dir, ...flags);
    return false;
  } catch {
    return true;
  }
};
const fails = (...flags) => failsIn(tmp("bad"), ...flags);
const read = (dir, file) => readFileSync(join(dir, file), "utf8");
const manifestOf = (dir) => JSON.parse(read(dir, "mito-home.json"));
const ids = (m) => (m.pulses || []).map((p) => p.id);
const VARS = ["BOARD_NOTES", "RECEIPTS", "RULES"];
const publicPulses = JSON.parse(read(".", "scripts/fixtures/pulses-2.0.1.json"));

for (const [mode, expected] of [
  [[], "off"],
  [["--mito-mode"], "on"],
]) {
  const dir = tmp("install");
  install(dir, ...mode);
  const manifest = manifestOf(dir);
  const name = "install " + (mode[0] || "default");
  expect(
    name + ": bundle copied",
    read(dir, "mito-home.mjs") === read(".", "mito-home.mjs"),
  );
  expect(
    name + ": defaults " + expected,
    VARS.every((k) => manifest.vars[k].default === expected),
  );
}

const fixture = tmp("watched");
writeFileSync(join(fixture, "plan.md"), "# plan\n");
const bin = tmp("bin");
const calls = join(bin, "calls.log");
const probeLog = join(bin, "probe.log");
writeFileSync(join(bin, "tuxedo"), '#!/bin/sh\necho "$@" >> "' + calls + '"\n');
chmodSync(join(bin, "tuxedo"), 0o755);
writeFileSync(calls, "");
writeFileSync(probeLog, "");
const probe = resolve("scripts/fixtures/probe.mjs");
const isolated = {
  ...process.env,
  PATH: bin + ":" + process.env.PATH,
  MITO_FIXTURE: fixture,
  PROBE_LOG: probeLog,
};
const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean);
const counters = () => ({
  tuxedo: lines(calls).length,
  opens: lines(probeLog).filter((l) => l.startsWith("open ")).length,
  launches: lines(probeLog).filter((l) => l.startsWith("launch ")).length,
});
const reset = () => {
  writeFileSync(calls, "");
  writeFileSync(probeLog, "");
};
const freePort = () =>
  new Promise((resolvePort) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolvePort(port));
    });
  });

const startHost = async (dir) => {
  const manifest = manifestOf(dir);
  const port = await freePort();
  let child = null;
  const launched = [];
  if (manifest.helper) {
    const [command, ...rest] = manifest.helper.run.split(" ");
    launched.push(manifest.helper.run);
    child = spawn(command, ["--preload", probe, ...rest], {
      cwd: dir,
      env: { ...isolated, MITO_HELPER_PORT: String(port) },
      stdio: "ignore",
    });
    for (let i = 0; i < 50; i++) {
      const up = await new Promise((r) => {
        const s = createConnection(port, "127.0.0.1", () => (s.destroy(), r(true)));
        s.on("error", () => r(false));
      });
      if (up) break;
      await sleep(100);
    }
  } else await sleep(300);
  return { manifest, port, child, launched, stop: () => child?.kill() };
};

{
  const proof = join(bin, "proof.mjs");
  writeFileSync(
    proof,
    'import { readFileSync } from "node:fs";\nimport fs from "node:fs";\nimport { execFileSync } from "node:child_process";\n' +
      'readFileSync(process.env.MITO_FIXTURE + "/plan.md");\nfs.readdirSync(process.env.MITO_FIXTURE);\nexecFileSync("tuxedo", ["--json", "ls"]);\n',
  );
  reset();
  execFileSync("bun", ["--preload", probe, proof], { env: isolated, stdio: "pipe" });
  const seen = counters();
  expect(
    "counters see a deliberate fixture read, directory listing and tuxedo call",
    seen.opens === 2 && seen.tuxedo === 1 && seen.launches === 1,
  );
  reset();
  expect(
    "counters reset to zero",
    JSON.stringify(counters()) === '{"tuxedo":0,"opens":0,"launches":0}',
  );
}

{
  const dir = tmp("mutant");
  install(dir, "--ed", "--with", "todo");
  const file = join(dir, "mito-inbox-helper.mjs");
  writeFileSync(
    file,
    'import { execFileSync } from "node:child_process";\nimport { readdirSync } from "node:fs";\nexecFileSync("tuxedo", ["--json", "ls"]);\nreaddirSync(process.env.MITO_FIXTURE);\n' +
      read(dir, "mito-inbox-helper.mjs"),
  );
  reset();
  const host = await startHost(dir);
  await sleep(200);
  host.stop();
  const seen = counters();
  expect(
    "a helper that reads the fixture and calls tuxedo is caught",
    seen.opens >= 1 && seen.tuxedo >= 1 && seen.launches >= 1,
  );
  reset();
}

const quiet = async (label, dir) => {
  reset();
  const host = await startHost(dir);
  const m = host.manifest;
  const seen = counters();
  host.stop();
  expect(
    label + ": 0 helper processes",
    host.launched.length === 0 && seen.launches === 0,
  );
  expect(
    label + ": 0 add-on pulses",
    ids(m).every((id) => ["git", "sessions", "tabs"].includes(id)),
  );
  expect(
    label + ": git, sessions, tabs pulses equal 2.0.1",
    JSON.stringify(m.pulses) === JSON.stringify(publicPulses),
  );
  expect(label + ": no helper file", !existsSync(join(dir, "mito-inbox-helper.mjs")));
  expect(label + ": 0 tuxedo calls", seen.tuxedo === 0);
  expect(label + ": 0 fixture opens", seen.opens === 0);
  expect(
    label + ": no add-on text in manifest",
    !/tuxedo|Muse|48792|127\.0\.0\.1/.test(read(dir, "mito-home.json")),
  );
};

const plain = tmp("plain");
install(plain);
await quiet("default", plain);
const mito = tmp("mito");
install(mito, "--mito-mode");
await quiet("--mito-mode", mito);
const ed = tmp("ed");
install(ed, "--ed");
await quiet("--ed", ed);
expect(
  "--ed: Ed variable lists no add-ons",
  manifestOf(ed).vars.ED_ADDONS?.default === "none",
);
expect(
  "--ed: same defaults as default",
  VARS.every((k) => manifestOf(ed).vars[k].default === "off"),
);
expect(
  "--ed: show_failures on by default (2.1/D1)",
  manifestOf(ed).state.show_failures === true,
);
expect("default: show_failures not set", !("show_failures" in manifestOf(plain).state));
expect(
  "--mito-mode: show_failures not set",
  !("show_failures" in manifestOf(mito).state),
);

for (const set of ["todo", "docs", "todo,docs", "todo,docs,muse"]) {
  const dir = tmp("with");
  install(dir, "--ed", "--with", set);
  const m = manifestOf(dir);
  const names = set.split(",");
  const label = "--ed --with " + set;
  expect(
    label + ": helper declared",
    m.helper && existsSync(join(dir, "mito-inbox-helper.mjs")),
  );
  expect(
    label + ": run line is bun, a script beside the manifest, then the names",
    m.helper?.run === ["bun", "mito-inbox-helper.mjs", ...names].join(" "),
  );
  expect(
    label + ": helper port and hint like pick-up.json",
    m.helper?.port === 48792 && typeof m.helper?.hint === "string",
  );
  expect(
    label + ": add-on pulses map an id",
    m.pulses
      .slice(3)
      .every((p) => p.map?.id && p.url.startsWith("http://127.0.0.1:48792/")),
  );
  const added = ids(m).filter((id) => !["git", "sessions", "tabs"].includes(id));
  expect(
    label + ": pulses only for named add-ons",
    added.every((id) => names.includes(id)) &&
      names.filter((n) => n !== "muse").every((n) => added.includes(n)),
  );
  expect(
    label + ": public pulses kept",
    JSON.stringify(m.pulses.slice(0, 3)) === JSON.stringify(publicPulses),
  );
  expect(label + ": Ed variable lists the names", m.vars.ED_ADDONS?.default === set);
  expect(label + ": show_failures on", m.state.show_failures === true);
}
{
  const dir = tmp("with-alone");
  install(dir, "--with", "todo");
  expect(
    "--with alone implies --ed",
    manifestOf(dir).helper?.run === "bun mito-inbox-helper.mjs todo",
  );
}

expect("unknown add-on stops the install", fails("--ed", "--with", "todo,bogus"));
expect("muse without docs stops the install", fails("--ed", "--with", "muse"));
expect(
  "muse with todo but no docs stops the install",
  fails("--ed", "--with", "todo,muse"),
);
expect("empty --with stops the install", fails("--ed", "--with", ""));
expect("--with without a value stops the install", fails("--ed", "--with"));
expect("--with followed by a flag stops the install", fails("--with", "--ed"));
for (const flags of [
  ["--with", "todo", "--with", "bogus"],
  ["--with", "todo", "--with", "docs"],
  ["--with", "todo,todo"],
  ["--ed", "--with", "docs,muse,docs"],
]) {
  const dir = tmp("dup");
  const bad = failsIn(dir, ...flags);
  expect(
    flags.join(" ") + ": stops with nothing written",
    bad && readdirSync(dir).length === 0,
  );
}
{
  const dir = tmp("keep");
  install(dir, "--ed", "--with", "todo");
  const before = read(dir, "mito-home.json") + read(dir, "mito-inbox-helper.mjs");
  const bad = failsIn(dir, "--with", "docs", "--with", "docs");
  expect(
    "a repeated --with leaves an existing install unchanged",
    bad && before === read(dir, "mito-home.json") + read(dir, "mito-inbox-helper.mjs"),
  );
}
expect(
  "failed install writes nothing",
  (() => {
    const dir = tmp("none");
    failsIn(dir, "--ed", "--with", "bogus");
    return readdirSync(dir).length === 0;
  })(),
);
expect(
  "--ed from a missing folder stops",
  (() => {
    try {
      execFileSync(
        "node",
        [
          "scripts/install.mjs",
          "--dir",
          tmp("miss"),
          "--ed",
          "--ed-from",
          join(tmp("empty"), "nope"),
        ],
        { stdio: "pipe" },
      );
      return false;
    } catch {
      return true;
    }
  })(),
);

{
  const dir = tmp("roundtrip");
  install(dir, "--ed", "--with", "todo,docs,muse");
  install(dir);
  const m = manifestOf(dir);
  expect(
    "--ed then default: helper file removed",
    !existsSync(join(dir, "mito-inbox-helper.mjs")),
  );
  expect("--ed then default: manifest has no helper", !("helper" in m));
  expect(
    "--ed then default: pulses equal 2.0.1",
    JSON.stringify(m.pulses) === JSON.stringify(publicPulses),
  );
  expect(
    "--ed then default: no add-on text",
    !/tuxedo|Muse|48792|127\.0\.0\.1|ED_ADDONS/.test(read(dir, "mito-home.json")),
  );
  expect("--ed then default: no show_failures default", !("show_failures" in m.state));
  expect("--ed then default: other files kept", existsSync(join(dir, "mito-home.mjs")));
}

const request = (port, text) =>
  new Promise((r) => {
    let out = "";
    const s = createConnection(port, "127.0.0.1", () => s.write(text));
    s.on("data", (d) => (out += d));
    s.on("close", () => r(Number(out.split(" ")[1]) || 0));
    s.on("error", () => r(0));
    setTimeout(() => (s.destroy(), r(0)), 2000);
  });
{
  const dir = tmp("stub");
  install(dir, "--ed", "--with", "todo");
  reset();
  const host = await startHost(dir);
  const { port } = host;
  const get = (path, extra = "", method = "GET", hostHeader = "127.0.0.1:" + port) =>
    request(
      port,
      method +
        " " +
        path +
        " HTTP/1.1\r\nHost: " +
        hostHeader +
        "\r\n" +
        extra +
        "Connection: close\r\n\r\n",
    );
  expect("--with todo: todo route answers", (await get("/todo")) === 200);
  expect("--with todo: document route 404", (await get("/docs")) === 404);
  expect("--with todo: Muse route 404", (await get("/muse")) === 404);
  expect(
    "--with todo: Origin refused",
    (await get("/todo", "Origin: http://x.test\r\n")) === 403,
  );
  expect(
    "--with todo: empty Origin refused",
    (await get("/todo", "Origin: \r\n")) === 403,
  );
  expect(
    "--with todo: other Host refused",
    (await get("/todo", "", "GET", "evil.test")) === 403,
  );
  expect("--with todo: HEAD refused", (await get("/todo", "", "HEAD")) === 405);
  expect("--with todo: OPTIONS refused", (await get("/todo", "", "OPTIONS")) === 405);
  const seen = counters();
  host.stop();
  expect(
    "--with todo: 1 helper process, run as declared with bun",
    host.launched.length === 1 && seen.launches === 0,
  );
  expect("--with todo: 0 document opens", seen.opens === 0);
  expect("--with todo: 0 tuxedo calls from the stub", seen.tuxedo === 0);
  console.log(
    "note stand-in: helper is the U11 stub; U12 replaces it and must keep these routes",
  );
}

const guard = (manifest, bundle) => {
  const dir = tmp("guard");
  const m = join(dir, "mito-home.json");
  const b = join(dir, "mito-home.mjs");
  writeFileSync(m, JSON.stringify(manifest));
  writeFileSync(b, bundle);
  try {
    execFileSync("node", ["scripts/check-public.mjs", "--manifest", m, "--bundle", b], {
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
};
const pub = JSON.parse(read(".", "mito-home.json"));
const withUrl = (url) => ({ ...pub, pulses: [{ id: "x", url }] });
expect("check-public passes the public files", guard(pub, read(".", "mito-home.mjs")));
expect("check-public passes a plain bundle", guard(pub, "export default 1;"));
expect("check-public fails on a helper", !guard({ ...pub, helper: { run: "x" } }, ""));
for (const url of [
  "http://127.0.0.1:1/a",
  "http://localhost:1/a",
  "http://LOCALHOST:1/a",
  "http://[::1]:1/a",
  "http://0.0.0.0:1/a",
  "http://127.1:1/a",
])
  expect("check-public fails on pulse URL " + url, !guard(withUrl(url), ""));
expect(
  "check-public allows a public https pulse URL",
  guard(withUrl("https://example.com/a"), ""),
);
for (const name of ["ED_ADDONS", "ed_addons", "Ed_Other"])
  expect(
    "check-public fails on variable " + name,
    !guard({ ...pub, vars: { ...pub.vars, [name]: { default: "none" } } }, ""),
  );
const hidden = {
  tuxedo: "tuxedo",
  Muse: "Muse",
  48792: "48792",
  ED_ADDONS: "ED_ADDONS",
  "--ed --with": "node scripts/install.mjs --ed --with todo",
  "escaped tuxedo": "tux\\x65do",
  "unicode tuxedo": "\\u0074uxedo",
  "joined Muse": '"Mu" + "se"',
  "joined port": '"487" + "92"',
  "joined ED_ADDONS": '"ED_" + "ADDONS"',
};
for (const [name, literal] of Object.entries(hidden)) {
  const quoted = literal.includes('"') ? literal : '"' + literal + '"';
  expect(
    "check-public fails when the bundle has " + name,
    !guard(pub, "const a = " + quoted + ";"),
  );
}
process.exit(failed ? 1 : 0);
