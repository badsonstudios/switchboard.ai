#!/usr/bin/env bash
# Issue 1218: the full measurement batch, in the order the findings note reports it.
#
#   bash run-all.sh C:/tmp/tts-spike            # 5 runs per sentence, 60 s idle samples
#   bash run-all.sh C:/tmp/tts-spike extra      # only the second batch (see extra() below)
#   RUNS=3 IDLE=30 bash run-all.sh C:/tmp/tts-spike
#
# Engines run one after another, never in parallel: they compete for the same
# cores, and the CPU numbers would charge one engine for another's spinning.
# Results land in <root>/results/*.json; the console log is <root>/results/run-all.log.
set -u
ROOT="${1:?usage: run-all.sh <scratch root>}"
RUNS="${RUNS:-5}"
IDLE="${IDLE:-60}"
HERE="$(cd "$(dirname "$0")" && pwd)"
PY="${PYTHON:-python}"
mkdir -p "$ROOT/results"
LOG="$ROOT/results/run-all-${2:-all}.log"
: > "$LOG"

b() {
  echo "=== $* ($(date +%H:%M:%S))" | tee -a "$LOG"
  "$PY" -I "$HERE/bench.py" --root "$ROOT" --runs "$RUNS" "$@" 2>&1 | tee -a "$LOG"
  local rc=${PIPESTATUS[0]}
  [ "$rc" -eq 0 ] || echo "!!! exit $rc: $*" | tee -a "$LOG"
}

main() {
  b --engine piper-legacy --mode cold
  b --engine piper-legacy --mode warm --idle "$IDLE"
  b --engine piper-1.8 --mode cold
  b --engine piper-1.8 --mode warm --idle "$IDLE"
  b --engine kokoro-js-fp32 --mode cold
  b --engine kokoro-js-fp32 --mode warm --idle "$IDLE"
  b --engine kokoro-js-fp32-tuned --threads 4 --tag t4 --mode cold
  b --engine kokoro-js-fp32-tuned --threads 4 --tag t4 --mode warm --idle "$IDLE"
  b --engine kokoro-js-fp32-tuned --threads 2 --tag t2 --mode warm
  b --engine kokoro-js-q8 --mode warm
  b --engine sherpa-kokoro-int8 --threads 4 --tag t4 --mode cold
  b --engine sherpa-kokoro-int8 --threads 1 --tag t1 --mode cold
  b --engine windows-onecore --mode cold
  b --engine windows-onecore --mode warm --idle "$IDLE"
}

# Added after the first desktop batch: Piper with onnxruntime tuned, Kokoro on
# WASM in an Electron renderer, and how much of a request's CPU is onnxruntime
# spinning after the audio is already out (the same engine timed with a short
# and a long quiet window after each request).
extra() {
  b --engine piper-1.8-tuned --threads 4 --tag t4 --mode cold
  b --engine piper-1.8-tuned --threads 4 --tag t4 --mode warm --idle "$IDLE"
  b --engine piper-1.8-tuned --threads 2 --tag t2 --mode warm
  b --engine piper-1.8-tuned --threads 1 --tag t1 --mode warm
  b --engine kokoro-wasm-electron --mode cold
  b --engine kokoro-wasm-electron --mode warm --idle "$IDLE"
  b --engine piper-1.8 --mode warm --gap 0.3 --tag gap03
  b --engine piper-1.8 --mode warm --gap 4 --tag gap4
}

case "${2:-all}" in
  main) main ;;
  extra) extra ;;
  *) main; extra ;;
esac
echo "=== done ($(date +%H:%M:%S))" | tee -a "$LOG"
