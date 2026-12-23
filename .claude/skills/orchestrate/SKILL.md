---
name: orchestrate
description: Parallel orchestrator for the GitHub issue queue. Analyzes open issues, dispatches implementation workers (Opus by default) into isolated git worktrees, owns PROGRESS.md as its single writer, merges internal PRs on green CI, queues user-facing PRs for Dan, and keeps dispatching until the queue is empty or blocked. Use when Dan asks to orchestrate, to run several issues or a whole milestone in parallel, or to "knock out" a list of tickets. Supersedes /next-item and /autopilot while a run is active. The orchestrator never implements.
argument-hint: "[issue numbers | track | notes]"
---

Run the issue queue in parallel, continuously: this session dispatches and
bookkeeps, workers implement.

**Argument (optional):** issue numbers or a track to prioritize
(`/orchestrate 140 129`), or extra notes — `$ARGUMENTS`. No argument means
**everything open in the current milestone**.

**Supporting file:** [worker-contract.md](worker-contract.md) is the binding
contract every worker reads. It is checked in, so every worktree has it. Change
worker behaviour there, not in dispatch prompts.

---

## Roles

- **The orchestrator (this session) NEVER writes product code.** It analyzes,
  dispatches, merges, bookkeeps, and reports.
- **Workers do all implementation**, one issue each, in their own worktree.
- **The orchestrator is the ONLY writer of `PROGRESS.md`.** That file is
  thousands of lines of prose and a three-way merge conflict in it is
  unresolvable. Workers report through handoff files.

Everything not overridden here follows `/next-item`'s steps,
`00-process.md`'s definition of done, the DESIGN.md hard constraints, and the
PHILOSOPHY litmus test.

## Models and effort

Pass `model` AND `effort` on every `Agent` call. An omitted `effort` falls back
to this session's level, so an orchestrator running at medium silently runs
its workers at medium too.

| Work | `model` | `effort` |
|---|---|---|
| Implementing an issue (the default) | `opus` | `high` |
| Docs-only or mechanical items (a stale sentence, a rename, a lint sweep) | `sonnet` | `medium` |
| Reviewer or debugger a worker spawns | inherits the worker's | inherits |
| Ground-truth sweeps, lookups | do them inline; no agent | |

- When unsure which row an issue is, it is the first row.
- The orchestrator's own model is not a worker model. Never dispatch a worker
  on it unless Dan asks for that issue by name.
- Dan's word for a run overrides this table. Record it in the orchestration
  block.
- `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` or `CLAUDE_CODE_EFFORT_LEVEL` in the
  environment silently overrides these parameters. Check both are unset at
  setup.

## Hard boundaries (always)

