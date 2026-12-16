# `rate_limit_event` — how Claude Code reports the plan's usage limit (issue 1607)

**Read, not run.** 2026-12-15. PATH CLI **2.1.337** (`claude --version`),
`~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`,
and the VS Code extension `anthropic.claude-code-2.1.332`. No `claude` turn
and no subscription tokens were spent: this run's rule is no real turns.
Every claim below is a `grep -a -o` window read off the binary
(`docs/reference-implementations.md` §2.1); the greps are at the bottom.

## The frame

The zod schema for the SDK message, verbatim apart from aliases (`x` =
literal, `n` = string, `T` = number, `B` = enum, `u` = object):

```
{ type: "rate_limit_event",
  rate_limit_info: <info>,
  uuid, session_id,
  written_at?: string }
  .describe("Rate limit event emitted when rate limit info changes.")
```

`<info>` (`GRi` in this build), the fields that matter here:

| Field | Type | Meaning |
|---|---|---|
| `status` | `"allowed" \| "allowed_warning" \| "rejected"` | **Required.** Whether requests are being served. The windows' own doc says "A rejected window alone does not mean requests are refused; **the top-level status says whether they are**." |
| `resetsAt` | integer, optional | **Unix epoch SECONDS.** Read from the `anthropic-ratelimit-unified-reset` response header with `Math.round(Number(h))`; the CLI's own waiter multiplies by 1000 (`g=e.resetsAt*1000`). |
| `rateLimitType` | `five_hour \| seven_day \| seven_day_opus \| seven_day_sonnet \| seven_day_overage_included \| overage`, optional | The window that is currently limiting. Optional: **nothing may assume a five-hour figure exists** (Dan's plan has a weekly limit only since 2026-12-12). |
| `utilization` | number, optional | Fraction of the limiting window used. |
| `overageStatus`, `overageResetsAt`, `overageDisabledReason`, `isUsingOverage`, `overageInUse`, `overageEnabled`, `surpassedThreshold`, `dailyCapPaused` | optional | Overage / credits detail. Not used by 1607. |
| `unifiedWindows` | optional, **`@internal`** | Per-window `{utilization, resetsAt (epoch s), status?, surpassedThreshold?}` for `five_hour`, `seven_day`, `seven_day_overage_included`. Marked internal: not read. |

Absent for API-key, Bedrock and Vertex sessions ("whose responses do not carry
them"), so a session on an API key never sends one.

## When it is sent

- The headless emitter (`ZL({emit, …})`, logged as `[rateLimitFrames]`) emits
  one on every change of the rate-limit state, **including the change to
  `rejected`**: `let le=re.status==="rejected"; … e(Qe)`.
- A quota 429 builds the rejected state straight from the response headers
  (`Ohd`): `{status:"rejected", resetsAt:Math.round(Number(reset-header)),
  rateLimitType, overageStatus, …}`.
- So a turn that stops on the limit has, on the stream, a `rate_limit_event`
  with `status:"rejected"` and (when the server sent the header) a `resetsAt`.

## How a turn that hit the limit ends

- The `assistant` message carries `error: "rate_limit"` — the SDK assistant
  schema has `error: rSs().optional()`, where `rSs` is
  `["authentication_failed", …, "billing_error", "rate_limit", "overloaded", …]`.
  The text is the CLI's own sentence ("You've hit your session limit …").
- The `result` carries `api_error_status` (429) beside `is_error`.
- Neither of those carries the reset time. **Only `rate_limit_event` does.**

## The CLI's OWN auto-continue — and why it does not reach a stream-json host

The binary has a user setting `autoContinueAtUsageLimit` ("When a claude.ai
usage limit stops your session, wait for the limit to reset and continue the
task automatically. When off, the limit dialog offers the wait as a choice
instead."), defaulting to on, with its own resume prompt:

> Your claude.ai usage limit has reset. Continue the task you were working on
> when the limit was reached; do not repeat work that is already complete.

This matters for P7: if the CLI already continued a stream-json session on its
own, a Switchboard "continue" would double-send. What the binary shows:

- Arming happens at turn end (`dXl(…, terminal_reason, …)` → `tca`), and the
  firing emits `"fired-now"` / phase `"fired"` on an event bus.
- **`"fired-now"` has exactly two occurrences in the binary: the emit, and one
  listener** — a React/Ink hook (`sqi`, memo cache `v(43)`, `addNotification`,
  `P("Usage limit available again · continuing now","notice")`). That is the
  interactive terminal UI. No stream-json / SDK consumer of the event exists.
- The arming gate `oao()` reads `isInteractive() && !bg && …`.

So in a stream-json session (how Switchboard runs Claude) nothing submits the
CLI's resume prompt. **Read, not measured** — confirming it by effect needs a
session that actually hits the limit. If a future CLI wires it up for SDK
hosts, a Switchboard continue would arrive as a second prompt; the card's
cancel-on-any-prompt rule (below) does not see a CLI-submitted prompt, so that
is the one thing to re-check on a CLI upgrade.

## The re-check at fire time

`get_usage` (a control verb, no turn) returns `rate_limits.limits[]` rows with
`percent` and `resets_at` (ISO), but its own describe says "Experimental — the
response shape may change", and blocked-ness is not a field: "To tell whether
the limit is reached, use utilization: a blocked account can read just under
100 here." 1607 does **not** depend on it. Its re-check reads the last thing
the CLI said on the stream: if any Claude session has since reported
`rejected` with a reset still in the future, the continue waits for that
reset instead of sending. The plan meter (E26, issue 1510) is the natural
owner of a `get_usage` reading; this note is its starting point.

## The greps

```bash
cd ~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin
grep -a -o -F 'rate_limit_event' claude.exe | wc -l                      # 32
grep -a -o -E '.{300}type:[a-zA-Z_$]+\("rate_limit_event"\).{700}' claude.exe
grep -a -o -E '.{20}GRi=.{1500}' claude.exe                               # the info schema
grep -a -o -E '.{10}overageStatus:B\(.{600}' claude.exe                   # its tail
grep -a -o -E '.{250}anthropic-ratelimit-unified-reset"\).{300}' claude.exe   # seconds
grep -a -o -E '#m\(\)\{return Ot\(\)&&this\.#p\(\)===void 0&&r6r\(\)&&.{900}' claude.exe  # *1000
grep -a -o -E '.{400}autoContinueAtUsageLimit.{400}' claude.exe
grep -a -o -F '"fired-now"' claude.exe | wc -l                            # 2
grep -a -o -E '.{1200}case"taken-over":\{P\(Rn' claude.exe                # the Ink hook
grep -a -o -E 'function oao\(\)\{.{200}' claude.exe
grep -a -o -E '.{150}"rate_limit".{250}' claude.exe                       # assistant error enum
grep -a -o -E '.{100}subtype:x\("get_usage"\).{900}' claude.exe
```
