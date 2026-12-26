#!/bin/sh
set -e
dir=$(cd "$(dirname "$0")" && pwd)
vendor="$dir/vendor"
(cd "$dir/.." && node scripts/stage-ed.mjs test/out/ed)
if [ -f "$vendor/preact.module.js" ] && [ -f "$vendor/hooks.module.js" ]; then exit 0; fi
mkdir -p "$vendor"
if [ -n "$PREACT_DIR" ]; then
  src="$PREACT_DIR"
else
  tmp=$(mktemp -d)
  (cd "$tmp" && npm pack "preact@${PREACT_VERSION:-10.29.2}" --silent >/dev/null && tar -xzf preact-*.tgz)
  src="$tmp/package"
fi
cp "$src/dist/preact.module.js" "$vendor/preact.module.js"
cp "$src/hooks/dist/hooks.module.js" "$vendor/hooks.module.js"
