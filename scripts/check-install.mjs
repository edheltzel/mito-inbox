import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failed = false;
const expect = (label, ok) => {
  console.log((ok ? "ok   " : "FAIL ") + label);
  if (!ok) failed = true;
};
const tmp = (name) => mkdtempSync(join(tmpdir(), "mito-" + name + "-"));
const install = (dir, ...flags) =>
  execFileSync("node", ["scripts/install.mjs", "--dir", dir, ...flags], {
    stdio: "pipe",
  });
const fails = (...flags) => {
  try {
    install(tmp("bad"), ...flags);
    return false;
  } catch {
    return true;
  }
};
const read = (dir, file) => readFileSync(join(dir, file), "utf8");
const manifestOf = (dir) => JSON.parse(read(dir, "mito-home.json"));
const ids = (m) => (m.pulses || []).map((p) => p.id);
const VARS = ["BOARD_NOTES", "RECEIPTS", "RULES"];
const publicPulses = JSON.parse(
  execFileSync("git", ["show", "v2.0.1:mito-home.json"], { encoding: "utf8" }),
).pulses;

for (const [mode, expected] of [
  [[], "off"],
  [["--mito-mode"], "on"],
]) {
  const dir = tmp("install");
  install(dir, ...mode);
  const manifest = manifestOf(dir);
  const name = "install " + (mode[0] || "default");
  expect(name + ": bundle copied", read(dir, "mito-home.mjs") === read(".", "mito-home.mjs"));
  expect(name + ": defaults " + expected, VARS.every((k) => manifest.vars[k].default === expected));
}

const fixture = tmp("watched");
writeFileSync(join(fixture, "plan.md"), "# plan\n");
const bin = tmp("bin");
const calls = join(bin, "calls.log");
writeFileSync(join(bin, "tuxedo"), '#!/bin/sh\necho "$@" >> "' + calls + '"\n');
chmodSync(join(bin, "tuxedo"), 0o755);

const quiet = (label, dir) => {
  const m = manifestOf(dir);
  expect(label + ": no helper declared", !("helper" in m));
  expect(label + ": 0 add-on pulses", ids(m).every((id) => ["git", "sessions", "tabs"].includes(id)));
  expect(label + ": git, sessions, tabs pulses equal 2.0.1", JSON.stringify(m.pulses) === JSON.stringify(publicPulses));
  expect(label + ": no helper file", !existsSync(join(dir, "mito-inbox-helper.mjs")));
  expect(label + ": 0 tuxedo calls", !existsSync(calls));
  expect(label + ": 0 fixture opens", readdirSync(fixture).join() === "plan.md");
  expect(label + ": no add-on text in manifest", !/tuxedo|Muse|48792|127\.0\.0\.1/.test(read(dir, "mito-home.json")));
};

const plain = tmp("plain");
install(plain);
quiet("default", plain);
const mito = tmp("mito");
install(mito, "--mito-mode");
quiet("--mito-mode", mito);
const ed = tmp("ed");
install(ed, "--ed");
quiet("--ed", ed);
expect("--ed: Ed variable lists no add-ons", manifestOf(ed).vars.ED_ADDONS?.default === "none");
expect("--ed: same defaults as default", VARS.every((k) => manifestOf(ed).vars[k].default === "off"));

const request = (port, path, headers = {}) =>
  fetch("http://127.0.0.1:" + port + path, { headers }).then((r) => r.status, () => 0);
