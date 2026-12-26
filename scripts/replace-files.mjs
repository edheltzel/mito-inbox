import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function replaceFiles(dir, files) {
  mkdirSync(dir, { recursive: true });
  const scratch = mkdtempSync(join(dir, ".stage-"));
  try {
    for (const [name, data] of files) {
      writeFileSync(join(scratch, name), data, { flag: "wx" });
      renameSync(join(scratch, name), join(dir, name));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
