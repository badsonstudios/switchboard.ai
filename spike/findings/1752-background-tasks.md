# 1752: what `system:background_tasks_changed` carries, by kind of background work

**Measured 2026-12-10, PATH CLI 2.1.337, `--model haiku`.** Probe:
`spike/probes/1752/probe-background-tasks.mjs` (modes `bash`, `monitor`,
`wakeup`); captures in `spike/probes/1752/captures/`. The backgrounded
subagent was not re-run: `spike/probes/1268/captures/subagent.json` (CLI
2.1.288) already has it.

## The answer

| Background work | Listed in `background_tasks_changed`? | `task_type` | `description` comes from | Wakes the session when it settles? |
|---|---|---|---|---|
| `Bash` with `run_in_background` | **yes**, the moment it starts | `local_bash` | the Bash call's own `description` ("Sleep 20 seconds then echo finished") | **yes**: a new turn starts ~90 ms after the list empties |
| `Monitor` | **yes** | `local_bash` (not a type of its own) | the Monitor call's `description` ("Ticks from a 3-step sleep loop") | **yes, on every event**: each tick started a turn while the monitor stayed listed; one more turn when it ended |
| backgrounded subagent (1268) | **yes** | `local_agent` | the Task call's description ("Create sub.txt with hello") | (1268 interrupted it; not measured there) |
| pending `ScheduleWakeup` | **NO.** Nothing at all is sent while it is pending: no `background_tasks_changed`, no `task_started` | n/a | n/a | yes: a `command_lifecycle` frame (`wakeup_source: "loop_wakeup"`) then a normal turn |

So a pending scheduled wake-up **cannot be labelled "background" from data**.
A session waiting on one reads "waiting for you" (its turn is over and nothing
is listed), and the issue's fallback for it is the AI's own waiting note.
Building that is out of scope for 1752.

## The entry, as measured (2.1.337)

```json
{"type":"system","subtype":"background_tasks_changed",
 "tasks":[{"task_id":"bm8c6zql6","run_id":"0mxhk9c2h-5f6a797e",
           "task_type":"local_bash",
           "description":"Sleep 20 seconds then echo finished",
           "start_time":1796907380057}]}
```

- `start_time` (epoch ms) is new since 1268's 2.1.288 capture. The binary's
  zod schema marks it optional and says it is "when this process began
  tracking the task ... for a client that never saw its task_started". It is
  what the "(12 min)" on the background note is measured from; when it is
  absent, the time the app first saw the task stands in.
- The schema (read from the binary) also has optional `ambient` ("True for
  tasks that are not activity ... hosts should exclude them from activity
  indicators"), `subagent_type`, `parent_task_id`, `awaited`, `off_host`,
  `tool_use_id`. None appeared in these runs. The app drops `ambient: true`
  entries: the CLI says they are not activity, and calling a session
  "background" for one would be our own invention.
- The schema's own description: "Every live background task after the
  change. REPLACE semantics: swap your set for this payload", and "nothing is
  emitted at startup, so consumers must reset to the empty set whenever the
  session's CLI process (re)starts".

## Order at the end, and the one-frame gap

`bash` mode, end of the background command:

```
25002ms task_updated        status: completed
25003ms task_notification   status: completed
25003ms background_tasks_changed  tasks: []
25091ms system:init               <- the wake-up turn begins
```

For ~90 ms the turn is over and the list is empty, so a session reads
"waiting for you" for that instant before it reads "working". Not smoothed
over: it is the truth for that instant and is too short to notice.

## Cleanup

Each run used its own temp folder and minted session id; the transcript,
project folder and task output folder were removed by the probe. `claude
agents --json` before and after listed the same three interactive sessions
(none of them the probe's), and no `claude.exe` beyond those three was running.
