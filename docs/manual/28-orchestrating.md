<p align="right"><a href="contents.md">☰ Contents</a></p>

# Running an orchestrator

> Status: draft

One session can hand work out to other sessions. You ask a session to "knock
out these four tickets in parallel", and instead of doing them itself it
**starts a real session for each one**, each in its own worktree, each with its
own task. The session that hands the work out is the **orchestrator**; the
ones it starts are its **workers**.

A worker started this way is an ordinary session. It has its own row in the
Sessions list, and when you open it you can read it, type to it, stop it and
see its changes. Its approvals and questions come to **you**. It keeps running if
the orchestrator is interrupted or closed.

This is different from the helpers Claude runs inside one session (its
subagents). Those are described in
[Watching an orchestrator's workers](26-projects.md#watching-an-orchestrators-workers):
you can watch them, but they are not sessions.

## Starting a run

1. Open the repo as a project (**+ project**), so Switchboard can make
   worktrees for it. See [Projects](26-projects.md).
2. Start a session in the project's main folder and tell it what you want, for
   example: *"Start a session for each of tickets 12, 13 and 14, each on its
   own branch, and tell me when they have all reported."*
3. The session asks Switchboard to start each worker. For each one you will
   see either:
   - a new worktree being built in the project card (the same progress row you
     get from **New worktree**), and then a session starting in it; or
   - a session starting in a worktree that already exists, if the orchestrator
     named one.

If the orchestrator names a folder that **already has a session running in
it**, the worker is started there anyway. When you start a second session in a
busy folder yourself, Switchboard asks you first; an orchestrator is not asked,
because a question nobody is there to answer would hold the run up. Instead it
is told which sessions were already in that folder, and that sessions sharing
a folder can overwrite each other's changes. If you don't want workers sharing
a folder, tell the orchestrator to give each one its own branch.

**Workers do not open on your screen.** Each one gets its row in the Sessions
list, under the orchestrator, and nothing else: no tab opens for it, and the
session you are looking at stays in front. The worker runs anyway.

To look at a worker, **click its row**. Its session opens like any other, with
the whole conversation so far, including its task and anything it is waiting
for you to answer. From then on it is an ordinary session tab.

A worker you have never opened stays closed when you restart Switchboard. Like
every session you are not looking at when the app starts, it waits to be
resumed until you click it.

In the project card, each worker's worktree box appears **directly under the
orchestrator's worktree**, indented and joined to it by a thin line, in the
order git lists them. The orchestrator's worktree is not moved to the top: it
stays where you put it, and if you move it, its workers' boxes move with it.
When you close the orchestrator, they become ordinary worktree boxes again.
See [Putting worktrees in order inside a project](26-projects.md#putting-worktrees-in-order-inside-a-project).

Each worker's box **arrives folded**, as two lines: the worker's name on top
with its state at the right (*working*, *question*, *waiting for you*…), and
its branch, changes and tags underneath. A worker that needs you is lit in that
state's colour even while folded, so you don't have to open it to see it. Click
a box to open it and see the worker's session; a box you opened stays open,
also after a restart.

If the orchestrator runs in the project's main folder, the workers' boxes hang
under the main folder's box. An orchestrator in another project leaves its
workers' boxes where they would be anyway.

### Choosing the model and effort for a worker

An orchestrator can ask for a worker to run on a particular model and effort,
for example a cheaper model for routine tickets and more effort for a hard
one. Say so in your own words: *"Run the docs ticket on Haiku and the parser
ticket on Opus at high effort."* If you say nothing, a worker runs on your
usual model and effort, as before.

- The worker is switched to that model and effort **before** it is given its
  task, so its first turn already runs on them. Its own model and effort
  chips, under its prompt box, show what it is on, and you can change them
  there like in any session.
- Switchboard checks the names against what your Claude Code actually offers
  (the same list the model picker shows). A name it doesn't offer is refused,
  nothing is started, and the orchestrator is told which names it can use.
  The same goes for an effort level the chosen model doesn't have. An effort
  asked for without a model is for your usual model, which Switchboard can't
  see ahead of time, so it is only refused when no model you have takes it
  (a misspelling, say).
- Switchboard tells the orchestrator what the worker is running on. If a
  worker would not take the model or effort it was given, it still gets its
  task and runs on its usual one, and the orchestrator is told that it did
  not take it.
- The worker keeps its effort when it is restarted (you restart the app, or
  the session is suspended and resumed, or restarted), just like an effort you
  pick by hand on a card: when the worker's session starts again, the level
  is put back before its first prompt runs, even if nobody has its card open.
  An orchestrator can send a restarted worker a message straight away and it
  runs on the effort the worker was started with. Its model is set once, when
  it starts, and after a restart it may go back to your usual model; set it
  again from its chip if it matters.
- An orchestrator can put every worker on your most capable model at the
  highest effort without asking you. If you care what a run costs, say which
  model and effort to use when you start it.

### How much a worker may do without asking

A worker starts in **the same permission mode as the session that started
it**. If your orchestrator is in **auto-edit**, so are its workers; if it is in
**ask**, they ask you about each change, just as it does.

- If you turned on **Allow all (this session)** for the orchestrator, its
  workers start with it too. It shows on each worker's mode chip, under its
  prompt box, and you can take it back there for that worker alone.
- An orchestrator can start a worker in a **stricter** mode than its own, for
  example a worker in **plan** that only reads and proposes. It can never
  start one in a looser mode: Switchboard refuses, starts nothing, and tells
  the orchestrator which modes it may use. From strictest to loosest the
  modes are plan, ask, auto-edit, full-auto.
- A worker started in a stricter mode does not get the orchestrator's
  **Allow all**.
- The mode is taken from what the orchestrator is running in at that moment.
  A mode you have picked on the orchestrator's chip that only applies at its
  next start does not count until then.
- If a worker opens a while after it was asked for (a new worktree can take
  minutes to build), Switchboard checks again at that moment. If you took
  **Allow all** back from the orchestrator in between, or it is in a stricter
  mode by then, the worker gets the stricter of the two.
- An orchestrator in **full-auto** starts **full-auto** workers, as many as
  it decides to, without asking you about any of them. Put an orchestrator in
  full-auto only when you mean that for the whole run.
- A worker's mode is its own after that. Change it on the worker's chip like
  in any session; changing the orchestrator's mode later does not change
  workers already started.

Before you leave a run alone, look at the orchestrator's mode. Workers in
**ask** or **plan** stop for you, and nobody else can answer them.

## What you see

- **On a worker's row:** *started by* and the orchestrator's name. Click those
  words to go to the orchestrator. From the keyboard, open the row's menu
  (the menu key, or Shift+F10) and choose **Go to the session that started
  this**; the same item is in the right-click menu. Once the worker has reported, the row also
  says **reported done**, **reported failed** or **reported blocked**.
- **On the orchestrator's row:** a count of the sessions it started and what
  each is doing, such as **3 sessions started: 1 working · 1 waiting on you ·
  1 done**. While the orchestrator has nothing else to do, it also says
  **waiting on them**.
- **In a worker's conversation:** its first message is the task the
  orchestrator wrote, followed by a short note from Switchboard telling it to
  report back once when it is finished.

The words in the count:

| It says | It means |
|---|---|
| **working** | The worker is in the middle of a turn. |
| **waiting on you** | The worker has an approval or a question open. Answer it on the worker's own session. |
| **idle, no report** | The worker finished a turn and has not reported. It may be done and have forgotten to say so, or it may be stuck. |
| **ended, no report** | The worker's session is no longer running, and it never reported. |
| **done / failed / blocked** | What the worker reported. |

## How the work comes back

Each worker reports **once**, when it has finished or cannot finish. The report
arrives in the orchestrator's conversation as its next message, without you
pressing anything, and the orchestrator carries on from there.

Switchboard also tells the orchestrator, by itself, in three cases:

- a worker's session **ended without reporting**;
- a worker **finished a turn and then sat idle** for a minute and a half
  without reporting. This is said once each time the worker goes quiet after
  doing some work. Closing and reopening the app does not say it again: a
  worker that comes back idle has done nothing new since. If the
  orchestrator's own session is not running at that moment, the notice is
  not lost: it is in the catch-up message the orchestrator gets when it is
  running again (see [Good to know](#good-to-know)), and is still said only
  once;
- a worktree **could not be built**, or its setup command failed.

A finished turn on its own is never treated as a report. Only the worker's own
report, or one of the notices above, reaches the orchestrator.

A worker never needs your approval to make its report. Everything else a
worker does asks you in the usual way, but the report always goes through,
so a run you left alone is not held up at its last step.

## Cleaning up when the work is done

A finished worker stays in the Sessions list until it is closed. Nothing is
closed for you when a worker reports, so you can read what it did first.
There are two ways to tidy up, and both only touch workers that have
**reported** or whose session has **ended**.

**From the orchestrator's row.** Right-click the orchestrator's row (or its
tab) and choose **Close finished workers**. The number after it is how many
would be closed.

1. Switchboard asks once for the lot.
2. If closing them leaves a worktree with no session in it, that worktree is
   listed with a box, **Also remove the worktree**. Every box starts unticked.
   A worktree with uncommitted changes, or one Switchboard could not read, is
   greyed out and says why; it can't be removed from here.
3. Press **Close**. The workers' cards go, and so do the worktrees you
   ticked. The branches are kept. The conversations stay in History.

The item is not in the menu when the session has no finished workers.

**By the orchestrator itself.** An orchestrator can close a worker it started,
and ask for the worktree to be removed with it. Tell it to in your own words:
*"When everything has merged, close your workers and remove their
worktrees."* The same limits apply, and it is never forced: a worktree with
uncommitted changes stays, and the orchestrator is told why.

Either way, these are left alone:

- a worker that is **still working**, or **idle with no report**;
- a worker with an **approval or a question waiting for you**, even if it has
  already reported;
- a worker you have **pinned**;
- any session the orchestrator did not start. An orchestrator can't close
  your own sessions, another orchestrator's workers, or itself.

Once the cards are closed, the count on the orchestrator's row drops them, so
a line like **2 ended, no report** goes away.

## Approvals and questions

A worker's approvals and questions come to you, on the worker's own session,
exactly as for a session you started yourself. The orchestrator can't answer
them for its workers. The orchestrator's row shows **waiting on you** so you
can tell which run is held up.

A worker you have not opened **does not open by itself** when it needs you.
Its row shows that it is waiting on you, it is in the Events list, and you get
the usual sound and notifications. Click the row to open it and answer.
This is so whatever its *needs you* setting says (see
[What a session may do when it needs you](10-settings.md#what-a-session-may-do-when-it-needs-you)).
Once you have opened a worker, that setting applies to it like any other
session.

If a worker has been waiting on you for **two minutes**, Switchboard tells the
orchestrator once, naming the worker and what it is waiting for (which tool
wants approval, or that it asked a question). The orchestrator still can't
answer for you, but it now knows the worker is held up rather than busy, and
it can tell you so or get on with other work. It is told once for each wait,
not over and over.

An approval nobody answers is declined after five minutes and the worker
carries on without it. A question waits until you answer.

## Messages between the orchestrator and its workers

An orchestrator can send a message to a session it started, and that message
goes straight in as the worker's next prompt. You don't have to press Enter on
it. This applies only in that direction and only to sessions it started:

- a worker's messages to the orchestrator (other than its one report) wait in
  the orchestrator's message box for you, like any message between sessions;
- messages to or from any other session are held for you as before.

The usual limit on automatic messages still applies, so two sessions can't
message each other in a loop.

## Turning it off

**Settings → Sessions → Sessions started by sessions** has one switch, **Let
sessions start other sessions**. It is on unless you turn it off.

- **On:** an orchestrator can start as many workers as it decides to. There is
  no number to set. Each time it starts one, Switchboard tells it how many of
  its workers are still running and have not reported, so it can keep count.
- **Off:** no session can start another. A session that tries is told that
  you have turned this off, and does the work itself or asks you. Workers
  that were already running keep running.

The change takes effect at once, without restarting anything, and it is kept
when you close and reopen Switchboard.

Before version 0.8.156 this setting was a number, how many workers one
orchestrator could have running at once (4 unless you changed it). If you had
set a number, it now reads as **on**; if you had chosen **Off**, it is still
off.

## Good to know

- **Every worker uses your subscription**, the same as a session you start
  yourself. Four workers use about four sessions' worth.
- **A worker can only be started inside the orchestrator's own repo:** in one
  of its worktrees, or in a new worktree Switchboard builds for it. It can't
  start a session in some other folder.
- **A worker can't start workers of its own.** Only a session you started
  yourself can start others, so every worker can be traced back to a session
  you started.
- **Quitting Switchboard stops a run.** When you reopen it, sessions come back
  the way they always do. Workers that are not running are left out of the
  count the orchestrator is told until they are running again.
- **An orchestrator is caught up when it comes back.** About half a minute
  after an orchestrator's session is running again (after you reopen
  Switchboard, or restart or reopen that session), Switchboard sends it one
  message if anything changed while it was not running: the report of any
  worker that reported while it was away, the names of workers that are
  not running and never reported, and the names of workers that sat idle
  without reporting while it was away (and are still idle). That message is
  one turn for the
  orchestrator. Each piece of news is sent once, so reopening Switchboard
  again does not repeat it, and an orchestrator with nothing new is sent
  nothing. Closing a worker before then does not lose its news: its report,
  or the fact that it stopped without one, is kept with the orchestrator and
  is in the same message (the worker is marked as closed). Up to 20 closed
  workers' news is kept for each orchestrator; past that, the oldest goes.
  Closing the orchestrator itself drops what was waiting for it.
- **If the project's setup command fails** in a new worktree, the worker is
  not started. The project card shows the failed row with **Start session
  anyway**, **Keep** and **Discard**, as usual. **Start session anyway** starts
  the worker with its task.
- **The "started by" link survives a restart.** After you quit and reopen
  Switchboard, the rows still say who started them and what they reported. A
  report made while the orchestrator's session is not running is kept, and the
  orchestrator is given it when its session is next running.
- **Closing the orchestrator does not close its workers.** They are sessions
  of their own. Close them with **Close finished workers** before you close
  the orchestrator, or one at a time afterwards. See
  [Cleaning up when the work is done](#cleaning-up-when-the-work-is-done).
- **A worktree that never had a session, or whose worker you closed without
  ticking its box,** is removed from the project card. See
  [Projects](26-projects.md).

## If something goes wrong

- **The orchestrator says it can't start a session because the repo is not a
  project.** Open the repo with **+ project**, or tell the orchestrator to use
  a worktree that already exists.
- **The orchestrator says that folder is not a worktree of this repository.**
  It named a folder outside the repo. Workers can only run in the repo's own
  worktrees.
- **A worker shows "idle, no report" and nothing is happening.** Open the
  worker and read where it stopped. Type to it to get it going again, or tell
  the orchestrator to treat that ticket as unfinished.
- **The orchestrator says it can't close a worker.** It says why: the worker
  is still running and has not reported, it has something waiting for you, or
  you pinned it. Answer or unpin the worker, or close it yourself.
- **A worker was closed but its worktree is still there.** It had uncommitted
  changes, another session was working in it, or a program was still holding
  the folder. Remove it from the project card once that is sorted out.
- **The orchestrator uses its built-in helpers instead of starting sessions.**
  Tell it to use Switchboard's `start_session` tool. The built-in helpers are
  still shown, as worker rows in the project card, but they are not sessions.

---

[← Back to Contents](contents.md)
