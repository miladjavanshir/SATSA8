#!/usr/bin/env bash
# Runs every automated check in this folder. Needs: node >= 18, npm install first (except search-engine.test.js).
set -euo pipefail
cd "$(dirname "$0")"
trap 'rm -f .probe.js' EXIT

FORCE_EXIT=""
if node --help 2>&1 | grep -q -- --test-force-exit; then
  FORCE_EXIT="--test-force-exit"
fi

echo "── syntax ─────────────────────────────────────────────"
for f in ../*.js ./*.js; do node --check "$f"; done
node ../tools/payload-tools.js selftest
echo "── search engine (zero-dep) ───────────────────────────"
node --test $FORCE_EXIT search-engine.test.js
echo "── unit / integration / database / boot ───────────────"
node --test $FORCE_EXIT unit.test.js integration.test.js db.test.js smoke.test.js header-font.test.js
echo "── real corpus (50 production pages) ──────────────────"
node -e "const fs=require('fs');fs.writeFileSync('.probe.js',fs.readFileSync('../cloud.js','utf8').replace('window.BookCloud=Object.freeze({','window.__serverPageContentForTest=serverPageContent;\nwindow.BookCloud=Object.freeze({'))"
CLOUD_FILE=.probe.js node --test $FORCE_EXIT corpus.test.js
echo "── all green ──────────────────────────────────────────"
