#!/usr/bin/env bash
# The test gate: run every suite once, before any reviewer starts.
#
#   npm run gate
#
# The Lead runs this after each build round. Reviewers read the results in
# build/gate/ instead of re-running the same suites themselves. Each suite's
# full output goes to build/gate/<suite>.log; build/gate/summary.txt has one
# line per suite. Exits non-zero if any suite failed, so a broken change goes
# straight back to the builder without spending a reviewer on it.
#
# The Firestore rules and live-round suites run only when the change touches
# src/js/cloud/ or firestore.rules (vs origin/main) and Java is installed;
# otherwise the summary says why they were skipped. GATE_ALL=1 runs them anyway.
set -u
cd "$(dirname "$0")/.."

OUT=build/gate
rm -rf "$OUT"
mkdir -p "$OUT"
SUMMARY="$OUT/summary.txt"
failed=0

# "415 passed, 0 failed;121 passed, 0 failed", node --test's "pass 34,fail 0",
# or the log's last line.
result_line() {
  local counts
  counts=$(grep -E '^[0-9]+ passed' "$1" | paste -sd ';' -)
  [ -n "$counts" ] || counts=$(grep -E '^# (pass|fail) [0-9]+' "$1" | sed 's/^# //' | paste -sd ',' -)
  if [ -n "$counts" ]; then echo "$counts"; else grep -v '^\s*$' "$1" | tail -1; fi
}

note() { echo "$1" | tee -a "$SUMMARY"; }

run() {
  local name=$1
  shift
  local start=$SECONDS
  if "$@" >"$OUT/$name.log" 2>&1; then
    note "PASS  $name ($((SECONDS - start))s) · $(result_line "$OUT/$name.log")"
  else
    note "FAIL  $name ($((SECONDS - start))s) · see $OUT/$name.log"
    failed=1
  fi
}

note "Gate for $(git rev-parse --short HEAD)$(git diff --quiet HEAD || echo ' + uncommitted changes') · $(date -u +%Y-%m-%dT%H:%MZ)"

if [ ! -d node_modules ]; then
  run install npm ci --no-audit --no-fund
fi

run build npm run build
run format npm run format:check
run test npm test
run flows npm run test:flows

cloud_changed=$(git diff --name-only origin/main -- src/js/cloud firestore.rules 2>/dev/null; git status --porcelain -- src/js/cloud firestore.rules)
if [ -z "$cloud_changed" ] && [ "${GATE_ALL:-0}" != 1 ]; then
  note "SKIP  rules, live · nothing in src/js/cloud/ or firestore.rules changed"
elif ! command -v java >/dev/null; then
  note "SKIP  rules, live · Java is not installed: these did NOT run and must not be reported as passed"
else
  run rules npm run test:rules
  run live npm run test:live
fi

if [ "$failed" = 1 ]; then
  note "GATE FAILED · send the failing logs back to the builder"
else
  note "GATE PASSED"
fi
exit "$failed"
