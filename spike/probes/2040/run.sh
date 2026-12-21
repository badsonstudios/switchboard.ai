#!/usr/bin/env bash
# Issue 2040's probe, before and after INTERLEAVED: the build in `out/` is
# swapped for every run, and the order flips each round (before-after,
# after-before, ...), so background load on the machine lands on both sides.
#
# usage (from the repo root, holding the e2e lock):
#   spike/probes/2040/run.sh <before-out-dir> <after-out-dir> [rounds]
# Leaves the AFTER build in `out/`. Results: $PROBE_RESULTS (JSON lines).
set -u
BEFORE=$1
AFTER=$2
ROUNDS=${3:-5}
export PROBE_RESULTS=${PROBE_RESULTS:-/c/tmp/sb-2040-results.jsonl}
export PROBE_TEMPLATE=${PROBE_TEMPLATE:-/c/tmp/sb-2040-template}

run_one() {
  local label=$1 dir=$2
  rm -rf out
  cp -r "$dir" out
  PROBE_LABEL=$label npx playwright test -c spike/probes/2040/playwright.probe.config.ts
  echo "[$label] exit $?"
}

for i in $(seq 1 "$ROUNDS"); do
  if [ $((i % 2)) -eq 1 ]; then
    run_one before "$BEFORE"
    run_one after "$AFTER"
  else
    run_one after "$AFTER"
    run_one before "$BEFORE"
  fi
done
rm -rf out
cp -r "$AFTER" out
