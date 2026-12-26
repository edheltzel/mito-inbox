import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { injectSandbox } from "../../addons/ed/mito-inbox-helper.mjs";

const dir = mkdtempSync(join(tmpdir(), "mito-sandbox-"));
export const PASSTHROUGH = join(dir, "sandbox-exec");
writeFileSync(PASSTHROUGH, '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(PASSTHROUGH, 0o755);
injectSandbox(PASSTHROUGH);
process.env.MITO_TEST_PASSTHROUGH = PASSTHROUGH;
process.env.NODE_OPTIONS = [
  process.env.NODE_OPTIONS,
  "--import " + new URL("./inject.mjs", import.meta.url).href,
]
  .filter(Boolean)
  .join(" ");
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
