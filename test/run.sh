#!/bin/sh
set -e
dir=$(cd "$(dirname "$0")" && pwd)
sh "$dir/setup.sh"
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
mkdir -p "$dir/out"
git -C "$dir" show v2.0.1:mito-home.mjs > "$dir/out/base-2.0.1.mjs" 2>/dev/null || true
page=suite.html
query=${1:+?s=$1}
if [ "$1" = "clean" ]; then
  page=clean.html
  query=
fi
profile=$(mktemp -d)
"$chrome" --headless --user-data-dir="$profile" --allow-file-access-from-files --virtual-time-budget=240000 --window-size=1300,900 --dump-dom "file://$dir/$page$query" 2>/dev/null > "$dir/out/dom.html"
rm -rf "$profile"
node "$dir/report.mjs" "$dir/out/dom.html"
