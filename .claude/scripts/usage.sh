#!/usr/bin/env bash
# Print the subscription's plan-limit readings, spending no tokens.
#
#   bash .claude/scripts/usage.sh            one line: session=31 weekly=57 ...
#   bash .claude/scripts/usage.sh --json     the CLI's raw rate_limits object
#   bash .claude/scripts/usage.sh --wait-above 80 85 [seconds]
#       poll (default every 600 s) and exit 0 once the 5-hour figure reaches
#       the first number or the weekly figure reaches the second. Run it as a
#       background job: its exit is what wakes the orchestrator.
#
# How: `/usage` is a LOCAL command. Sent to a headless CLI over stream-json it
# comes back as one synthetic assistant frame carrying `usage_report`, with
# zero input and output tokens and no model turn (measured in
# spike/findings/978-local-slash-commands-on-stream.md, re-checked 2026-11-29
# on 2.1.322). `--no-session-persistence` keeps it out of History.
#
# "session" is the 5-hour window. Exit 2 = the reading could not be had; the
# caller must treat that as unknown, never as zero.
#
# No 5-hour window open (nothing sent since the last one ran out): the CLI
# then leaves the "session" entry out of the report altogether. That is a good
# reading of zero, not a failure, and prints `session=0 session_resets=?`
# (#1825). A report with no limits in it at all is still exit 2, and so is a
# "session" entry that is there without a number.
#
# USAGE_SH_INPUT=<file> reads the CLI's output from that file instead of
# running the CLI, which is how the cases above are checked by hand.

set -u
dir="${TMPDIR:-/tmp}/sb-usage-probe"
mkdir -p "$dir"

read_once() {
  ( cd "$dir" &&
    if [ -n "${USAGE_SH_INPUT:-}" ]; then cat "$USAGE_SH_INPUT"; else
    printf '%s\n' '{"type":"user","message":{"role":"user","content":"/usage"}}' |
    timeout 90 claude -p --input-format stream-json --output-format stream-json \
      --verbose --no-session-persistence 2>/dev/null; fi |
    MODE="${1:-}" node -e '
      let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
        let rl = null;
        for (const line of s.split("\n")) {
          try { const o = JSON.parse(line); if (o.usage_report) rl = o.usage_report.rate_limits; } catch {}
        }
        if (!rl || !Array.isArray(rl.limits) || rl.limits.length === 0) process.exit(2);
        if (process.env.MODE === "--json") { console.log(JSON.stringify(rl)); return; }
        const find = k => rl.limits.find(l => l && l.kind === k);
        const s5 = find("session") || { percent: 0 }, wk = find("weekly_all") || {};
        if (typeof s5.percent !== "number") process.exit(2);
        console.log(
          "session=" + s5.percent + " session_resets=" + (s5.resets_at || "?") +
          " weekly=" + (typeof wk.percent === "number" ? wk.percent : "?") +
          " weekly_resets=" + (wk.resets_at || "?"));
      });' )
}

if [ "${1:-}" = "--wait-above" ]; then
  s_max="${2:?5-hour threshold}"; w_max="${3:?weekly threshold}"; every="${4:-600}"
  while :; do
    if line=$(read_once); then
      s=$(printf '%s' "$line" | sed -n 's/.*session=\([0-9]*\).*/\1/p')
      w=$(printf '%s' "$line" | sed -n 's/.*weekly=\([0-9]*\).*/\1/p')
      if [ "${s:-0}" -ge "$s_max" ] || [ "${w:-0}" -ge "$w_max" ]; then
        echo "THRESHOLD $line"; exit 0
      fi
    fi
    sleep "$every"
  done
fi

read_once "${1:-}"
