import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "mito-sandbox-"));
export const PASSTHROUGH = join(dir, "sandbox-exec");
writeFileSync(PASSTHROUGH, '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(PASSTHROUGH, 0o755);
process.env.MITO_TUXEDO_SANDBOX = PASSTHROUGH;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
