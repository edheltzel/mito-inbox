import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { get as httpGet } from "node:http";
import { pathToFileURL } from "node:url";
import { createConnection, createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { unpack } from "../addons/ed/mito-inbox-helper.mjs";
import { inputsOf } from "./bundle.mjs";
import { install as runInstall } from "./install-core.mjs";
import {
  accountHome,
  changes,
  snapshot as homeSnapshot,
  watchCanary,
} from "./fixtures/canary.mjs";
import { stageEd } from "./stage-ed.mjs";

const REAL_HOME = accountHome();
watchCanary(REAL_HOME);
process.env.HOME = mkdtempSync(join(tmpdir(), "mito-home-dir-"));
const hostEnv = { ...process.env };
delete hostEnv.EMPRYO_TMP;

let failed = false;
const expect = (label, ok) => {
  console.log((ok ? "ok   " : "FAIL ") + label);
  if (!ok) failed = true;
};
const tmp = (name) => mkdtempSync(join(tmpdir(), "mito-" + name + "-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edFrom = tmp("ed-build");
await stageEd(edFrom);
const run = (args, options = {}) =>
  runInstall(args, { env: hostEnv, tty: true, ...options });
const install = (dir, ...flags) => run(["--dir", dir, ...flags], { edSource: edFrom });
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
const baked = (dir) => read(dir, "mito-home.mjs").match(/INSTALLED = "([^"]*)"/)?.[1];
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
const planFile = join(fixture, "plan.md");
writeFileSync(planFile, "# plan\n");
const bin = tmp("bin");
const calls = join(bin, "calls.log");
const probeLog = join(bin, "probe.log");
writeFileSync(
  join(bin, "tuxedo"),
  '#!/bin/sh\n{ echo "$@" >> "' + calls + '"; } 2>/dev/null\necho "[]"\n',
);
chmodSync(join(bin, "tuxedo"), 0o755);
const probe = resolve("scripts/fixtures/probe.mjs");
const loader = resolve("scripts/fixtures/load-bundle.mjs");
const isolated = {
  ...process.env,
  PATH: bin + ":" + process.env.PATH,
  MITO_FIXTURE: fixture,
  PROBE_LOG: probeLog,
};
const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean);
const SENTINEL = new Date("2020-01-01T00:00:00Z");
const arm = () => {
  for (const path of [fixture, planFile])
    utimesSync(path, SENTINEL, statSync(path).mtime);
};
const osRead = () =>
  [fixture, planFile].some((path) => statSync(path).atimeMs > SENTINEL.getTime() + 1000);
const counters = () => ({
  tuxedo: lines(calls).length,
  opens: lines(probeLog).filter((l) => l.startsWith("open ")).length,
  launches: lines(probeLog).filter((l) => l.startsWith("launch ")).length,
  osRead: osRead(),
});
const reset = () => {
  writeFileSync(calls, "");
  writeFileSync(probeLog, "");
  arm();
};
const zero = (seen) =>
  seen.tuxedo === 0 && seen.opens === 0 && seen.launches === 0 && !seen.osRead;
const freePort = () =>
  new Promise((resolvePort) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolvePort(port));
    });
  });
const observed = (file, ...rest) =>
  execFileSync("bun", ["--preload", probe, file, ...rest], {
    env: isolated,
    stdio: "pipe",
  });

const startHost = async (dir) => {
  const manifest = manifestOf(dir);
  const port = await freePort();
  let child = null;
  const launched = [];
  observed(loader, join(dir, "mito-home.mjs"), join(dir, "mito-home.json"));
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
  }
  return { manifest, port, child, launched, stop: () => child?.kill() };
};

const F = "const F = process.env.MITO_FIXTURE;\n";
const variants = {
  "fs.readFileSync named import": [
    'import { readFileSync } from "node:fs";\n' + F + 'readFileSync(F + "/plan.md");',
    "opens",
  ],
  "fs.readFileSync default import": [
    'import fs from "fs";\n' + F + 'fs.readFileSync(F + "/plan.md");',
    "opens",
  ],
  "fs.readdirSync": [
    'import { readdirSync } from "node:fs";\n' + F + "readdirSync(F);",
    "opens",
  ],
  "fs.promises.readFile": [
    'import { promises } from "node:fs";\n' +
      F +
      'await promises.readFile(F + "/plan.md");',
    "opens",
  ],
  "fs/promises readFile": [
    'import { readFile } from "node:fs/promises";\n' +
      F +
      'await readFile(F + "/plan.md");',
    "opens",
  ],
  "Bun.file": [F + 'await Bun.file(F + "/plan.md").text();', "opens"],
  "bun import file": [
    'import { file } from "bun";\n' + F + 'await file(F + "/plan.md").text();',
    "opens",
  ],
  "child_process.execFileSync": [
    'import { execFileSync } from "node:child_process";\n' +
      F +
      'execFileSync("cat", [F + "/plan.md"]);',
    "launches",
  ],
  "child_process.spawnSync": [
    'import { spawnSync } from "node:child_process";\n' +
      F +
      'spawnSync("cat", [F + "/plan.md"]);',
    "launches",
  ],
  "child_process.exec": [
    'import { exec } from "node:child_process";\n' +
      F +
      'await new Promise((r) => exec("cat " + F + "/plan.md", r));',
    "launches",
  ],
  "Bun.spawn": [F + 'await Bun.spawn(["cat", F + "/plan.md"]).exited;', "launches"],
  "Bun.spawnSync": [F + 'Bun.spawnSync(["cat", F + "/plan.md"]);', "launches"],
  "Bun.$": [F + "await Bun.$`cat ${F}/plan.md`.quiet();", "launches"],
  "bun import $": [
    'import { $ } from "bun";\n' + F + "await $`cat ${F}/plan.md`.quiet();",
    "launches",
  ],
  "tuxedo stand-in": [
    'import { execFileSync } from "node:child_process";\nexecFileSync("tuxedo", ["--json", "ls"]);',
    "tuxedo",
  ],
};
for (const [name, [code, kind]] of Object.entries(variants)) {
  const file = join(bin, "variant-" + name.replace(/\W+/g, "-") + ".mjs");
  writeFileSync(file, code + "\n");
  reset();
  observed(file);
  const seen = counters();
  const reads = !["launches", "tuxedo"].includes(kind);
  expect(
    "counters see " + name,
    seen[kind] >= 1 &&
      (kind === "tuxedo" || seen.osRead === (kind === "launches" || reads)),
  );
}
reset();
expect("counters reset to zero", zero(counters()));

{
  const dir = tmp("mutant");
  install(dir, "--ed", "--with", "todo");
  const file = join(dir, "mito-inbox-helper.mjs");
  writeFileSync(
    file,
    'const F = process.env.MITO_FIXTURE;\nawait Bun.file(F + "/plan.md").text();\nBun.spawnSync(["tuxedo", "--json", "ls"]);\n' +
      read(dir, "mito-inbox-helper.mjs"),
  );
  reset();
  const host = await startHost(dir);
  await sleep(200);
  host.stop();
  const seen = counters();
  expect(
    "a helper that reads the fixture with Bun.file and calls tuxedo is caught",
    seen.opens >= 1 && seen.tuxedo >= 1 && seen.launches >= 1 && seen.osRead,
  );
  reset();
}

