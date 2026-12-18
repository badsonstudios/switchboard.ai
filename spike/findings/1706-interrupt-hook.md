# Issue 1706 — the `Interrupt` hook and who stopped a turn

**Date:** 2026-12-14. **CLI on PATH:** `claude --version` → **2.1.337**
(`~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`).
**VS Code extension on this machine:** `anthropic.claude-code-2.1.332`, which
predates the event (zero hits for `"Interrupt"` and `interrupted_by`), so the
binary is the only source.

**How this was found: by reading only.** No real turn was run and no tokens
were spent (the orchestration run's rule; Dan had not answered whether one short
turn was allowed). Everything below is read off the binary's embedded zod
schemas and engine code with `grep -a -o` windows, per
`docs/reference-implementations.md` §2.1. What a real capture would still have
to confirm is listed at the end.

## 1. The hook input (conclusive — a zod schema)

```
hook_event_name: literal("Interrupt"),
source: enum(["user","session","system"])
  .describe(`Who stopped the turn. "session": another session's Claude.
   "system": a PermissionRequest hook, a plugin, a permission check, or an app
   or service that says it acted by itself. "user": a person, and any client
   request or denial that does not say who sent it, such as an SDK program's
   interrupt().`),
reason: enum(["stop","permission_denied","rewind","other"])
  .describe("What ended the turn: a Stop (Esc, Ctrl+C, an interrupt request),
   a denied permission, a return to an earlier message or to edit the prompt,
   or anything else."),
via: enum(["terminal","client"]).optional()
  .describe("How the stop arrived, where that is known: at this terminal, or as
   a request from an app, a phone, an SDK program or a service."),
```

Schema description: *"Hook input for the Interrupt event. Fires once when an
interrupt ends the main conversation's turn, except where the work goes on by
itself or Claude Code is exiting. Its output is ignored."* The event sits in the
CLI's hook-event list between `StopFailure` and `SubagentStart`. The common hook
fields (`session_id`, `transcript_path`, `cwd`, …) are `and`-ed in as for every
other event.

## 2. The `Stop` hook has NO `source` / `via` on 2.1.337

The issue says 2.1.335 "also added `source` and `via` to the stop event". The
`Stop` hook input schema on 2.1.337 is exactly `stop_hook_active`,
`last_assistant_message?`, `background_tasks?`, `session_crons?`. No `source`,
no `via`. The `source` / `reason` / `via` triple lives on `Interrupt` (and
internally on the abort reason the engine passes around). **Built to
`Interrupt` only**; nothing reads a `source` off `Stop`.

## 3. How the CLI decides `source` for a stdin `interrupt` request

The stream-json control envelope (`type:"control_request"`) has an `@internal`
field **beside** `request_id`, not inside `request`:

```
interrupted_by: enum(["session","system"]).optional()
  .describe("@internal On an interrupt: no person asked for it. 'session':
   another session's Claude did. 'system': the sender did, by itself. Absent or
   any other value: a person's Stop, unless its request_id or worker_epoch shows
   a service's. ... It sits outside `request` because Claude Code Remote accepts
   only fixed shapes there. Older CLIs ignore it.")
```

The headless loop resolves it as: a late-bind / worker-epoch request → `system`;
else `interrupted_by` if it is `session` or `system`; else `user`. A client
interrupt then aborts with `{source, reason:"stop", via:"client"}`.