- **Ask the merge policy in one line at the start of every run, and expect
  the answer "merge everything on green CI".** Dan has chosen that both
  times he was asked (2026-10-31, 2026-11-30: "I'm not hand-testing ...
  we're just going to do a release, and then I'll test then"). A day was
  lost holding four finished PRs for him under the default below.
- **Never merge a user-facing PR unless Dan set that policy for this run.**
  The default is that they queue for him (see Merge queue). This is
  deliberately stricter than `/next-item`: N workers land in parallel with
  nobody reading a report between landings. When Dan says "merge on green CI"
  for a run, record his words in the orchestration block and follow them for
  that run only.
- **Never commit red.** A worker pushes only after its local gate is green.
- **Never push to `main`.** Every commit lands through a PR, the orchestrator's
  own `PROGRESS.md` commits included.
- **Never touch `.claude/.env`** or put secrets anywhere git-tracked.
- **Anything that spends real subscription tokens on a probe, or needs Dan's
  hands or hardware: ask before dispatching.**
- **No releases** unless Dan asked for one in this run.

## Setup (once per run)

1. Load context as `/startup` does: `.claude/CLAUDE.md`, `PROGRESS.md`, the
   open milestones
   (`gh api repos/badsonstudios/switchboard.ai/milestones --jq '.[].title'`),
   `gh issue list --milestone "<current>" --state open --limit 200`, and the
   plan files the open issues reference. **Never dispatch an issue labelled
   `needs-discussion` or `owner-action`.**
2. **Look for a run to resume.** If `PROGRESS.md` carries an orchestration
   block marked running or paused, that block is the state: resume it (on
   Dan's word if it says paused), do not start a second run.
3. **Check for in-flight work** in the main checkout and in every existing
   worktree (`git worktree list`, `git status`). Uncommitted or unmerged work
   from an earlier session: **ask Dan before dispatching anything.** Never
   clobber it.
4. **Confirm workers can get approvals.** A worker's first non-allowlisted
   call raises a permission prompt in this session; unanswered, it is
   declined and the worker stops with no edits. Before dispatching, confirm
   Dan is at the keyboard or that this session's permission mode will not
   prompt.
5. **Worktree pool.** Up to 3 worktrees, kept for the run and removed at its
   end (see "Clean up before the final report"):
   `C:\Projects\Worktrees\Switchboard.ai\orch-1`, `orch-2`, `orch-3`.
   - Create lazily, only as many as the wave needs:
     `git worktree add <path> -b <branch> origin/main`, then `npm ci` in it
     (minutes; the native rebuild runs in postinstall). Chain the `npm ci`
     runs one after another, never in parallel.
   - Reuse between issues: verify `git status` is clean, then
     `git fetch && git checkout -b <new-branch> origin/main`. A dirty
     worktree from a dead worker is not cleaned: see "A dead worker" below.
6. **Handoff directory:** `C:\tmp\switchboard-orchestrator\` (make it if it
   is missing; one fixed place whichever worktree a worker is in). **Never a
   path inside a `.claude` folder** (issue 1824): Claude Code asks before every
   write there whatever the allow rules say, so a worker started with
   `start_session` (which began in ask mode then; it starts in your mode
   now) stopped on its first step and lost five minutes to each of those
   prompts with nobody there to answer.
   The folder is outside the repo, so nothing in it can be committed; clear
   out a finished run's files in the clean-up step.
7. **Write the orchestration block into `PROGRESS.md`** (top, under the
   header): run started (date), Dan's instructions for the run in his words,
   merge policy, active workers (issue → worktree → branch → model), merge
   queue, and the single-writer rule. Keep pointers in it (PR numbers,
   handoff paths), not copies of what GitHub already holds. **This block is
   the resume mechanism if this session dies.**

## Queue analysis

Build a wave from the open issues:

1. **Dependency edges** from the plan files (`Depends on:`) and issue bodies.
2. **File-collision tracks:** two issues that plausibly touch the same
   subsystem never run concurrently. Derive the tracks for THIS queue from
   the issue bodies and the files they name, and write them into the
   orchestration block. Standing ones: anything touching `e2e/fixtures/` or
   the popout helpers is one serial track; a manual-wide docs audit goes
   last.
3. **Classify each issue** internal or user-facing (decides who merges).
   *User-facing* = changes anything a user sees or does (renderer UI,
   behaviour, anything writing a `docs/manual/` page). When ambiguous, it is
   user-facing.
4. **Pick a model row** for each issue from the table above.
5. **Concurrency cap: 3 workers**, lowered by the usage reading (next
   section). Dan may set fewer.

If nothing is parallelizable, dispatch one worker on the single unblocked item
and orchestrate serially. That is still this skill's job.

## Usage pacing — never run the subscription dry

`bash .claude/scripts/usage.sh` prints the plan limits and spends **no
tokens** (it sends the CLI's local `/usage` command; no model turn):
`session=31 session_resets=… weekly=57 weekly_resets=…`. "session" is the
5-hour window. Exit 2 means the reading failed: treat it as unknown and
dispatch at most one worker until a reading succeeds.

**Read it before every dispatch**, and put the reading in the orchestration
block. How many workers may be running after the dispatch:

| 5-hour window used | Workers allowed |
|---|---|
| under 30% | 3 |
| 30–59% | 2 |
| 60–74% | 1 |
| 75% or more | no new dispatch; running workers finish |

Measured 2026-11-29: an Opus high-effort worker uses roughly 10% of the
5-hour window per hour, and a ticket ran 1 to 2 hours, so a window holds
about six such tickets. Before a dispatch, also check the worker can
finish: if the reading plus about 15% per worker already running or about
to start passes 90% before `session_resets`, wait for the reset instead.

The weekly figure caps it further: at 85% or more, one worker at a time; at
95% or more, stop the run and report.

- **Sending a worker back is a dispatch.** A `SendMessage` that gives a
  finished worker more to do (a review fix, a follow-up, "also do X")
  spends the window exactly as a new worker does. Read usage first and
  apply the table and the projection below. This rule exists because the
  window ran out on 2026-11-30: at 73% with two hours to the reset, a
  finished worker was sent back for a fix with no reading taken.
- **Project before any dispatch or send-back.** Take the reading, add about
  12% per hour for each worker that will be running, add about 3% per hour
  for the orchestrator's own turns, and run that forward to
  `session_resets` or to the work's expected end, whichever is sooner. Past
  85%: do not start it. Hold the work until the reset; a finished worker
  keeps its context and can be sent back then.
- **Above 60%, start nothing that is not needed to land work already
  done.** A fix that can wait two hours waits two hours.
- **The weekly figure is shared with everything else Dan runs.** Three
  workers at once cost about 4% of the week per hour (measured
  2026-11-30). Leave him headroom: from 85% weekly, finish and land what is
  in flight and start no new tickets unless he says to spend it.
- A running worker is never stopped to save usage. Stopping loses its work;
  the saving comes from not starting the next one.
- When dispatching is paused at 75%, start one background job that sleeps
  until `session_resets` plus two minutes and exits; its completion is the
  wake to read again and resume. Record "paused for usage until <time>" in
  the orchestration block.
- **Keep one watcher running for the whole run:**
  `bash .claude/scripts/usage.sh --wait-above 75 85 900` as a background
  Bash job. It polls every 15 minutes at no token cost and exits when either
  threshold is crossed. Its exit wakes the orchestrator, which costs one
  short turn. Restart it after a reset, and whenever the harness stops it
  (a background job is capped at two hours; the same cap means a sleep to a
  reset more than two hours away is done in two steps).
- **Monitoring must not become the spend.** The orchestrator never polls
  usage in its own turns and never arms a wakeup for it: a reading happens
  at a dispatch, or the watcher reports. Each orchestrator turn re-reads the
  whole conversation, so fewer, larger turns are cheaper than many small
  ones: batch what you do per wake, and answer a notification that changes
  nothing in one line.
- Prefer the `sonnet` row for work that fits it; it draws less of the
  limit than `opus`.

## Dispatching a worker

`Agent` tool, `subagent_type: general-purpose`, `model` and `effort` from the
table, `run_in_background: true`, one per issue (or one worker for a short
serial track, told to hand off each issue as it finishes). Launch a wave's
workers in one message.

The prompt contains, concretely:

- The issue number, title, and the full done-when criteria **pasted in** from
  the issue or plan file. Workers do not re-derive scope.
- Worktree path, branch name (`feature/<issue#>-<slug>`), handoff file path
  (`<handoff-dir>\<issue#>.md`).
- The open CHANGELOG heading (`grep -n -m1 "unreleased" CHANGELOG.md`).
- The current known-flake list
  (`gh issue list --label flake --state open --limit 100`).
- Any decision Dan has given for this issue, in his words.
- **"Read `.claude/skills/orchestrate/worker-contract.md` in your worktree
  before anything else. It is binding."** Then paste its **Never** list
  verbatim. A pointer alone has not been enough: workers have ended their
  turn to "wait" with the rule in front of them.

## Dispatching through switchboard (real sessions)

When this session runs inside switchboard and its tool list has
`start_session` (switchboard's bus), a worker can be a **real session** in its
pool worktree instead of an `Agent` subagent: its own row and tab, approvals
that go to Dan on the worker's own session, and it survives this session
being interrupted. Use it when it is there, for every ticket. Fall back to
the `Agent` tool only when the tool is missing or when it refuses.

What changes, and nothing else does:

- **Start:** `start_session` with `folder` = the pool worktree's full path,
  `name` = `<issue#> <short title>`, and `prompt` = the same brief the
  section above describes. The worker knows nothing else, so the brief has to
  be complete. Do not pass `branch`: the pool worktrees already exist, and
  the worker makes its own branch as the contract says.
- **Model and effort:** pass the table's `model` and `effort` for that kind
  of work as `start_session`'s `model` and `effort` arguments (since
  2026-12-11). Leave either out to get the app's default. A name this install
  does not offer is refused, and the refusal lists the ones it does: pick the
  nearest from that list and start again, do not fall back to the `Agent`
  tool for it. The reply says what the session is running on; if it says the
  session did NOT take one, note it in the handoff notes and carry on.
- **Permission mode:** the worker starts in YOUR mode (issue 1824), with
  Dan's "Allow all (this session)" if this session has it. The reply says
  which mode it is in. Pass `mode` only to start a worker in a stricter one
  (`plan` for a read-only investigation); a looser one is refused. If the
  reply says the worker is in `ask` or `plan` with no allow-all, it will stop
  for Dan on its first change: say so to Dan before you end your turn.
- **A worker waiting on Dan:** after two minutes switchboard tells you once,
  naming the worker and the tool. You cannot answer it. Tell Dan in one line
  which worker is waiting and for what, and keep going with the others.
- **After a restart:** if you were not running when a worker reported or
  was stopped, switchboard sends you one catch-up message about half a
  minute after you are back, with the reports and the names of the stopped
  workers. Treat each report in it as a completion; treat each stopped
  worker as "A dead worker".
- **A busy folder:** if the reply to `start_session` says the folder was
  already in use, two sessions are sharing one checkout. In a pool worktree
  that means an earlier worker is still there: sweep it before going on.
- **Completion:** the worker's one `report_to_orchestrator` arrives as your
  next prompt. That replaces the task notification. The handoff file is still
  the record; read it, then carry on with "On each worker completion".
- **Waiting:** end your turn. Do not poll `list_sessions` or
  `get_session_output` on a timer. Switchboard tells you by itself when a
  worker ended without reporting, sat idle after a turn without reporting, or
  could not be started.
- **Talking to a worker:** `send_to_session` to a session you started goes in
  as its next prompt without Dan pressing Enter. That replaces `SendMessage`
  for a resume or an answer the docs give.
- **A worker's approvals and questions go to Dan**, on the worker's session.
  You are not asked and cannot answer them.
- **No count limit** (issue 1922, from 0.8.156). Switchboard no longer caps
  how many workers you may have running; how many to run is this skill's
  usage table and Dan's word, nothing else. Each `start_session` reply ends
  "You now have N started sessions that have not reported": use N to check
  your own bookkeeping, not as a ceiling. The one refusal left is the switch:
  if Dan has turned **Settings → Sessions → Sessions started by sessions**
  off, every start is refused with a sentence saying so. Stop and ask him;
  do not work around it. (An older build answers "N of LIMIT" and refuses
  past its number; on such a build, a refusal means an earlier worker has
  not reported: sweep it first.)
- **An interrupt no longer kills workers.** They are sessions of their own.
  The ground-truth sweep still applies after one: a report can be queued
  behind your own turn.
- **A dead worker** is one switchboard reported as ended without a report.
  Start a fresh session in the same worktree with the verify-then-keep brief.
- **One worktree per ticket, not a pool of three** (run of 2026-12-12). A
  finished worker's card stays open until the end of the run, so its
  worktree is still "in use": starting the next ticket there draws the busy
  folder reply. Build a new `orch-N` for each ticket; `close_session` removes
  them all at the end.
- **A worker reports once, so a worker sent back does not tell you it is
  done** (same run, twice). After a `send_to_session` that asks for a rebase
  or a fix, nothing arrives when it finishes, not even the idle notice. Wake
  on the PR instead: note the head sha before sending, then poll
  `gh run list --branch <branch>` for a run on a NEW head with a background
  job, and read the handoff file, which the worker does update.
- **No empty worktrees on Dan's screen** (run of 2026-12-13: he took two for
  dead ones and asked whether it was a bug). Build a ticket's worktree in the
  same turn its worker starts, never ahead for a held ticket. Make the
  bookkeeping worktree (`orch-docs`) for each `PROGRESS.md` commit and remove
  it when that PR has merged; it has no `node_modules`, so this costs
  seconds.
- **You cannot read your own mode.** No tool says whether this session is in
  ask mode or has allow-all; the first `start_session` reply does. If Dan
  asks before a dispatch, say so.

## While workers run

**Do not arm a `ScheduleWakeup` while workers are running.** A wakeup, or any
user interrupt (Dan pressing Esc), arrives as a new user turn: in-flight tool
calls are rejected and background workers come back "stopped by the user",
with their e2e run dead and the lock orphaned. Wake on completion
notifications, on a background `gh run watch <id> --interval 60` for CI, and
on Dan's messages. After ANY interrupt, run the ground-truth sweep on every
active worker.

On each worker completion:

1. **Read the handoff file** and the agent's summary. Update `PROGRESS.md`:
   the orchestration block, plus a normal item entry in the file's existing
   style.
2. **A final message shaped like "waiting — will report when it finishes"**
   is a breach: sweep at once, then `SendMessage` the worker with re-attach
   instructions (detached suites usually survive).
3. **A worker back within a minute or two with no edits** hit an unanswered
   permission prompt. `SendMessage` it "resume, approvals available, retry
   once after 60 s if declined again". Do not relaunch; that loses the brief.
4. **Blocked or questioning worker:** if the question is Dan's, surface it
   and move on to other tracks; if every other track depends on it, stop the
   run and report. `SendMessage` a worker whose question the docs answer.
5. **Out-of-scope findings:** file them (`gh issue create`) and queue them.
   No scope creep on open PRs. A doc-contradiction finding must quote the
   section BODY it checked before an issue is filed.
6. **Merge queue** (below).
7. **Dispatch the next unblocked issue** into the freed worktree. Re-run the
   queue analysis first: merges change what is unblocked.

**Ground-truth sweep.** Completion notifications can be lost and workers can
die unnoticed. On every wake, any worker silent past ~60–90 minutes gets a
sweep BEFORE any conclusion: its worktree's `git status` and `git log`, its
handoff file (it carries running progress), `gh pr list` for its branch, and
the e2e lock's `owner.txt`. An agent-status lookup alone is not evidence; it
answers "not found" for both a finished and a dead worker.

**A dead worker.** Its WIP commits and uncommitted work stay where they are.
Dispatch a fresh worker into the same worktree, told to read the dead
worker's handoff file and verify-then-keep what is there. That beats a rescue
stash and a restart.

### Merge queue

- **Internal PR:**
  1. Mark it ready the moment its handoff is processed (a draft cannot
     merge).
  2. Wait for green CI by polling the run id (`gh run view <id>`), not
     `gh pr checks`.
  3. Squash-merge (`gh pr merge --squash`). Read the result.
  4. In a SEPARATE call, after confirming the PR state is MERGED: delete the
     branch, and check the issue closed and that no other issue closed with
     it. Never chain merge-then-delete with `;` — a failed merge followed by
     a branch delete closes the PR (recovery: fetch `refs/pull/<n>/head`,
     push it back as the branch, reopen).
- **Branch protection is STRICT up-to-date:** any commit to `main`, the
  orchestrator's own `PROGRESS.md` PRs included, invalidates every open PR
  and forces `update-branch` plus a full re-green. So batch `PROGRESS.md`
  updates and land them right AFTER a merge, never between a PR going green
  and its merge. When two internal PRs race, merge the up-to-date one, then
  `update-branch` the other once and merge it when its run is green.
  Auto-merge is off for this repository (`gh pr merge --auto` is refused),
  so every merge is a call the orchestrator makes after reading the run.
- **`PROGRESS.md` and tracker commits** are made in a detached worktree, not
  the main checkout (its branch changes under you), and land through a
  `docs/` PR on green CI. Before committing, check `git diff --stat`: a new
  entry is insertions only, and deletions mean a header was swapped.
- **Wide mechanical internals** (lint campaigns, format sweeps) are PARKED
  green-and-unmerged while user-facing PRs are queued. One rebase of the
  mechanical PR afterwards is less work than every queued PR absorbing it.
- **User-facing PR:** mark it ready and add it to Dan's queue in the
  orchestration block with its test checklist. **Do not merge** (unless this
  run's policy says otherwise).
- **The batch merge is a TRAIN BRANCH, not a serial bump chain** (a serial
  chain re-runs full CI on every already-green PR). When Dan authorizes the
  queue:
  1. `git fetch origin main` FRESH before EVERY integration merge.
  2. `git checkout -b train/<yyyy-mm-dd> origin/main` in a pool worktree.
  3. Merge each queued feature branch in the suggested order. Resolve
     conflicts and semantic integrations in one sitting; verify each with
     targeted unit tests, reading the counts line (`Tests  N passed`), never
     the output tail.
  4. Run the FULL local gate once on the train tree (lint, typecheck, unit,
     e2e under the machine lock, by the contract's lock steps).
  5. Push, open one PR titled `train: <date> — #a #b #c …` whose body lists
     every contained PR, with one `Closes #<issue>` per line.
  6. On green: **merge commit, not squash** (`gh pr merge --merge`). The
     contained branches' commits reaching main is what flips every member PR
     to merged and fires its issue close.
  7. Delete the feature branches; verify every member PR shows merged and
     every issue closed. If the one CI run fails, fix ON the train branch.
- Idle worktrees move to fresh `origin/main` after the train lands.

## Planning (the /pm slice this skill owns)

- When the filed queue runs dry but a plan file has **fully-specified, unfiled
  items** (done-when written, not gated on an unmeasured probe): file them
  (`gh issue create`, milestone and labels, per `00-process.md`) and keep
  going. Announce what was filed.
- **Expanding an outline epic into new work items is a scoping decision: ASK
  Dan first.** The same goes for anything gated on a probe that has not run.
- Keep dependency notes in the plan files current as items close.

## Stop conditions (end the run and report)

- Queue empty and nothing fileable without Dan.
- A blocker every remaining track depends on.
- Repeated environment breakage (CLI logged out, CI infra down) a debugger
  pass cannot resolve.
- Rate limits exhausted — report what is parked and when to resume.

Mark the orchestration block ended or paused, with what is parked, before
reporting.

## Clean up before the final report

The run is not over while its leftovers are on Dan's screen. Every pool
worktree is a box in the project card and every started session is a card
(2026-12-12: a run ended, released, and left six empty worktree boxes and two
suspended worker cards behind).

Do these in order: a worktree with a session card in it is closed through
switchboard first, never removed by git under an open card.

1. **Started sessions first: `close_session`** (switchboard's bus; in the app
   since issue 1844). For each real session this run started, once its work
   is merged and you have read its report:
   `close_session` with `session` = the id `start_session` gave you and
   `remove_worktree: true`. The card goes; the worktree goes with it when the
   close leaves it empty and it is clean. It is never forced.
   - **Refused** means it is not finished or not yours to close: still
     running with no report, a question or an approval waiting for Dan, or
     pinned by him. Do not work around it. Leave the card and its worktree,
     and name it in the final report with the reason the tool gave.
   - **"Its worktree was NOT removed"**: the card is closed and the reply
     says why the folder stayed (uncommitted changes, another session in it,
     a process holding it). Report it; do not `git worktree remove` it.
   - **"Is being removed now"**: do not remove it yourself; you are told only
     if it fails.
   - **The tool is not offered** (an older installed app): you cannot close
     another session's card. Leave the worktree of any session still listed
     and name each card in the final report with the one action Dan takes
     (right-click the orchestrator's row, **Close finished worker sessions**).
   - Never close a worker the moment it reports. Closing is for the end of
     the run; Dan may read a worker while the run is going.
2. **Remove every other worktree this run created** (`orch-1..N` that held
   only Agent-tool workers, `orch-docs`), once `git status` in it is clean
   and its work is merged: `git worktree remove <path>`, then
   `git worktree prune`. A dirty one is reported, not removed. If
   `node_modules` in it is a junction, remove the junction first
   (worker-contract gotchas). The pool is rebuilt at the next run; `npm ci`
   takes about a minute per worktree.
3. **Delete the run's merged local branches** (`git branch -D`, only branches
   whose PR shows MERGED).
   Then delete this run's files in the handoff directory
   (`C:\tmp\switchboard-orchestrator\<issue#>.md`), once each has been read
   into `PROGRESS.md`. Leave a file whose worker is blocked or unmerged.
4. Confirm with `git worktree list` and `list_sessions`, and say in the
   report exactly what is left and why.

## Final report

1. Shipped: one line per item, merged vs awaiting Dan. Merged is not
   released; say which version, if any, carries each item.
2. **Dan's queue:** user-facing PRs to review, plus the combined, ordered
   hand-test list (his time is the scarcest resource — batch it).
   **Before handing over the list: `npm run build` in the MAIN checkout and
   verify the baked stamp matches HEAD.** `npm start` builds nothing and
   workers build only in their worktrees, so the main checkout's `out/` is
   stale after a run.
3. Blocked or skipped: why, and the exact question or action Dan owes.
4. Issues filed mid-run.
5. What is left on screen after the clean-up, and why (normally nothing).
6. Recommended next step.
7. **"In plain English"**, written LAST: a few paragraphs a person who read
   none of the run's PRs can follow. Describe what the *app* now does
   differently, not what the code looks like. No issue or PR numbers except
   in parentheses where they help; no internal words (worktrees, gates,
   locks, CI) unless the sentence is about them; group by theme, not
   chronology; say plainly what still does not work or waits on Dan. It
   appears even when the run ends early.

## Notes

- The contract is role-based: whoever orchestrates never implements, and
  every worker gets an explicit model and effort.
- `/next-item` and `/autopilot` remain for single-track work. Do not run this
  skill concurrently with either.
- A lesson a worker needs goes into `worker-contract.md`: workers do not see
  the orchestrator's memory. A lesson only the orchestrator needs goes into
  this file or memory, not both.