const quiet = async (label, dir) => {
  reset();
  const host = await startHost(dir);
  await sleep(300);
  const m = host.manifest;
  const seen = counters();
  host.stop();
  expect(
    label + ": installed bundle loaded under observation",
    existsSync(join(dir, "mito-home.mjs")),
  );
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
  expect(label + ": 0 fixture opens", seen.opens === 0 && !seen.osRead);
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
expect("--ed: the installed bundle names no add-ons", baked(ed) === "none");
expect(
  "--ed: no add-on variable a user could override",
  !("ED_ADDONS" in manifestOf(ed).vars),
);
expect("default: the bundle is the public bundle", baked(plain) === undefined);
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

for (const [label, dir] of [
  ["default", plain],
  ["--ed", ed],
]) {
  const control = tmp("render-control");
  const text = read(dir, "mito-home.mjs");
  const mutated = text.replace(
    /(function Home\([^)]*\) \{)/,
    '$1\nBun.file(process.env.MITO_FIXTURE + "/plan.md").text();\n',
  );
  expect(label + ": render control has a Home to mutate", mutated !== text);
  writeFileSync(join(control, "mito-home.mjs"), mutated);
  copyFileSync(join(dir, "mito-home.json"), join(control, "mito-home.json"));
  reset();
  observed(loader, join(control, "mito-home.mjs"), join(control, "mito-home.json"));
  const seen = counters();
  expect(label + ": a read inside render is caught", seen.opens >= 1 && seen.osRead);
  reset();
}
for (const [label, dir] of [
  ["default", plain],
  ["--ed", ed],
]) {
  const control = tmp("effect-control");
  const text = read(dir, "mito-home.mjs");
  const mutated = text.replace(
    /(hooks\.useEffect\(\(\) => \{)/,
    '$1\nBun.file(process.env.MITO_FIXTURE + "/plan.md").text();\n',
  );
  expect(label + ": effect control has an effect to mutate", mutated !== text);
  writeFileSync(join(control, "mito-home.mjs"), mutated);
  copyFileSync(join(dir, "mito-home.json"), join(control, "mito-home.json"));
  reset();
  observed(loader, join(control, "mito-home.mjs"), join(control, "mito-home.json"));
  const seen = counters();
  expect(
    label + ": a read inside a mount effect is caught",
    seen.opens >= 1 && seen.osRead,
  );
  reset();
  const out = observed(
    loader,
    join(dir, "mito-home.mjs"),
    join(dir, "mito-home.json"),
  ).toString();
  {
    const out = observed(loader, join(dir, "mito-home.mjs"), join(dir, "mito-home.json"));
    reset();
    execFileSync(
      "bun",
      [
        "--preload",
        probe,
        loader,
        join(dir, "mito-home.mjs"),
        join(dir, "mito-home.json"),
      ],
      {
        env: { ...isolated, LOAD_CONTROL: "cancellable-read" },
        stdio: "pipe",
      },
    );
    const seen = counters();
    expect(
      label + ": a cancellable async read in a mount effect is caught",
      seen.opens >= 1 && seen.osRead && String(out).length > 0,
    );
    reset();
  }
  expect(
    label + ": the loader ran the mount effects and their cleanups",
    /effects run: [1-9]/.test(out) && counters().opens === 0,
  );
  reset();
}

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
  expect(
    label + ": the muse-open intent is installed only with muse, the public intents stay",
    "muse-open" in m.intents === names.includes("muse") &&
      ["hide", "reply", "compose"].every((k) => k in m.intents) &&
      (!names.includes("muse") ||
        m.intents["muse-open"].call.url === "http://127.0.0.1:48792/muse/open"),
  );
  expect(label + ": the installed bundle names the add-ons", baked(dir) === set);
  expect(label + ": no add-on variable a user could override", !("ED_ADDONS" in m.vars));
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
      run(["--dir", tmp("miss"), "--ed"], {
        edSource: join(tmp("empty"), "nope"),
      });
      return false;
    } catch {
      return true;
    }
  })(),
);
{
  const poison = tmp("poison");
  await stageEd(poison);
  writeFileSync(join(poison, "mito-home.mjs"), "export default 'POISON';\n");
  const dir = tmp("flag");
  try {
    execFileSync(
      "node",
      ["scripts/install.mjs", "--dir", dir, "--ed", "--ed-from", poison],
      { stdio: "pipe", env: hostEnv },
    );
  } catch {}
  expect(
    "the command line has no --ed-from: a staged folder is never used",
    !existsSync(join(dir, "mito-home.mjs")) ||
      !read(dir, "mito-home.mjs").includes("POISON"),
  );
}
for (const crafted of ["victim.txt", "../victim.txt", "mito-home.json", "ABSOLUTE"]) {
  const stage = tmp("crafted");
  await stageEd(stage);
  const base = tmp("crafted-base");
  const dir = join(base, "dest");
  mkdirSync(dir);
  const victims = [join(dir, "victim.txt"), join(base, "victim.txt")];
  for (const victim of victims) writeFileSync(victim, "precious\n");
  const preset = JSON.parse(read(stage, "manifest.json"));
  preset.helper.file = crafted === "ABSOLUTE" ? victims[1] : crafted;
  writeFileSync(join(stage, "manifest.json"), JSON.stringify(preset));
  for (const flags of [["--ed"], ["--ed", "--with", "todo"]]) {
    run(["--dir", dir, ...flags], { edSource: stage });
    const ok =
      victims.every((victim) => readFileSync(victim, "utf8") === "precious\n") &&
      JSON.parse(read(dir, "mito-home.json")).name === "Mito Inbox";
    expect(
      "crafted helper.file " +
        crafted +
        " " +
        flags.join(" ") +
        ": nothing else deleted or overwritten",
      ok,
    );
  }
}
for (const flags of [
  ["--ed", "--with", "todo", "bogus"],
  ["--with", "todo", "--with=docs"],
  ["--with=docs"],
  ["--ed=true"],
  ["--bogus"],
  ["extra"],
  ["--ed", "--dir"],
  ["--mito-mode", "--mito-mode=on"],
]) {
  const dir = tmp("args");
  let stopped = false;
  try {
    run([...(flags.includes("--dir") ? [] : ["--dir", dir]), ...flags], {
      edSource: edFrom,
    });
  } catch {
    stopped = true;
  }
  expect(
    flags.join(" ") + ": stops with nothing written",
    stopped && readdirSync(dir).length === 0,
  );
}
const snapshot = (dir) =>
  readdirSync(dir)
    .sort()
    .map((name) => name + ":" + readFileSync(join(dir, name)).toString("base64"))
    .join("|");
{
  const dir = tmp("reinstall");
  install(dir, "--ed", "--with", "todo");
  const before = snapshot(dir);
  const broken = async (remove, asFolder) => {
    const stage = tmp("broken");
    await stageEd(stage);
    rmSync(join(stage, remove));
    if (asFolder) mkdirSync(join(stage, remove));
    return stage;
  };
  for (const [label, edSource] of [
    ["helper", await broken("mito-inbox-helper.mjs")],
    ["bundle", await broken("mito-home.mjs")],
    ["manifest", await broken("manifest.json")],
    ["helper that is a folder", await broken("mito-inbox-helper.mjs", true)],
  ]) {
    let threw = false;
    try {
      run(["--dir", dir, "--ed", "--with", "todo,docs"], { edSource });
    } catch {
      threw = true;
    }
    expect(
      "reinstall from a stage missing the " + label + " stops and changes nothing",
      threw && snapshot(dir) === before,
    );
  }
  expect(
    "no temporary files are left behind",
    readdirSync(dir).every((name) => !name.endsWith(".tmp")),
  );
}

