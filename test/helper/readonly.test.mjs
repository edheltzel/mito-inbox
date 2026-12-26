import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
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
  return { root, home, script, marker, tuxedo };
};

const withSandbox = async (path, run) => {
  const before = process.env.MITO_TUXEDO_SANDBOX;
  process.env.MITO_TUXEDO_SANDBOX = path;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.MITO_TUXEDO_SANDBOX;
    else process.env.MITO_TUXEDO_SANDBOX = before;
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
  rmSync(w.root, { recursive: true, force: true });
});

test("read-only launch: a sandbox that refuses to apply fails closed", async () => {
  const w = room();
  const refuse = w.script(
    "refuse",
    'echo "sandbox-exec: sandbox_apply: Operation not permitted" >&2; exit 71',
  );
  const out = await withSandbox(refuse, () => readRoutes({ home: w.home, tuxedo: w.tuxedo }));
  assert.deepEqual(out, { error: READ_ONLY_FAILED });
  assert.equal(existsSync(w.marker), false);
  rmSync(w.root, { recursive: true, force: true });
});

test("read-only launch: a tuxedo that is missing is still tuxedo not found", async () => {
  const w = room();
  const out = await readRoutes({ home: w.home, tuxedo: join(w.root, "nope") });
  assert.deepEqual(out, { error: "tuxedo not found" });
  rmSync(w.root, { recursive: true, force: true });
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
  rmSync(w.root, { recursive: true, force: true });
});