So the app's own Stop (`{"type":"control_request","request_id":…,
"request":{"subtype":"interrupt"}}`, no `interrupted_by`) reaches the hook as
`source:"user", reason:"stop", via:"client"`.

## 4. When the hook fires relative to the `result`

At the end of the engine's turn loop, if the turn's signal was aborted, the
engine calls the Interrupt-hook runner **without awaiting it**, then builds the
turn's result. The hook is a separate process that POSTs to our listener, so in
practice it lands **after** the `result` frame on stdout. The app therefore
attributes the stop at whichever arrives first and once per turn, and pushes a
separate `sessions:stopped` event rather than riding on the status change.

The runner is skipped for a subagent context, when settings hooks are off, when
no `Interrupt` hook is registered, or when the `tengu_jolly_tulip` gate is off
(default on).

## What the app does with it

- Registers `Interrupt` (synchronous, like `Stop`) only when `claude --version`
  answers **2.1.335** or later (`INTERRUPT_HOOK_MIN_CLI`). An older CLI is never
  shown the key, so its settings file is unchanged.
- `source` → `user` = "Stopped by you", `session` = "Stopped by another
  session", `system` = "Stopped by Claude Code"; any other value → nothing.
- The app's own Stop is "you" without the CLI, on any version: it is attributed
  at the turn's end if no hook came first.
- `interrupted_by` is NOT sent: no switchboard feature stops another session's
  turn today, so the app never has another session's name to give.

## Matching a late hook to its turn

The CLI keeps queued prompts across a stop (`cancel_queued` absent), so the
next turn can start, and even finish, before the stopped turn's hook reaches
the listener. `SessionManager.stopperFor` therefore:

- after the app's own Stop ends a turn whose hook has not come yet, counts one
  hook as OWED, and absorbs the next `Interrupt` within 10 s silently;
- drops a hook that lands while a turn is running that the app did not stop
  (taken as the previous turn's, late).

A third guard since issue 1962: a hook the app did not ask for that lands
after a turn that ended CLEAN (its `result` not an error) is an earlier turn's,
late, and is dropped. An interrupted turn ends in an error (captured below), so
a clean last end cannot be the stopped one. This closes the edge 1706 left: a
stop Claude Code made by itself (or another session made), followed by a queued
turn that both starts and finishes before that hook lands (under ~0.1 s; a
local slash command could). That stop now shows no line, rather than the quick
turn showing it.

Residual, accepted: the same race where the quick queued turn ITSELF ends in an
error (an API error, say) would still label it. And a Stop pressed in the
instant a turn was finishing anyway is called "Stopped by you".

## Live capture (issue 1962, 2026-12-18)

**CLI:** `claude --version` → **2.1.352**. One real turn, Dan's go-ahead, in a
scratch folder, on the default model (`claude-opus-5-5`), stopped at its first
streamed delta. Probe: `spike/probes/1962/probe1962.mjs` (spawns the app's
stream-json argument set with a `--settings` hooks block in the app's exec form,
`Interrupt` included; `record-hook.mjs` logs each hook's name and the three
Interrupt fields, no content). Timeline, ms from spawn:

```
    15 -> user prompt
   382    hook SessionStart
   589    hook UserPromptSubmit
   637 <- system:init  claude_code_version=2.1.352
  1448 -> control_request {subtype:"interrupt"}  (no interrupted_by)
  1451 <- control_response success {"still_queued":[]}
  1467 <- result subtype=error_during_execution is_error=true stop_reason=null
  1534    hook Interrupt born (+67 ms after the result), read at 1537:
          source=user reason=stop via=client
          keys: context_window, cwd, effort, hook_event_name, model,
                permission_mode, prompt_id, reason, session_id, source,
                transcript_path, via
  8210    exit 1, after stdin closed
```

What that settles, against the four open points this note listed:

1. **2.1.335 is the first version with the event.** Not run, read: the
   published `@anthropic-ai/claude-code-win32-x64` binaries were streamed from
   the npm registry and grepped. 2.1.334 has neither "Hook input for the
   Interrupt event" nor "Who stopped the turn"; 2.1.335 has both (twice each).
   `INTERRUPT_HOOK_MIN_CLI` stays `2.1.335`.
2. **A plain stream-json `interrupt` fires the hook as `source: user,
   reason: stop, via: client`.** Seen. "Stopped by you" for an app Stop is
   what the CLI says too.
3. **Order: after the `result`, by about 70 ms** (the hook process was born
   67 ms after the `result` line was read). The app handles either order.
4. **The generated settings are accepted with the `Interrupt` key.**
   SessionStart and UserPromptSubmit fired from the same block. No `Stop` hook
   fired for the interrupted turn: `Interrupt` replaces it.

Also seen, and now load-bearing: **an interrupted turn's `result` is an error**
(`error_during_execution`, `is_error: true`), so the translator's turn-end
`failed` is true for it. That is what the third guard above reads.

On 2.1.352 the binary's strings sit in a pool rather than inline with the code,
so the code-path reads of section 3 and 4 above cannot be redone by grep on this
build. The `Interrupt` schema's descriptions are unchanged. The
`interrupted_by` envelope field's description is still present ("no person
asked for it"), though the bare word `interrupted_by` now only matches inside
`interrupted_by_shutdown`; the app does not send it either way.

Not captured: a stop made by Claude Code itself (`source: system`) or by
another session. Nothing in switchboard can make one on purpose, and the
schema's description is unchanged.

## Session spawned before the version check (issue 1962)

The listener asks `claude --version` once at start, in the background, and a
session spawned before it answered got neither exec form nor the `Interrupt`
hook for its whole life. The listener now remembers the last answer in its
state dir (`cli-version.json`), against the CLI file it came from (path, size,
modified time). At the next start the same file's answer applies at once; a
different file (updated, downgraded, moved) waits for the live answer as
before, so an older CLI is still never shown the key.

## What a real capture would still have to confirm (as of 2026-12-14)

1. That 2.1.335 (the issue's version) is the first with the event: only 2.1.337
   was read. The gate is the issue's number.
2. That the hook really arrives for a stream-json session stopped with a plain
   `interrupt` control request, with `source:"user", via:"client"` (read from
   the code path, not observed).
3. The arrival order against the `result` on this machine (read as "after";
   the app handles either order).
4. That nothing in our settings file stops the CLI accepting the `Interrupt` key
   on 2.1.335+ (the schema lists it; not observed with our generated file).
