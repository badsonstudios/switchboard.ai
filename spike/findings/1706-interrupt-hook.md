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

Residual, accepted: a stop Claude Code made by itself (or another session
made), followed by a queued turn that both starts and finishes before that
hook lands (under ~0.1 s; a local slash command could), would label the quick
turn. And a Stop pressed in the instant a turn was finishing anyway is called
"Stopped by you".

## What a real capture would still have to confirm

1. That 2.1.335 (the issue's version) is the first with the event: only 2.1.337
   was read. The gate is the issue's number.
2. That the hook really arrives for a stream-json session stopped with a plain
   `interrupt` control request, with `source:"user", via:"client"` (read from
   the code path, not observed).
3. The arrival order against the `result` on this machine (read as "after";
   the app handles either order).
4. That nothing in our settings file stops the CLI accepting the `Interrupt` key
   on 2.1.335+ (the schema lists it; not observed with our generated file).
