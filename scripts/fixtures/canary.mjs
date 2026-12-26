import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

const FILES = ["mito-home.mjs", "mito-home.json"];

export const accountHome = () => userInfo().homedir;

export function snapshot(home) {
  const result = {};
  for (const name of FILES) {
    const file = join(home, ".empryo", "morphs", name);
    result[name] = existsSync(file)
      ? {
          sha: createHash("sha256").update(readFileSync(file)).digest("hex"),
          mtime: statSync(file).mtimeMs,
        }
      : null;
  }
  return result;
}

export function changes(before, after) {
  const found = [];
  for (const name of FILES) {
    const a = before[name];
    const b = after[name];
    if (!a && !b) continue;
    if (!a) found.push(name + ": appeared (sha256 " + b.sha + ")");
    else if (!b) found.push(name + ": was deleted (sha256 was " + a.sha + ")");
    else if (a.sha !== b.sha)
      found.push(
        name +
          ": content changed (sha256 " +
          a.sha +
          " -> " +
          b.sha +
          "), mtime " +
          (a.mtime === b.mtime ? "same" : "changed"),
      );
    else if (a.mtime !== b.mtime)
      found.push(name + ": modification time changed, content identical");
  }
  return found;
}

// SIGKILL cannot be handled in this process; only an outside supervisor could report it.
export function watchCanary(home = accountHome()) {
  const before = snapshot(home);
  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    const found = changes(before, snapshot(home));
    if (!found.length) return;
    console.error(
      "CANARY: the real " +
        join(home, ".empryo", "morphs") +
        " changed while the check ran (an approved outside write also trips this):\n  " +
        found.join("\n  "),
    );
    process.exitCode = 1;
  };
  process.on("exit", report);
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ])
    process.on(signal, () => {
      report();
      process.exit(code);
    });
}
