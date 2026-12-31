# Issue 2345: a PM on Codex does a small real job

**Date:** 2026-12-31 · Windows 11 Pro 10.0.26300, Node 22
**Before this:** `2343-other-ais.md` (what a mode allows, what a no does), `2344-codex-models.md`
(Codex as a worker session)

**Verdict**

- **A PM on Codex does a job from the user's message to the merge.** It opened the job, added
  the item, started a worker session on Codex, read its report, committed, merged with
  `merge_item`, ended the item and wrote the final report.
- **It goes on after a restart of the app.** The app was closed and opened twice in the
  middle of the job. The PM read the board back and carried on.
- **A no does not break it.** A no to one of our tools did not end its turn. It said what it
  could not check, and did not merge.

Everything here was measured with the app itself, built from the branch and run with a data
folder of its own. What the fake agent covers (a move in the middle of a job, two moves in a
row, an AI that does not start) is in `e2e/pm-other-ai.spec.ts` and was not repeated with a
real AI.

## Versions and cost

ACP adapter 2.18.0, Codex 0.180.0. **5 real turns of the 6 allowed**, all on `gpt-6-luna`: the
PM's four at `medium`, the worker session's one at `low`. No turn of Claude's. A scratch
repository without a remote: one file with a typo, one test. The PM was in auto-edit.

## What happened

| Turn | Who | What | Questions to the user |
|---|---|---|---|
| 1 | PM | `read_job`, `start_job`, `add_items`, `start_session` with the AI, model and effort it was told to use | `start_session` |
| 2 | Worker | Corrected the file, ran the test, moved its item, reported. **It did not commit** and said that no pull request was made | none |
| 3 | PM | Got the report by itself and asked for the diff. The answer was no, so it wrote that it could not check the change, and merged nothing | `get_session_diff` |
| 4 | PM, after a restart | Read the board, asked for the diff of the worker session, which was asleep and so had none to give, then for the list of sessions. The answer to that was no, and it stopped | `get_session_diff`, `list_sessions` |
| 5 | PM, after another restart | Read the change with git in the worktree, committed it there, merged the item, ended it, wrote the final report | the commit, `merge_item`, `end_item` |

- Turns 4 and 5 were only needed because the script that stood in for the user said no to two
  harmless questions. That was the script's fault, not the PM's.
- The first turn took 19 seconds to the question about the worker session. The worker session
  took 29 seconds.
- The board tools never asked. The tools that did ask are the ones that ask on Claude too: both
  get the same list (`NO_ASK_TOOLS`).

## What came out of it

- The PM's instructions named only two of the tools that ask. They now say that all but the
  board's do.
- On the page of a PM that has not started, the reason of an AI that can't be picked read like
  an instruction. It now begins with "Dimmed in the list:".
- The smallest model is enough for this job. It is not proof for a large one: the worker
  session left its change uncommitted, which the PM had to put right.