const faulty = (failAt) => {
  const at = new Set([].concat(failAt));
  let n = 0;
  const wrap =
    (real) =>
    (...args) => {
      n++;
      if (at.has(n))
        throw Object.assign(new Error("injected failure " + n), { code: "EISDIR" });
      return real(...args);
    };
  const io = {
    writeFileSync: wrap(writeFileSync),
    renameSync: wrap(renameSync),
    copyFileSync: wrap(copyFileSync),
    mkdirSync: wrap(mkdirSync),
    mkdtempSync: wrap(mkdtempSync),
    rmSync: (path, ...rest) =>
      String(path).endsWith("mito-inbox-helper.mjs")
        ? wrap(rmSync)(path, ...rest)
        : rmSync(path, ...rest),
  };
  return { io, count: () => n };
};
const vaultMatches = (beforeSnapshot, vault) => {
  const original = new Map(
    beforeSnapshot
      .split("|")
      .filter(Boolean)
      .map((entry) => entry.split(/:(.*)/s).slice(0, 2)),
  );
  return readdirSync(vault).every(
    (name) => original.get(name) === readFileSync(join(vault, name)).toString("base64"),
  );
};
const prepared = (prior) => {
  const base = tmp("rollback");
  const dest = join(base, "dest");
  mkdirSync(dest);
  if (prior) install(dest, ...prior);
  return { base, dest };
};
for (const [name, prior, flags] of [
  ["overwrite every file", ["--ed", "--with", "todo,docs"], ["--ed", "--with", "todo"]],
  ["remove the helper (--ed)", ["--ed", "--with", "todo"], ["--ed"]],
  ["remove the helper (default)", ["--ed", "--with", "todo"], []],
  ["a fresh folder", null, ["--ed", "--with", "todo"]],
]) {
  const counting = faulty(Infinity);
  const first = prepared(prior);
  run(["--dir", first.dest, ...flags], { edSource: edFrom, fs: counting.io });
  const total = counting.count();
  const bad = [];
  for (let at = 1; at <= total; at++) {
    const { base, dest } = prepared(prior);
    const before = snapshot(dest);
    const fault = faulty(at);
    let threw = false;
    try {
      run(["--dir", dest, ...flags], { edSource: edFrom, fs: fault.io });
    } catch (error) {
      threw = /injected failure/.test(error.message);
    }
    if (!threw || snapshot(dest) !== before || readdirSync(base).join() !== "dest")
      bad.push(at);
  }
  expect(
    "a failure injected at each of " +
      total +
      " steps leaves the folder unchanged (" +
      name +
      ")",
    total > 0 && bad.length === 0,
  );
  if (bad.length) console.log("     failed at steps " + bad.join(","));
}
{
  const { base, dest } = prepared(["--ed", "--with", "todo,docs"]);
  const before = snapshot(dest);
  const fault = faulty(Infinity);
  const first = faulty(Infinity);
  let renames = 0;
  const io = {
    ...first.io,
    renameSync: (from, to) => {
      if (++renames === 1)
        throw Object.assign(new Error("injected failure rename"), { code: "EISDIR" });
      return renameSync(from, to);
    },
    rmSync: (path, ...rest) => {
      if (/\.mito-home\.mjs\.[0-9a-f]+\.tmp$/.test(String(path)))
        throw Object.assign(new Error("injected rm failure"), { code: "EBUSY" });
      return rmSync(path, ...rest);
    },
  };
  let message = "";
  try {
    run(["--dir", dest, "--ed", "--with", "todo"], { edSource: edFrom, fs: io });
  } catch (error) {
    message = error.message;
  }
  const leftovers = readdirSync(dest).filter((name) => name.endsWith(".tmp"));
  expect(
    "a failing cleanup step reports the original error",
    /injected failure rename/.test(message),
  );
  expect(
    "a failing cleanup step does not stop the other cleanups",
    leftovers.length === 1 &&
      leftovers[0].startsWith(".mito-home.mjs.") &&
      readdirSync(base).join() === "dest",
  );
  rmSync(join(dest, leftovers[0]), { force: true });
  expect("and the installed files are restored", snapshot(dest) === before);
}
{
  const scenarios = [
    ["overwrite every file", ["--ed", "--with", "todo,docs"], ["--ed", "--with", "todo"]],
    ["remove the helper", ["--ed", "--with", "todo"], ["--ed"]],
  ];
  let exercised = 0;
  const bad = [];
  for (const [name, prior, flags] of scenarios) {
    const counting = faulty(Infinity);
    run(["--dir", prepared(prior).dest, ...flags], {
      edSource: edFrom,
      fs: counting.io,
    });
    const total = counting.count();
    for (let first = 1; first <= total; first++)
      for (let gap = 1; gap <= 8; gap++) {
        const { base, dest } = prepared(prior);
        const before = snapshot(dest);
        const fault = faulty([first, first + gap]);
        let message = "";
        try {
          run(["--dir", dest, ...flags], { edSource: edFrom, fs: fault.io });
        } catch (error) {
          message = error.message;
        }
        const kept = readdirSync(base).filter((entry) =>
          entry.startsWith(".mito-install-"),
        );
        const identical = snapshot(dest) === before;
        const named = kept.length === 1 && message.includes(join(base, kept[0]));
        const vaultHolds = named && vaultMatches(before, join(base, kept[0]));
        if (/rollback failed/.test(message)) exercised++;
        if (
          !message ||
          !(identical
            ? kept.length === 0 || named
            : vaultHolds || (named && /rollback failed/.test(message)))
        )
          bad.push(name + " " + first + "+" + (first + gap));
        else if (!identical && !(named && /rollback failed/.test(message)))
          bad.push(name + " " + first + "+" + (first + gap) + " mixed install, no vault");
      }
  }
  expect(
    "a second failure during rollback keeps the backup vault and names it",
    exercised > 0 && bad.length === 0,
  );
  if (bad.length) console.log("     problems: " + bad.slice(0, 6).join(" | "));
}
{
  const { dest } = prepared(["--ed", "--with", "todo"]);
  const pidTemp = join(dest, "mito-home.mjs.tmp-" + process.pid);
  writeFileSync(pidTemp, "KEEP");
  install(dest, "--ed", "--with", "todo,docs");
  expect(
    "an unrelated mito-home.mjs.tmp-<pid> file survives an install",
    existsSync(pidTemp) && readFileSync(pidTemp, "utf8") === "KEEP",
  );
  const seeded = join(dest, ".mito-home.mjs.fixed.tmp");
  writeFileSync(seeded, "KEEP");
  const before = snapshot(dest);
  let stopped = false;
  try {
    run(["--dir", dest, "--ed", "--with", "todo"], {
      edSource: edFrom,
      fs: { token: () => "fixed" },
    });
  } catch {
    stopped = true;
  }
  expect(
    "a staging name that already exists is never overwritten or removed",
    stopped && snapshot(dest) === before,
  );
}
for (const empty of ["", "   "]) {
  let stopped = false;
  try {
    run(["--dir", empty, "--ed"], { edSource: edFrom });
  } catch {
    stopped = true;
  }
  expect("--dir " + JSON.stringify(empty) + " stops before writing", stopped);
}
{
  const base = tmp("fresh-parent");
  const dest = join(base, "not", "yet");
  const fault = faulty(Infinity);
  let seen = 0;
  const io = {
    ...fault.io,
    renameSync: () => {
      throw new Error("injected failure rename");
    },
  };
  try {
    run(["--dir", dest, "--ed"], { edSource: edFrom, fs: io });
  } catch {
    seen++;
  }
  expect(
    "a failed install into a new folder does not leave the folder it made",
    seen === 1 && !existsSync(dest),
  );
}
{
  const lane = {
    ...hostEnv,
    EMPRYO_TMP: join(tmp("lane"), ".empryo", "tmp", "tabs", "tab-1"),
  };
  const sandbox = join(process.env.HOME, ".empryo", "morphs");
  const laneRun = (args, extra = {}) => {
    try {
      run(args, { edSource: edFrom, env: lane, ...extra });
      return true;
    } catch {
      return false;
    }
  };
  const safe = join(tmp("lane-ok"), ".empryo", "tmp", "u11");
  expect(
    "a lane install with no --dir is refused",
    !laneRun(["--ed"]) && !existsSync(sandbox),
  );
  expect(
    "a lane install with --dir outside .empryo/tmp is refused",
    !laneRun(["--dir", tmp("elsewhere"), "--ed"]),
  );
  expect(
    "a lane install with --dir at the default folder is refused",
    !laneRun(["--dir", sandbox, "--ed"]) && !existsSync(sandbox),
  );
  expect(
    "a lane install with --dir that only mentions .empryo/tmp in a name is refused",
    !laneRun(["--dir", join(tmp("sneaky"), ".empryo-tmp"), "--ed"]),
  );
  expect(
    "a lane install with --dir under .empryo/tmp works",
    laneRun(["--dir", safe, "--ed"]) && existsSync(join(safe, "mito-home.mjs")),
  );
  expect(
    "without a terminal the default folder is refused",
    (() => {
      try {
        run(["--ed"], { edSource: edFrom, env: hostEnv, tty: false });
        return false;
      } catch {
        return !existsSync(sandbox);
      }
    })(),
  );
  expect(
    "without a terminal an explicit --dir still works",
    (() => {
      const dir = tmp("no-tty");
      run(["--dir", dir, "--ed"], { edSource: edFrom, env: hostEnv, tty: false });
      return existsSync(join(dir, "mito-home.mjs"));
    })(),
  );
  {
    const live = join(process.env.HOME, ".empryo", "morphs");
    mkdirSync(live, { recursive: true });
    writeFileSync(join(live, "mito-home.json"), "LIVE");
    const liveBefore = readFileSync(join(live, "mito-home.json"), "utf8");
    const area = join(tmp("symlinks"), ".empryo", "tmp");
    mkdirSync(area, { recursive: true });
    const link = join(area, "to-live");
    symlinkSync(live, link);
    const escape = join(area, "escape");
    symlinkSync(tmp("outside"), escape);
    const alias = join(tmp("alias"), "morphs-alias");
    symlinkSync(live, alias);
    const parentAlias = join(tmp("alias-parent"), "dotempryo");
    symlinkSync(join(process.env.HOME, ".empryo"), parentAlias);
    const refused = (args, extra) =>
      !laneRun(args, extra) &&
      readFileSync(join(live, "mito-home.json"), "utf8") === liveBefore &&
      !existsSync(join(live, "mito-home.mjs"));
    expect(
      "a lane --dir that is a symlink to the live folder is refused",
      refused(["--dir", link, "--ed"]),
    );
    expect(
      "a lane --dir below a symlink that leaves .empryo/tmp is refused",
      refused(["--dir", join(escape, "new"), "--ed"]),
    );
    const plainRun = (args, extra) => {
      try {
        run(args, { edSource: edFrom, env: hostEnv, tty: false, ...extra });
        return true;
      } catch {
        return false;
      }
    };
    expect(
      "without a terminal a symlink alias of the default folder is refused",
      !plainRun(["--dir", alias, "--ed"]) && !existsSync(join(live, "mito-home.mjs")),
    );
    expect(
      "without a terminal a path through a symlinked parent is refused",
      !plainRun(["--dir", join(parentAlias, "morphs"), "--ed"]) &&
        !existsSync(join(live, "mito-home.mjs")),
    );
    expect(
      "a lane with EMPRYO_TMP set but empty is still a lane",
      !laneRun(["--ed"], { env: { ...hostEnv, EMPRYO_TMP: "" } }) &&
        !laneRun(["--dir", tmp("empty-lane"), "--ed"], {
          env: { ...hostEnv, EMPRYO_TMP: "" },
        }),
    );
    rmSync(join(live, "mito-home.json"), { force: true });
  }
  {
    const swapTests = [
      ["after validation", "validated"],
      ["just before a rename", "before-rename:mito-home.json"],
    ];
    for (const [label, step] of swapTests) {
      const area = join(tmp("pin"), ".empryo", "tmp", "u11");
      mkdirSync(area, { recursive: true });
      const dest = join(area, "dest");
      const outside = tmp("pin-outside");
      let message = "";
      let swapped = false;
      try {
        run(["--dir", dest, "--ed"], {
          edSource: edFrom,
          env: lane,
          hooks: {
            at: (name) => {
              if (name !== step || swapped) return;
              swapped = true;
              renameSync(dest, dest + "-moved");
              symlinkSync(outside, dest);
            },
          },
        });
      } catch (error) {
        message = error.message;
      }
      expect(
        "a destination swapped for a symlink " + label + " aborts",
        swapped && /destination changed/.test(message),
      );
      expect(
        "nothing was written through the swapped symlink " + label,
        readdirSync(outside).length === 0,
      );
    }
  }
  {
    const base = tmp("case-home");
    mkdirSync(join(base, ".empryo"), { recursive: true });
    const upper = join(base, ".empryo", "Morphs");
    const insensitive = existsSync(join(base, ".EMPRYO"));
    const refusedUpper = (() => {
      try {
        run(["--dir", upper, "--ed"], {
          edSource: edFrom,
          env: { ...hostEnv, HOME: base },
          tty: false,
        });
        return false;
      } catch {
        return true;
      }
    })();
    console.log(
      "     volume of the temp folder is case-" +
        (insensitive ? "insensitive" : "sensitive"),
    );
    expect(
      "a case alias of the default folder is refused and not created (case-insensitive volumes)",
      insensitive
        ? refusedUpper &&
            !existsSync(join(base, ".empryo", "morphs")) &&
            !existsSync(upper)
        : true,
    );
  }
  run(["--ed"], { edSource: edFrom, env: hostEnv, tty: true });
  expect(
    "from a terminal the default install lands in the sandbox HOME, not the real one",
    existsSync(join(sandbox, "mito-home.mjs")) &&
      sandbox.startsWith(process.env.HOME) &&
      process.env.HOME !== REAL_HOME,
  );
  const cli = (env) => {
    try {
      execFileSync("node", ["scripts/install.mjs", "--ed"], { env, stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  };
  const fresh = tmp("cli-home");
  expect(
    "the command in a lane with no --dir exits with an error",
    !cli({ ...lane, HOME: fresh }) && !existsSync(join(fresh, ".empryo")),
  );
  expect(
    "the command with no terminal and no --dir exits with an error",
    !cli({ ...hostEnv, HOME: fresh }) && !existsSync(join(fresh, ".empryo")),
  );
}
const tree = (root) => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      out.push(path.slice(root.length));
      if (statSync(path).isDirectory()) walk(path);
    }
  };
  walk(root);
  return out.join("\n");
};
for (const [label, existing] of [
  ["a fresh nested destination", []],
  ["a nested destination whose parent already exists and holds a file", ["keep"]],
]) {
  const prepareHome = () => {
    const home = tmp("nested");
    if (existing.length) {
      mkdirSync(join(home, "a"));
      writeFileSync(join(home, "a", "keep"), "mine");
    }
    return home;
  };
  const counting = faulty(Infinity);
  const probeHome = prepareHome();
  run(["--dir", join(probeHome, "a", "b", "c"), "--ed"], {
    edSource: edFrom,
    fs: counting.io,
  });
  const total = counting.count();
  const bad = [];
  for (let at = 1; at <= total; at++) {
    const home = prepareHome();
    const before = tree(home);
    let threw = false;
    try {
      run(["--dir", join(home, "a", "b", "c"), "--ed"], {
        edSource: edFrom,
        fs: faulty(at).io,
      });
    } catch (error) {
      threw = /injected failure/.test(error.message);
    }
    if (!threw || tree(home) !== before) bad.push(at);
  }
  expect(
    "a failure injected at each of " +
      total +
      " steps leaves the whole tree as it was (" +
      label +
      ")",
    total > 0 && bad.length === 0,
  );
  if (bad.length) console.log("     failed at steps " + bad.join(","));
}
{
  const prepareHome = () => {
    const home = realpathSync(tmp("dotdot"));
    mkdirSync(join(home, "a"));
    mkdirSync(join(home, "b", "sub"), { recursive: true });
    symlinkSync(join(home, "b", "sub"), join(home, "a", "link"));
    return home;
  };
  const viaLink = (home) => home + "/a/link/../new";
  const counting = faulty(Infinity);
  const first = prepareHome();
  run(["--dir", viaLink(first), "--ed"], { edSource: edFrom, fs: counting.io });
  expect(
    "an install through link/.. lands where the OS puts it (b/new), not at the lexical a/new",
    existsSync(join(first, "b", "new", "mito-home.mjs")) &&
      !existsSync(join(first, "a", "new")),
  );
  const total = counting.count();
  const bad = [];
  for (let at = 1; at <= total; at++) {
    const home = prepareHome();
    const before = tree(home);
    let threw = false;
    try {
      run(["--dir", viaLink(home), "--ed"], { edSource: edFrom, fs: faulty(at).io });
    } catch (error) {
      threw = /injected failure/.test(error.message);
    }
    if (!threw || tree(home) !== before) bad.push(at);
  }
  expect(
    "a failure injected at each of " +
      total +
      " steps through link/.. leaves the whole tree as it was",
    total > 0 && bad.length === 0,
  );
  if (bad.length) console.log("     failed at steps " + bad.join(","));
}
{
  const home = realpathSync(tmp("notdir"));
  writeFileSync(join(home, "f"), "a file");
  symlinkSync(join(home, "f"), join(home, "fl"));
  mkdirSync(join(home, "d"));
  for (const [label, dir] of [
    ["file/../inbox", home + "/f/../inbox"],
    ["filelink/../inbox", home + "/fl/../inbox"],
    ["an existing file as the destination", home + "/f"],
    ["a path below a file", home + "/f/inbox"],
  ]) {
    const before = tree(home);
    let message = "";
    try {
      run(["--dir", dir, "--ed"], { edSource: edFrom });
    } catch (error) {
      message = error.message;
    }
    expect(
      "--dir " + label + " is refused with a clear message and creates nothing",
      /not a folder/.test(message) && tree(home) === before,
    );
  }
  run(["--dir", home + "/d/../fine", "--ed"], { edSource: edFrom });
  expect(
    "a normal path with .. still works",
    existsSync(join(home, "fine", "mito-home.mjs")),
  );
}
{
  const lane = { ...hostEnv, EMPRYO_TMP: "/x/.empryo/tmp/tabs/t" };
  const area = join(realpathSync(tmp("lane-dotdot")), ".empryo", "tmp", "u");
  mkdirSync(area, { recursive: true });
  const elsewhere = join(realpathSync(tmp("lane-elsewhere")), "x", "y");
  mkdirSync(elsewhere, { recursive: true });
  symlinkSync(elsewhere, join(area, "link"));
  let message = "";
  try {
    run(["--dir", area + "/link/../new", "--ed"], { edSource: edFrom, env: lane });
  } catch (error) {
    message = error.message;
  }
  expect(
    "a lane --dir that leaves .empryo/tmp through link/.. is refused and nothing is created",
    /under \.empryo\/tmp/.test(message) &&
      !existsSync(join(area, "new")) &&
      !existsSync(join(elsewhere, "..", "new")),
  );
}
{
  const dir = tmp("stage-populated");
  writeFileSync(join(dir, "keep.txt"), "unrelated");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "deep.txt"), "also unrelated");
  await stageEd(dir);
  expect(
    "staging into a populated folder keeps its unrelated files",
    read(dir, "keep.txt") === "unrelated" &&
      read(dir, "sub/deep.txt") === "also unrelated" &&
      existsSync(join(dir, "mito-home.mjs")) &&
      existsSync(join(dir, "manifest.json")) &&
      existsSync(join(dir, "mito-inbox-helper.mjs")),
  );
  const victim = tmp("stage-cli");
  writeFileSync(join(victim, "keep.txt"), "unrelated");
  let cliStopped = false;
  try {
    execFileSync("node", ["scripts/stage-ed.mjs", victim], {
      stdio: "pipe",
      env: hostEnv,
    });
  } catch {
    cliStopped = true;
  }
  expect(
    "the staging command takes no arbitrary destination and touches nothing",
    cliStopped && readdirSync(victim).join() === "keep.txt",
  );
  const stage = await import("./stage-ed.mjs");
  const tryOwned = async (name, root) => {
    try {
      await stage.stageOwned(name, { root });
      return "";
    } catch (error) {
      return error.message;
    }
  };
  const repo = realpathSync(tmp("stage-repo"));
  mkdirSync(join(repo, "test", "out"), { recursive: true });
  expect(
    "the owned build output stages into a normal repo folder",
    (await tryOwned("dist", repo)) === "" &&
      existsSync(join(repo, "dist", "ed", "mito-home.mjs")),
  );
  expect(
    "the owned test output stages into a normal repo folder",
    (await tryOwned("test", repo)) === "" &&
      existsSync(join(repo, "test", "out", "ed", "mito-home.mjs")),
  );
  const elsewhere = realpathSync(tmp("stage-outside"));
  const linked = realpathSync(tmp("stage-linked"));
  symlinkSync(elsewhere, join(linked, "dist"));
  mkdirSync(join(linked, "test"));
  const refusedMessage = await tryOwned("dist", linked);
  expect(
    "a dist folder that is a symlink out of the repo is refused and nothing is written",
    /symlink/.test(refusedMessage) && readdirSync(elsewhere).length === 0,
  );
  const linkedOut = realpathSync(tmp("stage-linked2"));
  mkdirSync(join(linkedOut, "test"));
  symlinkSync(elsewhere, join(linkedOut, "test", "out"));
  expect(
    "a test/out folder that is a symlink out of the repo is refused",
    /symlink/.test(await tryOwned("test", linkedOut)) &&
      readdirSync(elsewhere).length === 0,
  );
}
for (const [label, link] of [
  [
    "a dangling link",
    () => symlinkSync("/nonexistent-target-for-check", "mito-home.mjs"),
  ],
  ["a link to a real file", () => symlinkSync("other.txt", "mito-home.mjs")],
]) {
  const dest = tmp("target-link");
  writeFileSync(join(dest, "other.txt"), "real");
  writeFileSync(join(dest, "mito-home.json"), "OLD MANIFEST");
  const cwd = process.cwd();
  process.chdir(dest);
  link();
  process.chdir(cwd);
  const before = readdirSync(dest)
    .sort()
    .map(
      (n) =>
        n +
        ":" +
        (lstatSync(join(dest, n)).isSymbolicLink()
          ? "link>" + readlinkSync(join(dest, n))
          : read(dest, n)),
    )
    .join("|");
  let message = "";
  try {
    run(["--dir", dest, "--ed"], { edSource: edFrom });
  } catch (error) {
    message = error.message;
  }
  const after = readdirSync(dest)
    .sort()
    .map(
      (n) =>
        n +
        ":" +
        (lstatSync(join(dest, n)).isSymbolicLink()
          ? "link>" + readlinkSync(join(dest, n))
          : read(dest, n)),
    )
    .join("|");
  expect(
    "a destination file that is " + label + " is refused and the folder is unchanged",
    /symlink|regular file/.test(message) && before === after,
  );
}
{
  const dest = tmp("helper-link");
  install(dest, "--ed", "--with", "todo");
  rmSync(join(dest, "mito-inbox-helper.mjs"));
  symlinkSync(join(dest, "mito-home.json"), join(dest, "mito-inbox-helper.mjs"));
  let message = "";
  try {
    run(["--dir", dest, "--ed"], { edSource: edFrom });
  } catch (error) {
    message = error.message;
  }
  expect(
    "a helper file that is a symlink is not removed by a plain install",
    /symlink|regular file/.test(message) &&
      lstatSync(join(dest, "mito-inbox-helper.mjs")).isSymbolicLink(),
  );
}
for (const name of ["dist", "test"]) {
  const repo = realpathSync(tmp("stage-links"));
  const outputs =
    name === "dist" ? join(repo, "dist", "ed") : join(repo, "test", "out", "ed");
  mkdirSync(outputs, { recursive: true });
  const outside = realpathSync(tmp("stage-sentinel"));
  const soft = join(outside, "soft.txt");
  const hard = join(outside, "hard.txt");
  writeFileSync(soft, "SOFT SENTINEL");
  writeFileSync(hard, "HARD SENTINEL");
  symlinkSync(soft, join(outputs, "mito-home.mjs"));
  linkSync(hard, join(outputs, "manifest.json"));
  const stage = await import("./stage-ed.mjs");
  let message = "";
  try {
    await stage.stageOwned(name, { root: repo });
  } catch (error) {
    message = error.message;
  }
  const info = (file) => lstatSync(join(outputs, file));
  expect(
    "staging " +
      name +
      " over a symlinked and a hard-linked output keeps the other files' bytes",
    message === "" &&
      readFileSync(soft, "utf8") === "SOFT SENTINEL" &&
      readFileSync(hard, "utf8") === "HARD SENTINEL",
  );
  expect(
    "the " + name + " outputs end up as regular files with the new content",
    info("mito-home.mjs").isFile() &&
      !info("mito-home.mjs").isSymbolicLink() &&
      info("manifest.json").isFile() &&
      info("manifest.json").nlink === 1 &&
      read(outputs, "mito-home.mjs").startsWith(
        await (await import("./bundle.mjs")).bundle({ ed: true }),
      ) &&
      JSON.parse(read(outputs, "manifest.json")).helper.runner === "bun",
  );
  expect(
    "no staging folder is left in the " + name + " output",
    readdirSync(outputs).every((n) => !n.startsWith(".stage-")),
  );
}
{
  const home = realpathSync(tmp("two-links"));
  mkdirSync(join(home, "a", "inbox"), { recursive: true });
  writeFileSync(join(home, "a", "inbox", "keep.txt"), "a/inbox is not the target");
  mkdirSync(join(home, "b", "sub"), { recursive: true });
  mkdirSync(join(home, "b", "inbox"));
  symlinkSync("../b/sub", join(home, "a", "jump"));
  symlinkSync("jump/../inbox", join(home, "a", "pick"));
  const aBefore = tree(join(home, "a", "inbox"));
  run(["--dir", join(home, "a", "pick"), "--ed"], { edSource: edFrom });
  expect(
    "a link whose target text contains jump/../inbox is walked as the OS does: only b/inbox changes",
    existsSync(join(home, "b", "inbox", "mito-home.mjs")) &&
      tree(join(home, "a", "inbox")) === aBefore &&
      !existsSync(join(home, "a", "inbox", "mito-home.mjs")),
  );
}
const deep = (root) => {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const info = lstatSync(path);
      out.push(
        path.slice(root.length) +
          (info.isDirectory() ? "/" : ":" + readFileSync(path).toString("base64")),
      );
      if (info.isDirectory()) walk(path);
    }
  };
  walk(root);
  return out.join("|");
};
{
  const { replaceFiles } = await import("./replace-files.mjs");
  const files = () => [
    ["mito-home.mjs", "NEW BUNDLE"],
    ["manifest.json", "NEW MANIFEST"],
    ["mito-inbox-helper.mjs", "NEW HELPER"],
  ];
  const oldSet = () => {
    const dir = tmp("replace-old");
    writeFileSync(join(dir, "mito-home.mjs"), "OLD BUNDLE");
    writeFileSync(join(dir, "manifest.json"), "OLD MANIFEST");
    writeFileSync(join(dir, "mito-inbox-helper.mjs"), "OLD HELPER");
    return dir;
  };
  const counting = faulty(Infinity);
  replaceFiles(oldSet(), files(), counting.io);
  const total = counting.count();
  const bad = [];
  for (let at = 1; at <= total; at++) {
    const dir = oldSet();
    const before = deep(dir);
    let message = "";
    try {
      replaceFiles(dir, files(), faulty(at).io);
    } catch (error) {
      message = error.message;
    }
    if (!/injected failure/.test(message) || deep(dir) !== before) bad.push(at);
  }
  expect(
    "a failure injected at each of " +
      total +
      " steps leaves the old output set byte-identical",
    total > 0 && bad.length === 0,
  );
  if (bad.length) console.log("     failed at steps " + bad.join(","));
  const blocked = oldSet();
  rmSync(join(blocked, "manifest.json"));
  mkdirSync(join(blocked, "manifest.json"));
  writeFileSync(join(blocked, "manifest.json", "inside.txt"), "x");
  const blockedBefore = deep(blocked);
  let blockedMessage = "";
  try {
    replaceFiles(blocked, files());
  } catch (error) {
    blockedMessage = error.message;
  }
  expect(
    "a folder where an output file belongs stops the staging and leaves the old set untouched",
    blockedMessage !== "" && deep(blocked) === blockedBefore,
  );
  const double = oldSet();
  const doubleBefore = deep(double);
  let count = 0;
  const failing = {
    renameSync: (from, to) => {
      count++;
      if (count === 4 || count === 6) throw new Error("injected failure rename " + count);
      return renameSync(from, to);
    },
  };
  let doubleMessage = "";
  try {
    replaceFiles(double, files(), failing);
  } catch (error) {
    doubleMessage = error.message;
  }
  const scratchLeft = readdirSync(double).filter((n) => n.startsWith(".stage-"));
  expect(
    "when restoring also fails, the originals are kept in a named folder",
    /restore failed/.test(doubleMessage) &&
      scratchLeft.length === 1 &&
      doubleMessage.includes(join(double, scratchLeft[0])) &&
      doubleBefore !== deep(double),
  );
}
{
  const first = tmp("build-a");
  const second = tmp("build-b");
  await stageEd(first);
  await new Promise((r) => setTimeout(r, 5));
  writeFileSync(
    join(first, "mito-inbox-helper.mjs"),
    read(first, "mito-inbox-helper.mjs"),
  );
  await stageEd(second);
  const marker = (file) =>
    read(file[0], file[1]).match(/mito-ed-build: ([0-9a-f]+)/)?.[1];
  expect(
    "stageEd writes the same build id into the bundle, the manifest and the helper",
    marker([first, "mito-home.mjs"]) &&
      marker([first, "mito-home.mjs"]) === marker([first, "mito-inbox-helper.mjs"]) &&
      marker([first, "mito-home.mjs"]) === JSON.parse(read(first, "manifest.json")).build,
  );
  const mixed = tmp("build-mixed");
  for (const file of ["mito-home.mjs", "manifest.json"])
    copyFileSync(join(first, file), join(mixed, file));
  writeFileSync(
    join(mixed, "mito-inbox-helper.mjs"),
    read(second, "mito-inbox-helper.mjs").replace(
      /mito-ed-build: [0-9a-f]+/,
      "mito-ed-build: 0123456789abcdef",
    ),
  );
  const target = tmp("mixed-target");
  let message = "";
  try {
    run(["--dir", target, "--ed", "--with", "todo"], { edSource: mixed });
  } catch (error) {
    message = error.message;
  }
  expect(
    "an install from a mixed set (bundle and manifest from one build, helper from another) is refused",
    /same build/.test(message) && readdirSync(target).length === 0,
  );
  const mixedManifest = tmp("build-mixed2");
  for (const file of ["mito-home.mjs", "mito-inbox-helper.mjs"])
    copyFileSync(join(first, file), join(mixedManifest, file));
  writeFileSync(
    join(mixedManifest, "manifest.json"),
    JSON.stringify({
      ...JSON.parse(read(first, "manifest.json")),
      build: "fedcba9876543210",
    }),
  );
  let message2 = "";
  try {
    run(["--dir", tmp("mixed-target2"), "--ed"], { edSource: mixedManifest });
  } catch (error) {
    message2 = error.message;
  }
  expect(
    "an install whose manifest is from another build is refused even with no add-ons",
    /same build/.test(message2),
  );
  const whole = tmp("whole-target");
  run(["--dir", whole, "--ed", "--with", "todo"], { edSource: first });
  expect(
    "a set from one build installs",
    existsSync(join(whole, "mito-inbox-helper.mjs")),
  );
}
{
  const stage = tmp("single-read");
  await stageEd(stage);
  const helperBytes = readFileSync(join(stage, "mito-inbox-helper.mjs"), "utf8");
  const target = tmp("single-read-target");
  let swapped = false;
  let message = "";
  try {
    run(["--dir", target, "--ed", "--with", "todo"], {
      edSource: stage,
      hooks: {
        at: (step) => {
          if (step !== "sources-checked" || swapped) return;
          swapped = true;
          writeFileSync(
            join(stage, "mito-inbox-helper.mjs"),
            "// a different build swapped in\n// mito-ed-build: 0123456789abcdef\n",
          );
        },
      },
    });
  } catch (error) {
    message = error.message;
  }
  const installed = existsSync(join(target, "mito-inbox-helper.mjs"))
    ? read(target, "mito-inbox-helper.mjs")
    : null;
  expect(
    "a helper swapped in after the build check is never installed: the validated bytes go in, or the install stops",
    swapped && (installed === helperBytes || (installed === null && message !== "")),
  );
}
{
  const { replaceFiles } = await import("./replace-files.mjs");
  const files = () => [
    ["mito-home.mjs", "NEW BUNDLE"],
    ["manifest.json", "NEW MANIFEST"],
  ];
  const seed = () => {
    const dir = tmp("cleanup-report");
    writeFileSync(join(dir, "mito-home.mjs"), "OLD BUNDLE");
    writeFileSync(join(dir, "manifest.json"), "OLD MANIFEST");
    return dir;
  };
  const scratchBroken = (path, options) =>
    /\.stage-[^/]*$/.test(String(path)) && options?.recursive;
  const failingScratch = {
    rmSync: (path, options) => {
      if (scratchBroken(path, options))
        throw Object.assign(new Error("injected EIO"), { code: "EIO" });
      return rmSync(path, options);
    },
  };
  const ok = seed();
  let okMessage = "";
  try {
    replaceFiles(ok, files(), failingScratch);
  } catch (error) {
    okMessage = error.message;
  }
  const leftOk = readdirSync(ok).filter((n) => n.startsWith(".stage-"));
  expect(
    "a scratch folder that cannot be removed after a good staging is reported with its path",
    /staged OK but could not remove/.test(okMessage) &&
      leftOk.length === 1 &&
      okMessage.includes(join(ok, leftOk[0])) &&
      read(ok, "mito-home.mjs") === "NEW BUNDLE",
  );
  const rolled = seed();
  let renames = 0;
  let rolledMessage = "";
  try {
    replaceFiles(rolled, files(), {
      ...failingScratch,
      renameSync: (from, to) => {
        if (++renames === 3) throw new Error("injected failure rename");
        return renameSync(from, to);
      },
    });
  } catch (error) {
    rolledMessage = error.message;
  }
  const leftRolled = readdirSync(rolled).filter((n) => n.startsWith(".stage-"));
  expect(
    "after a successful rollback a scratch folder that cannot be removed is still reported with the original error",
    /injected failure rename/.test(rolledMessage) &&
      /could not remove/.test(rolledMessage) &&
      leftRolled.length === 1 &&
      rolledMessage.includes(join(rolled, leftRolled[0])) &&
      read(rolled, "mito-home.mjs") === "OLD BUNDLE" &&
      read(rolled, "manifest.json") === "OLD MANIFEST",
  );
}
for (const names of ["todo,docs", "todo,docs,muse"]) {
  const dir = tmp("ed-mito-with");
  install(dir, "--ed", "--mito-mode", "--with", names);
  const m = manifestOf(dir);
  const label = "--ed --mito-mode --with " + names;
  const list = names.split(",");
  const added = ids(m).filter((id) => !["git", "sessions", "tabs"].includes(id));
  expect(
    label + ": Mito mode on and the agent name Mito",
    VARS.every((k) => m.vars[k].default === "on") && m.vars.AGENT_NAME.default === "Mito",
  );
  expect(
    label + ": helper declared with the names as plain arguments",
    m.helper?.run === "bun mito-inbox-helper.mjs " + list.join(" "),
  );
  expect(
    label + ": only the todo and docs pulses are added",
    JSON.stringify(added) === JSON.stringify(["todo", "docs"]) &&
      JSON.stringify(m.pulses.slice(0, 3)) === JSON.stringify(publicPulses),
  );
  expect(label + ": show_failures on", m.state.show_failures === true);
  const build = (text) => text.match(/\/\/ mito-ed-build: ([0-9a-f]+)\s*$/)?.[1];
  expect(
    label + ": the build ids in the installed bundle and helper match the staged build",
    build(read(dir, "mito-home.mjs")) &&
      build(read(dir, "mito-home.mjs")) === build(read(dir, "mito-inbox-helper.mjs")) &&
      build(read(dir, "mito-home.mjs")) ===
        JSON.parse(read(edFrom, "manifest.json")).build,
  );
  expect(label + ": Settings is baked with the names", baked(dir) === names);
}
{
  const dir = tmp("ed-mito-bare");
  install(dir, "--ed", "--mito-mode");
  const m = manifestOf(dir);
  expect(
    "--ed --mito-mode: Mito vars on, no helper, no add-on pulses, nothing baked",
    VARS.every((k) => m.vars[k].default === "on") &&
      m.vars.AGENT_NAME.default === "Mito" &&
      !("helper" in m) &&
      JSON.stringify(m.pulses) === JSON.stringify(publicPulses) &&
      baked(dir) === "none" &&
      !existsSync(join(dir, "mito-inbox-helper.mjs")) &&
      m.state.show_failures === true,
  );
}
{
  const mitoBaked = (dir) =>
    read(dir, "mito-home.mjs").match(/MITO_MODE = "([a-z@A-Z_]*)"/)?.[1];
  const withMito = tmp("bake-mito");
  install(withMito, "--ed", "--mito-mode", "--with", "todo");
  const without = tmp("bake-no-mito");
  install(without, "--ed", "--with", "todo");
  const publicMito = tmp("bake-public-mito");
  install(publicMito, "--mito-mode");
  expect(
    "an install with --mito-mode bakes that fact into the Ed bundle, and one without it bakes the opposite",
    mitoBaked(withMito) === "on" && mitoBaked(without) === "off",
  );
  expect(
    "no marker is left in an installed bundle",
    ![withMito, without, publicMito].some((d) =>
      /@@MITO_ED_/.test(read(d, "mito-home.mjs")),
    ),
  );
}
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
  writeFileSync(join(isolated.HOME, "todo.txt"), "");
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
  let snapshot = null;
  try {
    snapshot = unpack(
      JSON.parse(
        await new Promise((resolveBody, rejectBody) =>
          httpGet({ host: "127.0.0.1", port, path: "/todo?refresh=1" }, (res) => {
            let out = "";
            res.on("data", (d) => (out += d));
            res.on("end", () => resolveBody(out));
          }).on("error", rejectBody),
        ),
      ),
    );
  } catch {}
  const seen = counters();
  host.stop();
  expect(
    "--with todo: 1 helper process, run as declared with bun",
    host.launched.length === 1,
  );
  expect("--with todo: 0 document opens", seen.opens === 0 && !seen.osRead);
  expect(
    "--with todo: the helper reads tuxedo through the real write-denied sandbox",
    snapshot?.error === undefined &&
      snapshot?.total === 0 &&
      lines(probeLog).some(
        (l) => l.startsWith("launch ") && l.includes("/usr/bin/sandbox-exec"),
      ),
  );
}
{
  const dir = tmp("pinned");
  install(dir, "--ed", "--with", "todo");
  const home = tmp("pinned-home");
  writeFileSync(join(home, "todo.txt"), "");
  const planted = tmp("pinned-bin");
  const marker = join(planted, "marker");
  writeFileSync(
    join(planted, "tuxedo"),
    '#!/bin/sh\necho x > "' + marker + '"\necho "[]"\n',
  );
  chmodSync(join(planted, "tuxedo"), 0o755);
  const pass = join(planted, "pass-through");
  writeFileSync(pass, '#!/bin/sh\nshift 2\nexec "$@"\n');
  chmodSync(pass, 0o755);
  const run = (extra) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'import { readTodos } from ' +
            JSON.stringify(pathToFileURL(join(dir, "mito-inbox-helper.mjs")).href) +
            '; const s = await readTodos({ home: process.env.HOME }); console.log(JSON.stringify({ error: s.error ?? null, total: s.total ?? null }));',
        ],
        {
          env: { PATH: planted + ":" + process.env.PATH, HOME: home, ...extra },
          encoding: "utf8",
        },
      ),
    );
  const plain = run({});
  expect(
    "--with todo: the installed helper reads the planted tuxedo and cannot write",
    plain.error === null && plain.total === 0 && !existsSync(marker),
  );
  const forced = run({ MITO_TUXEDO_SANDBOX: pass });
  expect(
    "--with todo: an inherited MITO_TUXEDO_SANDBOX pass-through changes nothing",
    forced.error === null && forced.total === 0 && !existsSync(marker),
  );
}