const freePort = () =>
  new Promise((resolve) => {
    const s = require_net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
import * as require_net from "node:net";

for (const set of ["todo", "docs", "todo,docs", "todo,docs,muse"]) {
  const dir = tmp("with");
  install(dir, "--ed", "--with", set);
  const m = manifestOf(dir);
  const names = set.split(",");
  const label = "--ed --with " + set;
  expect(label + ": helper declared", m.helper && existsSync(join(dir, "mito-inbox-helper.mjs")));
  expect(label + ": run line is bun, a script beside the manifest, then the names", m.helper?.run === ["bun", "mito-inbox-helper.mjs", ...names].join(" "));
  expect(label + ": helper port and hint like pick-up.json", m.helper?.port === 48792 && typeof m.helper?.hint === "string");
  expect(label + ": add-on pulses map an id", m.pulses.slice(3).every((p) => p.map?.id && p.url.startsWith("http://127.0.0.1:48792/")));
  expect(label + ": run line has no commas", !m.helper?.run?.includes(","));
  const added = ids(m).filter((id) => !["git", "sessions", "tabs"].includes(id));
  expect(label + ": pulses only for named add-ons", added.every((id) => names.includes(id)) && names.filter((n) => n !== "muse").every((n) => added.includes(n)));
  expect(label + ": public pulses kept", JSON.stringify(m.pulses.slice(0, 3)) === JSON.stringify(publicPulses));
  expect(label + ": Ed variable lists the names", m.vars.ED_ADDONS?.default === set);
}
{
  const dir = tmp("with-alone");
  install(dir, "--with", "todo");
  expect("--with alone implies --ed", manifestOf(dir).helper?.run === "bun mito-inbox-helper.mjs todo");
}

expect("unknown add-on stops the install", fails("--ed", "--with", "todo,bogus"));
expect("muse without docs stops the install", fails("--ed", "--with", "muse"));
expect("muse with todo but no docs stops the install", fails("--ed", "--with", "todo,muse"));
expect("empty --with stops the install", fails("--ed", "--with", ""));
expect("failed install writes nothing", (() => {
  const dir = tmp("none");
  try { install(dir, "--ed", "--with", "bogus"); } catch {}
  return readdirSync(dir).length === 0;
})());

{
  const dir = tmp("roundtrip");
  install(dir, "--ed", "--with", "todo,docs,muse");
  install(dir);
  const m = manifestOf(dir);
  expect("--ed then default: helper file removed", !existsSync(join(dir, "mito-inbox-helper.mjs")));
  expect("--ed then default: manifest has no helper", !("helper" in m));
  expect("--ed then default: pulses equal 2.0.1", JSON.stringify(m.pulses) === JSON.stringify(publicPulses));
  expect("--ed then default: no add-on text", !/tuxedo|Muse|48792|127\.0\.0\.1|ED_ADDONS/.test(read(dir, "mito-home.json")));
  expect("--ed then default: other files kept", existsSync(join(dir, "mito-home.mjs")));
}

{
  const dir = tmp("stub");
  install(dir, "--ed", "--with", "todo");
  const port = await freePort();
  const env = { ...process.env, PATH: bin + ":" + process.env.PATH, MITO_HELPER_PORT: String(port) };
  const child = spawn("node", [join(dir, "mito-inbox-helper.mjs"), "todo"], { env, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 600));
  expect("--with todo: todo route answers", (await request(port, "/todo")) === 200);
  expect("--with todo: document route 404", (await request(port, "/docs")) === 404);
  expect("--with todo: Muse route 404", (await request(port, "/muse")) === 404);
  expect("--with todo: Origin refused", (await request(port, "/todo", { Origin: "http://x.test" })) === 403);
  child.kill();
  expect("--with todo: 0 document opens", readdirSync(fixture).join() === "plan.md");
  console.log("note stand-in: helper is the U11 stub; U12 replaces it and must keep these routes");
}

const guard = (manifest, bundle) => {
  const dir = tmp("guard");
  const m = join(dir, "mito-home.json");
  const b = join(dir, "mito-home.mjs");
  writeFileSync(m, JSON.stringify(manifest));
  writeFileSync(b, bundle);
  try {
    execFileSync("node", ["scripts/check-public.mjs", "--manifest", m, "--bundle", b], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
};
const pub = JSON.parse(read(".", "mito-home.json"));
expect("check-public passes the public files", guard(pub, "export default 1;"));
expect("check-public fails on a helper", !guard({ ...pub, helper: { run: "x" } }, ""));
expect("check-public fails on a 127.0.0.1 URL", !guard({ ...pub, pulses: [{ id: "x", url: "http://127.0.0.1:1/a" }] }, ""));
expect("check-public fails on an Ed variable", !guard({ ...pub, vars: { ...pub.vars, ED_ADDONS: { default: "none" } } }, ""));
for (const word of ["tuxedo", "Muse", "48792"])
  expect("check-public fails when the bundle has " + word, !guard(pub, "const a = '" + word + "';"));
process.exit(failed ? 1 : 0);
