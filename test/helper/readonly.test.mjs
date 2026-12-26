import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  injectSandbox,
  readRoutes,
  READ_ONLY_FAILED,
  SANDBOX_EXEC,
} from "../../addons/ed/mito-inbox-helper.mjs";

const room = () => {
  const root = mkdtempSync(join(tmpdir(), "mito-readonly-"));
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, "todo.txt"), "2026-12-01 plain task\n");
  const script = (name, body) => {
    const file = join(root, name);
    writeFileSync(file, "#!/bin/sh\n" + body + "\n");
    chmodSync(file, 0o755);
    return file;
  };
  const marker = join(root, "ran");
  const tuxedo = script("tuxedo", 'echo ran > "' + marker + '"; echo "[]"');
  return { root, home, script, marker, tuxedo, done: () => rmSync(root, { recursive: true, force: true }) };
};

const withSandbox = async (path, run) => {
  injectSandbox(path);
  try {
    return await run();
  } finally {
    injectSandbox(null);
  }
};

const real = existsSync(SANDBOX_EXEC);

test("read-only launch: a missing sandbox-exec fails closed, tuxedo never runs", async () => {
  const w = room();
  const out = await withSandbox(join(w.root, "no-such-sandbox"), () =>
    readRoutes({ home: w.home, tuxedo: w.tuxedo }),
  );
  assert.deepEqual(out, { error: READ_ONLY_FAILED });
  assert.equal(READ_ONLY_FAILED, "can't run tuxedo read-only");
  assert.equal(existsSync(w.marker), false);
  w.done();
});

for (const [name, body] of [
  ["a sandbox that says why and exits 71", 'echo "sandbox-exec: sandbox_apply: refused" >&2; exit 71'],
  ["a sandbox that exits 71 in silence", "exit 71"],
  ["a sandbox that says refused and exits 71", 'echo refused; exit 71'],
  ["a launcher that never enters the sandbox but answers", 'echo "[]"'],
])
  test("read-only launch: " + name + " fails closed", async () => {
    const w = room();
    const fake = w.script("fake-sandbox", body);
    const out = await withSandbox(fake, () => readRoutes({ home: w.home, tuxedo: w.tuxedo }));
    assert.deepEqual(out, { error: READ_ONLY_FAILED });
    assert.equal(existsSync(w.marker), false);
    w.done();
  });

test("read-only launch: a tuxedo that is missing is still tuxedo not found", async () => {
  const w = room();
  const out = await readRoutes({ home: w.home, tuxedo: join(w.root, "nope") });
  assert.deepEqual(out, { error: "tuxedo not found" });
  w.done();
});

test("read-only launch: the real sandbox lets tuxedo read and denies any write", { skip: !real }, async () => {
  const w = room();
  const writer = w.script("writer", 'echo "[]"; : > "$(dirname "$TODO_FILE")/created.txt"');
  const out = await readRoutes({ home: w.home, tuxedo: writer });
  assert.deepEqual(out, { error: "tuxedo failed" });
  assert.equal(existsSync(join(w.home, "created.txt")), false);
  const ok = await readRoutes({ home: w.home, tuxedo: w.tuxedo });
  assert.equal(ok.error, undefined);
  assert.equal(existsSync(w.marker), false, "the stand-in cannot even log under write denial");
  w.done();
});

for (const [name, body] of [
  ["exit 1", "exit 1"],
  ["exit 71 in silence", "exit 71"],
  ["exit 71 with sandbox-like words", 'echo "failed to read sandbox-exec: invalid format" >&2; exit 71'],
  ["exit 71 after sandbox_apply words", 'echo "sandbox_apply: refused" >&2; exit 71'],
])
  test("read-only launch: a child that fails with " + name + " stays tuxedo failed", { skip: !real }, async () => {
    const w = room();
    const child = w.script("child", body);
    assert.deepEqual(await readRoutes({ home: w.home, tuxedo: child }), { error: "tuxedo failed" });
    w.done();
  });

test("read-only launch: an environment pass-through does not unsandbox the installed launcher", { skip: !real }, async () => {
  const w = room();
  const pass = w.script("pass", 'shift 2; exec "$@"');
  const fixture = join(w.root, "fixture");
  mkdirSync(fixture);
  const planted = join(fixture, "tuxedo");
  writeFileSync(planted, '#!/bin/sh\necho x > "' + w.marker + '"\necho "[]"\n');
  chmodSync(planted, 0o755);
  const keep = [process.env.PATH, process.env.MITO_TUXEDO_SANDBOX];
  process.env.PATH = fixture + ":" + process.env.PATH;
  process.env.MITO_TUXEDO_SANDBOX = pass;
  try {
    const out = await readRoutes({ home: w.home });
    assert.equal(out.error, undefined);
  } finally {
    process.env.PATH = keep[0];
    if (keep[1] === undefined) delete process.env.MITO_TUXEDO_SANDBOX;
    else process.env.MITO_TUXEDO_SANDBOX = keep[1];
  }
  assert.equal(existsSync(w.marker), false, "the marker would exist if the override were honoured");
  w.done();
});