const guard = (manifest, bundle, inputs) => {
  const dir = tmp("guard");
  const m = join(dir, "mito-home.json");
  const b = join(dir, "mito-home.mjs");
  writeFileSync(m, JSON.stringify(manifest));
  writeFileSync(b, bundle);
  const i = join(dir, "inputs.json");
  if (inputs) writeFileSync(i, JSON.stringify(inputs));
  try {
    execFileSync(
      "node",
      [
        "scripts/check-public.mjs",
        "--manifest",
        m,
        "--bundle",
        b,
        ...(inputs ? ["--inputs", i] : []),
      ],
      { stdio: "pipe" },
    );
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
  "http://localhost.:1/a",
  "http://LOCALHOST.:1/a",
  "http://127.0.0.1.:1/a",
])
  expect("check-public fails on pulse URL " + url, !guard(withUrl(url), ""));
expect(
  "check-public allows a public https pulse URL",
  guard(withUrl("https://example.com/a"), ""),
);
expect(
  "check-public fails when the public manifest has a build field",
  !guard({ ...pub, build: "518839f322f525ca" }, ""),
);
expect(
  "check-public fails when the public bundle has the Ed build marker",
  !guard(pub, "export default 1;\n// mito-ed-build: 518839f322f525ca\n"),
);
expect(
  "check-public fails on a URL it cannot parse",
  !guard(withUrl("http://[::1/a"), ""),
);
for (const name of ["ED_ADDONS", "ed_addons", "Ed_Other"])
  expect(
    "check-public fails on variable " + name,
    !guard({ ...pub, vars: { ...pub.vars, [name]: { default: "none" } } }, ""),
  );
