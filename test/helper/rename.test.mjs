import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTodos, SANDBOX_EXEC } from "../../addons/ed/mito-inbox-helper.mjs";

const tuxedoPath = (() => {
  try {
    return execFileSync("/bin/sh", ["-c", "command -v tuxedo"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();
const live = Boolean(tuxedoPath) && existsSync(SANDBOX_EXEC);
const NOON = Date.UTC(2026, 11, 25, 17, 0, 0);

const room = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mito-rename-")));
  const home = join(root, "home");
  const repo = join(root, "repos", "Demo");
  mkdirSync(home);
  mkdirSync(repo, { recursive: true });
  writeFileSync(
    join(repo, "todo.txt"),
    "2026-12-01 Wait dep:old +demo\n2026-12-01 Plain +demo\n",
  );
  writeFileSync(join(repo, "done.txt"), "x 2026-12-02 2026-12-01 archive +demo id:old\n");
  writeFileSync(
    join(home, "todo.txt"),
    "2026-12-01 Personal one\n2026-11-01 Demo +demo @route todo:" + join(repo, "todo.txt") + "\n",
  );
  const mover = join(root, "sandbox-exec");
  writeFileSync(
    mover,
    '#!/bin/sh\nif [ "$PWD" = "$RENAME_CWD" ] && [ "$5" = "$RENAME_VERB" ]; then mv "$TODO_FILE" "$TODO_FILE.moved"; fi\nexec ' +
      SANDBOX_EXEC +
      ' "$@"\n',
  );
  chmodSync(mover, 0o755);
  return { root, home, repo, mover };
};

const renaming = async (w, cwd, verb) => {
  const keep = ["MITO_TUXEDO_SANDBOX", "RENAME_CWD", "RENAME_VERB"].map((k) => [k, process.env[k]]);
  Object.assign(process.env, {
    MITO_TUXEDO_SANDBOX: w.mover,
    RENAME_CWD: cwd,
    RENAME_VERB: verb,
  });
  try {
    return await readTodos({ home: w.home, tuxedo: tuxedoPath, now: NOON, timeZone: "UTC" });
  } finally {
    for (const [k, v] of keep) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
};

const cases = [
  ["project ls", (w) => [w.repo, "ls"], (w) => join(w.repo, "todo.txt")],
  ["project lsa", (w) => [w.repo, "lsa"], (w) => join(w.repo, "todo.txt")],
  ["HOME ls", (w) => [w.home, "ls"], (w) => join(w.home, "todo.txt")],
  ["HOME lsa", (w) => [w.home, "lsa"], (w) => join(w.home, "todo.txt")],
];

for (const [name, pick, path] of cases)
  test("U12-02: a rename after the last check, at " + name + ", cannot recreate the list", { skip: !live }, async () => {
    const w = room();
    const [cwd, verb] = pick(w);
    const snap = await renaming(w, cwd, verb);
    assert.equal(existsSync(path(w)), false, "the moved path stays absent");
    assert.ok(
      snap.error || snap.routes.some((r) => r.error),
      "an error is reported: " + JSON.stringify(snap.error ?? snap.routes),
    );
    rmSync(w.root, { recursive: true, force: true });
  });

test("U12-02: with no rename the same room reads normally under the sandbox", { skip: !live }, async () => {
  const w = room();
  const snap = await renaming(w, "/nowhere", "none");
  assert.equal(snap.error, undefined);
  assert.equal(snap.routes[0].error, undefined);
  assert.equal(snap.items.find((i) => i.raw.includes("Wait")).status, "ready");
  rmSync(w.root, { recursive: true, force: true });
});

test("read-only launch: real tuxedo returns the same snapshot under the sandbox as without it", { skip: !live }, async () => {
  const w = room();
  const passthrough = join(w.root, "passthrough");
  writeFileSync(passthrough, '#!/bin/sh\nshift 2\nexec "$@"\n');
  chmodSync(passthrough, 0o755);
  const run = (sandbox) => {
    const before = process.env.MITO_TUXEDO_SANDBOX;
    if (sandbox) process.env.MITO_TUXEDO_SANDBOX = sandbox;
    else delete process.env.MITO_TUXEDO_SANDBOX;
    return readTodos({ home: w.home, tuxedo: tuxedoPath, now: NOON, timeZone: "UTC" }).finally(() => {
      if (before === undefined) delete process.env.MITO_TUXEDO_SANDBOX;
      else process.env.MITO_TUXEDO_SANDBOX = before;
    });
  };
  const sandboxed = await run(null);
  const plain = await run(passthrough);
  assert.equal(sandboxed.error, undefined);
  assert.deepEqual(sandboxed, plain);
  assert.equal(sandboxed.total, 3);
  rmSync(w.root, { recursive: true, force: true });
});
