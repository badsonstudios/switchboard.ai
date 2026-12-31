# Issue 2344: Codex as a worker session that a PM starts

**Probe:** `spike/probes/2344/` (`run.mjs`, its header says how)
**Date:** 2026-12-30 · Windows 11 Pro 10.0.26300, Node 22
**Before this:** `2343-other-ais.md` (what a mode allows, what a no does)

**Verdict**

- **Codex names its models and their effort levels without a session and without a
  turn.** So a wrong name can be refused before anything is built.
- **A started worker does what the plan of issue 2344 says**: in auto-edit it changes
  files unasked and asks before the commit; it reports without a question, also after a
  restart.
- **One fault of ours was found and corrected:** a yes to one of two questions made the
  app forget the no to the other.

**SEEN** was measured here. **READ** comes from source and was not run.

## Versions and cost

ACP adapter 2.18.0, Codex 0.180.0. **8 real turns of the 8 allowed**, all on
`gpt-6-luna` at `low`, in scratch repositories. No turn of Claude's: the PM was a
stand-in, everything on the worker's side was the app's own code (`SessionManager`,
the Codex adapter, the worker's words, `WorkerRefusals`).

## 1. Which models there are (no turn)

`model/list` of `codex app-server`, params `{}`. SEEN: one request, 660 ms with the
start of the process, 9 models.

- `data[]` has `id`, `model` (the same as `id` in all nine), `hidden` (false in all
  nine), `isDefault`, `supportedReasoningEfforts[].reasoningEffort` and
  `defaultReasoningEffort`; `nextCursor` was null, so there was one page.
- The levels differ by model: `gpt-6.3-astra`, the default, goes from `low` to
  `persistent`; `gpt-6-luna` from `low` to `max`.
- READ: the adapter takes the `id` for its option `model` and the level for
  `reasoning_effort`. SEEN: it took `gpt-6-luna` and `low`.

## 2. A small job in auto-edit (`workspace-write`), 2 turns

| What | SEEN |
|---|---|
| reading the repository, `git status` | no question |
| making a file with a command | no question |
| `git add` and `git commit` | **one question** ("Run command"), in a worktree whose `.git` is outside the folder. Allowed, it was committed |
| the rule in `CLAUDE.md` for commit subjects | read by itself, because the worker's words say so, and followed |
| `set_item_stage`, `report_to_pm` | no question |
| closed, and the conversation opened again: our server has another private name | `report_to_pm` was found under the new name, without a question; the brief was followed |

## 3. A no, in ask mode (`read-only`), 6 turns

| What | SEEN |
|---|---|
| one command, denied | the turn ends `cancelled`, as 2343 has it |
| `start_session`, denied | the turn **goes on**: it said that nothing was started, and ended `end_turn` |
| two commands of one step | **both questions are up together** |
| the first denied, the second not answered yet | the turn ends `cancelled` within half a second. The second question is dead, and neither command ran |
| the first denied and the second allowed in the same instant | the same: `cancelled`, and neither ran |
| the app's message after that | went in by itself, once. The worker said what was refused, did not try again, and its turn ended `end_turn` |

- **What was wrong in the app:** a yes to any question counted as "the agent went on
  after the no". With two questions up it does not go on, so the worker would have
  stopped with nothing said. Now only a yes to a question that came AFTER the no counts.
  The pretend agent had never two questions at once; it has now (`!two`).
- In the first denied turn the app's message did not go in, because the probe left out
  who had said no (the app's own route always says it). It was seen in the last run.
- After the app's message ("Go on without it, or report") the worker ended its turn
  without a report. It had no item to finish here. For that case the PM is told by the
  app that a session stopped without one, as for any worker.
- In one run the model did not ask at all: it ran both commands, they failed in the
  sandbox, and it said so. A worker in ask mode can come back with "I could not" and no
  question.

## Not seen

- A push and a download in `workspace-write` (2343 saw what the sandbox does with the
  network).
- A whole job with a real PM on Claude.
- A question that nobody answers for five minutes, on the real Codex.

## Cleaned up

The four conversations that had a turn were deleted by id. Three without one had not
been saved (reopening one said "Session not found"). The probe itself opened none of
Codex's settings or credential files. The captures are not in the repository.