const hidden = {
  "mito-mode marker": "@@MITO_ED_MITO_MODE@@",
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
const publicInputs = await inputsOf({ ed: false });
const edInputs = await inputsOf({ ed: true });
expect(
  "the public build resolves src/ed-off.mjs",
  publicInputs.includes("src/ed-off.mjs"),
);
expect(
  "the public build has no input from src/ed.mjs or addons/",
  !publicInputs.some((f) => f === "src/ed.mjs" || f.startsWith("addons/")),
);
expect("check-public passes the real public inputs", guard(pub, "", publicInputs));
expect(
  "check-public fails when src/ed.mjs is an input",
  !guard(pub, "", [...publicInputs, "src/ed.mjs"]),
);
expect(
  "check-public fails when an addons/ file is an input",
  !guard(pub, "", [...publicInputs, "addons/ed/mito-inbox-helper.mjs"]),
);
expect(
  "check-public fails when src/ed-off.mjs is not an input",
  !guard(
    pub,
    "",
    publicInputs.filter((f) => f !== "src/ed-off.mjs"),
  ),
);
expect("check-public fails on the Ed build's inputs", !guard(pub, "", edInputs));
{
  rmSync("test/out/ed", { recursive: true, force: true });
  execFileSync("sh", ["test/setup.sh"], { stdio: "pipe" });
  expect(
    "test setup stages the current Ed bundle for C06",
    existsSync("test/out/ed/mito-home.mjs") &&
      read("test/out/ed", "mito-home.mjs").startsWith(
        await (await import("./bundle.mjs")).bundle({ ed: true }),
      ),
  );
}
{
  const home = tmp("canary-home");
  mkdirSync(join(home, ".empryo", "morphs"), { recursive: true });
  const file = join(home, ".empryo", "morphs", "mito-home.mjs");
  writeFileSync(file, "one");
  const base = homeSnapshot(home);
  writeFileSync(file, "two");
  const content = changes(base, homeSnapshot(home));
  expect(
    "the canary names the file and says the content changed",
    content.length === 1 &&
      /mito-home\.mjs: content changed \(sha256 .* -> /.test(content[0]),
  );
  const same = homeSnapshot(home);
  utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1));
  const mtimeOnly = changes(same, homeSnapshot(home));
  expect(
    "the canary says when only the modification time changed",
    mtimeOnly.length === 1 &&
      /modification time changed, content identical/.test(mtimeOnly[0]),
  );
  rmSync(file);
  expect(
    "the canary says when a file was deleted",
    /was deleted/.test(changes(same, homeSnapshot(home))[0] || ""),
  );
  expect(
    "the canary finds the account home even when HOME is overridden",
    execFileSync(
      "node",
      [
        "--input-type=module",
        "-e",
        'import { accountHome } from "./scripts/fixtures/canary.mjs"; console.log(accountHome())',
      ],
      { env: { ...hostEnv, HOME: "/tmp/not-the-home" } },
    )
      .toString()
      .trim() === userInfo().homedir,
  );
  const fake = tmp("canary-fake");
  mkdirSync(join(fake, ".empryo", "morphs"), { recursive: true });
  writeFileSync(join(fake, ".empryo", "morphs", "mito-home.json"), "{}");
  let result = { status: 0, stderr: "" };
  try {
    execFileSync(
      "node",
      [
        "--input-type=module",
        "-e",
        `import { watchCanary } from "./scripts/fixtures/canary.mjs"; import { writeFileSync } from "node:fs"; watchCanary(${JSON.stringify(fake)}); writeFileSync(${JSON.stringify(join(fake, ".empryo", "morphs", "mito-home.json"))}, "changed"); throw new Error("boom");`,
      ],
      { stdio: "pipe" },
    );
  } catch (error) {
    result = error;
  }
  expect(
    "an uncaught exception still runs the canary comparison",
    result.status !== 0 &&
      /boom/.test(String(result.stderr)) &&
      /mito-home\.json: content changed/.test(String(result.stderr)),
  );
}
{
  const fake = tmp("canary-signal");
  mkdirSync(join(fake, ".empryo", "morphs"), { recursive: true });
  const watched = join(fake, ".empryo", "morphs", "mito-home.mjs");
  writeFileSync(watched, "one");
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    writeFileSync(watched, "one");
    const child = spawn(
      "node",
      [
        "--input-type=module",
        "-e",
        `import { watchCanary } from "./scripts/fixtures/canary.mjs"; import { writeFileSync } from "node:fs"; watchCanary(${JSON.stringify(fake)}); writeFileSync(${JSON.stringify(watched)}, "two"); console.log("ready"); setInterval(() => {}, 1000);`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      if (out.includes("ready")) child.kill(signal);
    });
    child.stderr.on("data", (d) => (err += d));
    const [status] = await once(child, "exit");
    expect(
      signal + " still prints the canary report and exits " + code,
      status === code &&
        /mito-home\.mjs: content changed/.test(err) &&
        err.split("CANARY:").length === 2,
    );
  }
}
process.exit(failed ? 1 : 0);
