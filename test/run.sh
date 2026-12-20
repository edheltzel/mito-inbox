#!/bin/sh
set -e
dir=$(cd "$(dirname "$0")" && pwd)
sh "$dir/setup.sh"
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
mkdir -p "$dir/out"
page=suite.html
query=${1:+?s=$1}
if [ "$1" = "clean" ]; then
  page=clean.html
  query=
fi
"$chrome" --headless --allow-file-access-from-files --virtual-time-budget=120000 --window-size=1300,900 --dump-dom "file://$dir/$page$query" 2>/dev/null > "$dir/out/dom.html"
node "$dir/report.mjs" "$dir/out/dom.html"
