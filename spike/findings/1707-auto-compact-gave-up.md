# 1707 — "automatic compaction gave up": what a stream-json client receives

**Date:** 2026-12-15. **Read, not run:** no `claude` turn and no probe was sent
(no subscription tokens in this run). Every fact below was read off:

- the PATH CLI, `claude --version` = **2.1.337 (Claude Code)**,
  `~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`
  (381,035,680 bytes), by `grep -a -o` with fixed windows
  (`docs/reference-implementations.md` §2.1);
- the 2.1.336 release notes (`gh release view v2.1.336 --repo anthropics/claude-code`):
  "Added a line that says when automatic compaction gives up".

The unpacked VS Code extension on this machine is 2.1.332, older than the
feature, so it has nothing to say about it.

## The line, and its wording

The builder sits in the query loop's chunk. Quoted from 2.1.337 (minified names
as found):

```
var l1o="No messages to compact",_Ur="Compaction failed \xB7 conversation could not be reduced below the context limit",
  SUr="Compaction failed \xB7 attached media exceeds size limits",d1o="Error during compaction: ",gAn="Could not compact";
var g4l=`conversation too long \xB7 ${"/clear to start fresh"}`,wUr=`attached media too large \xB7 ${"/clear to start fresh"}`;

var Y6r=3;
function B_({outcome:e,querySource:o,agentId:s,isInterrupted:g}){try{
  if(e.kind!=="failed"||e.consecutiveFailures!==Y6r&&!e.uncountedStopReached||g||pe()||!tF(o,s))return;
  let h=e.compactFailure;switch(h?.reason){
    case"aborted":return;
    case"exhausted":case"too_few_groups":return Pc(MR);
    case"media_unstrippable":return Pc(wUr);
    case void 0:case"error":return Pc(h?.detail?zi(h.detail,Tba,!0):void 0)}}catch(h){i(h);return}}
var MR="try /compact";
function Pc(e){return It(e?`${gAn} \xB7 ${e}`:gAn,"warning")}
function It(e,o,s,g){return{...wu(e,o),toolUseID:s,...g&&{preventContinuation:g}}}
```

`wu(content, level)` is the same internal `system` / `informational` line
builder the issue-1660 notices use, so on the wire it would be an
`informational` frame at `level: "warning"`, with **no `tag`**, and one of:

- `Could not compact · try /compact` (the summary request could not be made
  small enough: `exhausted`, `too_few_groups`)
- `Could not compact · attached media too large · /clear to start fresh`
- `Could not compact · <error detail, cut to 300 chars>` or bare `Could not compact`

It fires once, on the third consecutive failed automatic compaction
(`consecutiveFailures === 3`), the moment the CLI's circuit breaker opens
(`autocompact: circuit breaker tripped after 3 consecutive failures … skipping
further attempts below the blocking limit this turn`, a debug-log line). The
emit site is the query loop:

```
…else if((Lo.kind==="failed"||Lo.kind==="not_needed")&&Lo.consecutiveFailures!==void 0){…
  let D=B_({outcome:Lo,querySource:M,agentId:v.agentId,isInterrupted:v.abortController.signal.aborted});
  if(D!==void 0)yield D}
```

`"Could not compact"` occurs twice in the whole binary: the constant above and
its string-table copy. `Pc` has no other caller, and there is no separate
headless path (unlike issue 1660's `jn` class) that announces the breaker.

## ⚠️ The CLI does not build it for a host like Switchboard

The fifth condition in `B_` is `pe()`. The query chunk imports `pe` from
`chunk-1fxgzmkf.js`; the only chunk in the binary that exports a name `pe`
(no `as pe` alias exists) exports this one:

```
function pe(){return!n().host.launchOptions.isInteractive()}
```

`pe()` is "this session is not interactive", and it is decided by the same
test as `Fle()` (the code uses them interchangeably: `vTe()?pe():Fle()`):

```
function Fle(e=process.argv.slice(2)){return m(e)||!process.stdout.isTTY}
function m(e){let n=zk("-p",e)||zk("--print",e),t=zk("--init-only",e);return n||t||vMo(e)}
function lSn(e=process.argv.slice(2)){return Fle(e)&&Vh("--output-format",e)==="stream-json"}
```

A session whose stdout is not a terminal is non-interactive. Switchboard
spawns `claude` with piped stdio and `--output-format stream-json`
(`src/main/providers/claude.ts`; the PTY transport was deleted in issue 952),
which is exactly the case the CLI's own `lSn` names. So for every Switchboard
session `pe()` is true and `B_` returns nothing: **the line is never built,
so it is neither sent on the stream nor written to the transcript.**

This is not an entrypoint gate like issue 1660's Notice A. It is the CLI
keeping the line for its own terminal UI. No flag or entrypoint Switchboard
could set changes `process.stdout.isTTY`; only running the CLI under a PTY
would, and Switchboard deliberately stopped doing that.

## The transcript route

`informational` rows are persisted to the JSONL when they are built (two
transcripts on this machine hold one, "Opus 5's safeguards stopped the
response above …"). So the line CAN appear in a transcript, but only for a
conversation that ran in an interactive terminal when compaction gave up.
Switchboard could read that row when such a conversation is opened or resumed
here, but:

- the breaker's count lives in the running process (the loop's
  auto-compact tracking), so a Switchboard resume starts a fresh process that
  tries automatic compaction again. A red card or the issue's wording ("stopped
  compacting … on its own") would then be wrong; it would be a past event from
  another surface.
- no such row exists on this machine to check the persisted shape against.

## Related, and NOT this notice

When the context refills to the limit within 3 turns of a compaction, 3 times
in a row, the CLI ends the turn with an API-error assistant message,
`api_error: "autocompact_thrashing"` ("Autocompact is thrashing: …"). That one
has no `pe()` gate and does reach stream-json clients. Switchboard does not
read `api_error` kinds today (`grep -rn autocompact_thrashing src` → only the
transcript schema fixture). It is a different condition (compaction succeeds
but does not help), so it is out of scope here, recorded for a later ticket.

## Verdict: NOT BUILT

Nothing on Switchboard's route carries the notice, so a renderer would be code
no Switchboard-run session can reach. If a later CLI drops the `pe()` gate,
the recognition is: `subtype === "informational"`, `level === "warning"`,
content `=== "Could not compact"` or starting `"Could not compact · "` (no
`tag`), and the issue-1660 `cli-notice` block takes it as a second kind.

What a probe would need to settle it (not run: it costs subscription turns
and needs three failed automatic compactions): a stream-json session with
Switchboard's flag list driven to three consecutive failed auto-compactions.
Prediction from the code: no `Could not compact` frame arrives.
