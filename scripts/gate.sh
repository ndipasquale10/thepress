#!/usr/bin/env bash
# The test gate: run every suite once, before any reviewer starts.
#
#   npm run gate          run every suite
#   npm run gate:check    is build/gate/summary.txt a PASS for the code as it is now?
#   npm run gate:check -- --app   the same, ignoring test/: for a reviewer, because
#                         the others may be adding tests at the same moment
#
# The Lead runs this after each build round. Reviewers read the results in
# build/gate/ instead of re-running the same suites themselves. Each suite's
# full output goes to build/gate/<suite>.log; build/gate/summary.txt has one
# line per suite. Exits non-zero if any suite failed, so a broken change goes
# straight back to the builder without spending a reviewer on it.
#
# Independent lanes run side by side, so the gate takes about as long as its
# slowest lane:
#   test      money math, Wolf/Hammer, invariants, design audit
#   flows     the browser walk-through, split over three processes
#   services  offline launch, then the two emulator suites (they share ports,
#             so they must stay one after the other)
#
# Nothing here measures speed: do not run test/launch-ab.mjs during a gate.
set -u
cd "$(dirname "$0")/.."

OUT=build/gate
SUMMARY="$OUT/summary.txt"

# One hash over everything that can change a result, committed or not. Docs and
# agent files are left out, so writing the log doesn't make a gate stale.
# "fingerprint app" leaves out test/ as well.
fingerprint() {
  local index tests=test
  [ "${1:-}" != app ] || tests=
  index=$(mktemp -u)
  GIT_INDEX_FILE="$index" git add -A -- src data $tests scripts index.html sw.js manifest.json \
    package.json package-lock.json firestore.rules firebase.json
  GIT_INDEX_FILE="$index" git write-tree | cut -c1-12
  rm -f "$index"
}

if [ "${1:-}" = --check ]; then
  if [ ! -f "$SUMMARY" ]; then
    echo "NO GATE · run npm run gate"
    exit 1
  fi
  kind=code
  [ "${2:-}" != --app ] || kind=app
  now=$(fingerprint $kind)
  if ! grep -q "· $kind $now " "$SUMMARY"; then
    echo "STALE GATE · the code changed since the last gate (now $now): run npm run gate"
    exit 1
  fi
  tail -1 "$SUMMARY"
  grep -q '^GATE PASSED' "$SUMMARY"
  exit
fi

rm -rf "$OUT"
mkdir -p "$OUT"

# "415 passed, 0 failed;121 passed, 0 failed", node --test's "pass 34,fail 0",
# or the log's last line.
result_line() {
  local counts
  counts=$(grep -E '^[0-9]+ passed' "$1" | paste -sd ';' -)
  [ -n "$counts" ] || counts=$(grep -E '^# (pass|fail) [0-9]+' "$1" | sed 's/^# //' | paste -sd ',' -)
  if [ -n "$counts" ]; then echo "$counts"; else grep -v '^\s*$' "$1" | tail -1; fi
}

note() { echo "$1" | tee -a "$SUMMARY"; }

# Lanes finish in any order, so each suite leaves its line in <suite>.result
# and the summary is put together in a fixed order at the end.
run() {
  local name=$1 start=$SECONDS line
  shift
  if "$@" >"$OUT/$name.log" 2>&1; then
    line="PASS  $name ($((SECONDS - start))s) · $(result_line "$OUT/$name.log")"
  else
    line="FAIL  $name ($((SECONDS - start))s) · see $OUT/$name.log"
  fi
  echo "$line" >"$OUT/$name.result"
}

suites="build format preview test flows1 flows2 flows3 offline rules live"

if [ ! -d node_modules ]; then
  suites="install $suites"
  run install npm ci --no-audit --no-fund
fi

# First and alone: every other suite reads the files these write.
run build npm run build
run format npm run format:check
run preview python3 scripts/build-preview.py
code=$(fingerprint)
note "Gate for $(git rev-parse --short HEAD)$([ -z "$(git status --porcelain)" ] || echo ' + uncommitted changes') · code $code · app $(fingerprint app) · $(date -u +%Y-%m-%dT%H:%MZ)"

run test npm test &
for shard in 1 2 3; do
  run "flows$shard" env SHARD="$shard/3" node test/flows.mjs &
done
(
  run offline npm run test:offline
  if command -v java >/dev/null; then
    run rules npm run test:rules
    run live npm run test:live
  else
    for name in rules live; do
      echo "SKIP  $name · Java is not installed: this did NOT run and must not be reported as passed" >"$OUT/$name.result"
    done
  fi
) &
wait

failed=0
for name in $suites; do
  # A suite with no result (a killed lane) is a failure, never a silent pass.
  line=$(cat "$OUT/$name.result" 2>/dev/null || echo "FAIL  $name · no result, the suite did not finish")
  note "$line"
  case $line in FAIL*) failed=1 ;; esac
done

if [ "$(fingerprint)" != "$code" ]; then
  note "FAIL  code changed while the gate was running: these results are for neither version"
  failed=1
fi

if [ "$failed" = 1 ]; then
  note "GATE FAILED · send the failing logs back to the builder"
else
  note "GATE PASSED"
fi
exit "$failed"
