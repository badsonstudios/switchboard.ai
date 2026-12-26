<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: current

A **PM session** is a Claude session that runs a whole job for you. You say what
you want done, such as "tickets 12 to 20". It splits the job into pieces, gives
each piece to a session of its own, checks what comes back, and keeps a board
that shows where everything stands.

![The board of a PM session, as a list](img/pm-board-list.png)

This page is about using one. Two more pages go with it, and you need neither to
begin:

- [PM session settings](32-pm-session-settings.md): how many sessions run at
  once, which models they use, who checks the work, and what happens to it.
- [Project rules for PM sessions](33-project-rules.md): what one project does its
  own way, such as a `/start-ticket` command of yours.

## The words on this page

| Word | What it means |
|---|---|
| **Job** | All the work you hand over in one go |
| **Item** | One piece of the job, such as one ticket |
| **Worker session** | A session the PM session started to work on one item |
| **Stage** | Where an item is, such as *Working*, *QA* (being checked) or *PR* (pull request) |
| **Board** | The page that shows every item and its stage |
| **Needs you** | The mark on an item that is stuck until you do something |
| **To report** | What a worker session does when it has finished, or can't: it tells the PM session |

A worker session is an ordinary session. You can open it, read it, type in it and
stop it. Its questions come to you, and you can answer them
[in the PM session](#answering-from-the-pm-session).

## Start your first job

**Before you start:**

- Open the repository as a project with **+ project**, if it is not one yet.
  Switchboard then builds a separate folder (a *worktree*) for each item, so the
  worker sessions don't get in each other's way. See [Projects](26-projects.md).
- If the job is about tickets or pull requests, Claude has to be able to reach
  them, just as in an ordinary session.

Then:

1. Press **+ PM** on the project, in the Sessions list. The form opens for that
   project. (There is a **+ PM** at the top of the list too: see
   [Which project it works in](#which-project-it-works-in).)
2. **The job**: say what you want done, in your own words. What you type replaces the
   text that is there. All of these work:
   - "The next 10 tickets"
   - "Tickets 12, 13 and 14. Leave the payment code alone."
   - "Write a manual page for every feature that has none"
3. The first time, read the [two things to know first](#two-things-to-know-first), just
   below.
4. Leave the rest as it is, and press **Start the job** (or `Ctrl+Enter`).

![The form that starts a job](img/pm-job-form.png)

A new session opens with your job in front of it. It splits the job into items
and starts worker sessions straight away. **Nothing asks you to approve the plan
first**, so say in the job what it should leave alone.

### Open one first, and say what to do later

The job box comes with a text already in it: *"I will tell you what to work on here,
and you will manage it. Wait for my first instruction."* You can press **Start the
job** with just that. The PM session then opens and waits: it adds no items and starts
no worker sessions, and its board says **No items yet**. Your first message to it is
the job, and it starts on that at once.

You can also leave the text and add your job under it, such as "Tickets 12, 13 and 14".
Then there is work in the job, and the PM session starts on it straight away.

Either way it is named after its project, such as **Ashenfall PM**. You can
[rename it](02-sessions.md) like any session.

### Which project it works in

**+ PM on a project** always means that project. The form shows its name, and there is
nothing to pick. In a narrow list the button is on the second line of the project's
header. It is also in the project's **⋯** menu, as **New PM session…**.

**+ PM at the top** opens the same form with a **Project** box. It starts on the
project you last clicked, or that of the session you last worked in, whichever was later:

- **clicked** in the Sessions list: the project itself, one of its worktrees, or a session
  in it;
- **worked in**: you went to the session, or clicked or typed in it or on its tab. A
  session in a window of its own counts too.

If that session is in no project, the box starts on the session's own folder. With no
session in front of you and nothing clicked, it starts on your project if you have just
one. If you have several, the box says
**Pick a project or a folder**, and you can't start before you have. **Other folder…**
picks a git repository that is not open as a project.

### Two things to know first

**Good work is merged without asking you.** Switchboard tells the PM session to have
each item reviewed by another session, and then to merge its pull request once its
*CI* (the tests your code host runs) is green. It is told to merge nothing else.

- To look at each pull request first, open **Choices for this job only** in the
  form, and set **When an item's work is good** to **Open the PR and wait for me**.
- In a repository where Switchboard finds no CI, it waits for you anyway.
- If the project has a [start command](33-project-rules.md), that command decides
  instead.

**An approval nobody answers is declined after five minutes.** The session then goes
on without it. How often you are asked depends on the *mode*:

- A new PM session starts in the mode you set for
  [new sessions](10-settings.md#new-sessions-start-in), so set that before you start the
  job. In **ask** you are asked the most, in **auto-edit** less.
- A worker session gets the mode its PM session has at that moment, unless you chose a
  stricter one. If you change the PM session's mode later, under its message box, only
  the worker sessions it starts after that get the new one.
- **full-auto** hardly asks at all, and you can only choose it there, under the message box.
  Read [what it really is](04-approvals-and-autonomy.md#what-full-auto-really-is) first.
- **Keeping the board up to date does not ask you**, in **ask** mode either. A worker session
  says which stage its item is at and makes its report, and the PM session adds items, changes
  them and reads the job back.
- **What a PM session does with other sessions still asks** in **ask** mode: starting a worker
  session, sending it a message and closing it. So does ending an item.

### What to do while it runs

You can leave it alone. Look at the board now and then, and:

- **An item says Needs you:** read why, beside it, and see
  [When an item needs you](#when-an-item-needs-you).
- **You want something changed:** type it to the PM session, as to any session.
  "Do 14 first", "Also do ticket 21" and "Drop ticket 13" all work this way.
- **A command or a choice of the job is not what you want after all:** press
  **Edit the job…** on the board. See [Change a job that is running](#change-a-job-that-is-running).
- **You want no new work started:** press **Pause** on the board.

When every item has ended, the PM session writes a final report: what was done, and
what you should try for yourself.

### The other boxes on the form

- **Stage template**: the stages the board shows. They are listed under the box. **Code**
  suits code, **General** suits writing, and **Simple** only says whether an item is
  done. It does not change who checks the work or what is merged. It starts on the
  project's own template, or on your
  [default template](32-pm-session-settings.md#the-default-template).
- **Worker sessions at once**: how many may run side by side, 1 to 20. It starts
  at 5. Each one uses your plan like a session you start yourself, and a session that
  checks another one's work counts too.
- **Start command**: usually empty. If your project has one, it is filled in
  already. See [Project rules](33-project-rules.md).

**Choices for this job only** opens the rest:

| Box | What it decides |
|---|---|
| **When an item's work is good** | **Merge on green CI**, **Open the PR and wait for me**, or **Leave the branch, no PR** |
| **Who checks an item** | **A separate reviewer**, or **The worker session itself**. Once you pick either, a box appears for how many rounds of fixes it may take |
| **When an item is Done**, **When an item Fails or is Cancelled** | What becomes of its worker session and its worktree. See [When an item ends](#when-an-item-ends) |
| **Worker sessions run on**, **Lighter items run on** | The model, and how hard it thinks (its *effort*). The PM session picks one of the two for each item |
| **Worker session permission mode** | How much a worker session asks you before it acts. It never gets a looser mode than the PM session has |
| **Finish command**, **Wrap-up command** | Commands to run when an item, or the whole job, is over. See [Project rules](33-project-rules.md#a-finish-command-and-a-wrap-up-command) |

A box that begins with **Settings:**, such as **Settings: Merge on green CI**, follows
your [settings](32-pm-session-settings.md), also when you change them while the job
runs. A box that begins with **Project rules:** follows what
[this project does differently](33-project-rules.md#what-this-project-does-differently), as it
is when the job starts. A box you change is fixed for this job, until you
[change it again](#change-a-job-that-is-running). (The form has shorter names for some of
the choices than the settings page. They mean the same.)

## The board

Click the **Board** tab beside the PM session's conversation. Only a PM session
has one, and only while the session is running.

### The top

Your job is at the top, in your own words. Under it:

- **Template**: the stages the items go through.
- **At once**: how many worker sessions have not reported yet, and how many may be
  open like that. One that waits for your answer counts. Type another number to
  change it for this job. Nothing is stopped if you lower it.
- **Start command**: only there when the job has one. It is the one the next worker
  session is started with.
- **Merge**: what happens to good work. **waits for you (no CI found)** means that
  the job was to merge by itself, but Switchboard found no checks in the project.
- **Week**: how much of your plan's weekly limit is used, once Claude has said.

### The items

There is a row for each item, with:

- its **title** and number. If the item has a ticket, click the number to open it.
- its **stage**, and how far along that is.
- its **worker session**. **You're in this one** means that you were the last to
  type a message to it. The PM session is told to leave it alone until it reports.
- **Now**: what that session is doing this moment, such as the file it is editing.
- its **pull request**, if there is one.

Items that need you come first, in amber. Items that have ended come last.

**Click an item to open its worker session.** If none has started yet, or it has
been closed, the board says so.

When a worker session asks you something, you can answer it on the board too. See
[Answering from the PM session](#answering-from-the-pm-session).

### List or columns

**List** and **Columns**, at the top right, show the same items. Columns has one
column for each stage. Each PM session remembers which one you picked.

![The same board as columns](img/pm-board-columns.png)

### An item can go back

Checking often finds something to fix. The item then goes back to an earlier
stage, and that is normal. **Round 2** beside a stage, as in **QA · round 2**,
means that the item is there for the second time.

**Point at the stage** to see every stage the item has been through, and when.
With the keyboard, press `Tab` until you are on it, and `Escape` to close it.

![The stages an item has been through](img/pm-item-stages.png)

An item moves when a session at work on it says so, until that session reports. Every
worker session is asked to do that. If one forgets, its item stays where it is until it is
Done, so trust **Now** over the stage when the two don't fit.

### In the Sessions list

A PM session stands first in its project, with a **PM** tag. Its worker sessions
are under it, each with its item and that item's stage. The line under its name,
and the coloured bar, say how the job stands. They count items, not sessions.

**A review stands under the worker session it reviews**, one step further in. So
six items being worked on are six rows under the PM session, whether or not some of
them are being reviewed. When an item is tried again by a new worker session, each
review stays with the one it was started for. If you close the worker session, its
review moves up to the PM session.

![A PM session and its worker sessions in the Sessions list](img/pm-row-open.png)

Press the small arrow to fold the worker sessions away. The line and the bar stay.
A worker session with a review under it has an arrow of its own. While that one is
folded, the worker session's row says so when the review needs you.

![The same PM session, folded](img/pm-row-folded.png)

## When an item needs you

An item that is stuck until you act is marked **Needs you**, with the reason beside
it. The other items carry on.

| Why | What to do |
|---|---|
| Its session is **asking you a question** | [Answer in the PM session](#answering-from-the-pm-session), or click the item and answer there. It waits as long as it takes |
| Its session is **waiting for your approval** | Allow or decline, in the same two places, within five minutes |
| There is a **pull request to look at** | Click the pull request's number and read it. If it is good, merge it yourself, then tell the PM session. If not, tell the PM session what should change |
| **Anything else**, such as a sign-in or a decision | Do what it says, then tell the PM session |

The mark goes away by itself once you have answered a question or an approval. In the
other two cases the PM session takes it away, after you told it. When an item is done and
only its [finish command](33-project-rules.md#if-the-finish-command-does-not-get-through)
is stuck, it can't take the mark away before you have written to it.

### Answering from the PM session

You don't have to look for the session that asks. What it asks is shown in the PM
session too, in a violet box:

- in the PM session's conversation, just above the message box
- on the board, in the row of the item. With **Columns** picked, it is above the columns.

The top of the box says who asks and what: **2126 page snapshots: 3 questions**, or **2166
review The export: needs your approval** when it is the session that checks the work. Below it are the same choices and
buttons as in that session, and they do the same. **Allow all (this session)** is for that
worker session, not for the others and not for the PM session. For how to answer, see
[Approvals & autonomy](04-approvals-and-autonomy.md).

- **Several at once** wait in line. The oldest is open, with all of its questions. When you
  have answered it, the next one comes. **2 more waiting: 2141, 2172 review** says who is
  behind it. Press a name to answer that one first; the others keep their order. One that
  comes in goes to the end, and nothing you have ticked or typed changes.
- **You are typing:** nothing you typed changes and your cursor stays where it is. `Enter` in
  the message box never answers a worker session.
- **With the keyboard:** press `Shift+Tab` in the message box until the violet box has a
  frame. `Enter` does nothing there. `Tab` then takes you through its buttons. (In a numbered
  or dashed list `Shift+Tab` moves the line instead, so leave the list first.)
- **You answered somewhere else**, such as in the worker session or in
  [Needs you](09-notifications.md#needs-you-everything-that-waits-in-one-place): it goes from here at
  once, without a word. If you press a button at that very moment, your press does nothing,
  and the box says for a few seconds that the request was already answered. The next
  request, if there is one, is not touched by it.
- **The buttons do nothing for a blink** when a request has just come up, or when something
  pushed the box up or down. That is so that a click meant for something else can't allow
  this. What you type always goes in.
- **Not shown in full here:** names the parts of the request that are cut, or that have no
  place in the box, such as `replace_all` (it changes every match in the file). Press **Open
  the session** and read all of it before you answer.
- **More below: scroll to the end** is on the text for as long as the end of it can't be
  seen. Scroll the text itself, with the wheel or the arrow keys. Long lines are wrapped
  here, so nothing runs off to the side.
- **There is too little room here to show this request:** the window or the pane is too low
  to read it in, so there is no **Allow**. Make it taller, or press **Open the session**.
- **While the PM session is not running**, such as after you suspended it, the violet box is
  gone. Answer in the worker sessions, or start the PM session again.

When the PM session itself asks you something, that is below the violet box and as wide as
the card, as in any session.

**Worker sessions don't pop up.** One you have put away stays away when it finishes a turn,
or while something of its runs in the background. When it asks you something, the PM session
comes forward instead, if your setting for
[interruptions](07-workspace.md#when-a-session-interrupts-you) lets a session come forward
at all. The worker session comes back itself when you would not see the question in the PM
session: it is not running, it is behind another tab or in a window you are not in, or it is
open on another view than **Session** or **Board**. A worker session you have never opened is
then only marked in the Sessions list.

**The PM session's AI does not see what was asked or what you answered**, and it can't
answer for you. If a session has waited for you for two minutes, it is told that, and whether
it is for an answer or for which tool, as before.

## Change a job that is running

You don't have to start again because a command was wrong, or because you want to look at
the pull requests yourself after all.

1. Press **Edit the job…** at the top of the board. It is also in the PM session's own
   menu: right-click it in the Sessions list, also when the session is closed.
2. The form of the job opens, filled in with what the job uses now. Change what you want.
3. Press **Save**.

![The form of a job that is running](img/pm-job-edit.png)

**When it counts:** from the next worker session that starts, also when that is the second
try of an item that began before your change. A worker session that is running, or is just
starting, keeps the command, the model and the mode it was started with. What becomes of an
item when it ends goes by your change from then on, for the items that are being worked on
too.

- **The PM session is told**, in one message, what was changed. If it is waiting for your
  answer, or is closed, it hears it when it goes on. If you change nothing, or put
  everything back before it heard, it is told nothing.
- **A box that begins with Settings:** goes on following your settings, whatever else you
  change. Pick **Settings:** in a box to hand it back. A choice that came from the project's
  rules is the job's own by now, so here you see the choice itself.
- **If the project's rules have another command** than the job, the form says which. Press
  **Use it** to take it. Until you do, the job keeps its own.
- **The job's text and its stages** are only shown. To change what the job is, tell the PM
  session. The stages stay, because the items are in them.
- **If the start command makes its own worktrees**, or you change to one that does, see
  [below](#when-you-change-who-makes-the-worktrees).
- **A command that can't be read any more** is shown with what is stored for it. Type
  another one, or press **Use none**.
- **What you typed and did not save** stays in the form when you open it from another
  window, or close the window it was in. **Cancel** throws it away.
- **A paused or stopped job** can be changed too. It stays paused.
- **A finished job** can't. Start a new one.

Only you can change these. The PM session and its worker sessions have no way to change
the job's commands.

### When you change who makes the worktrees

Some start commands [make their own worktrees](33-project-rules.md#when-the-command-makes-its-own-worktree).
If you change to such a command, or away from one, while items are being worked on, each
worktree goes by **who made it**:

- **Switchboard made it:** it is removed when its item ends, if your choice for that says so.
  The usual checks apply, and the board says why one was kept. It also stays while the
  session of a second try is open, because that one may be working in it.
- **The command made it:** Switchboard never removes it. The board goes on saying for which
  items there may be one, also when the job has no such command any more. (It can't tell
  whether the command really made one.) When you no longer need one, press **⋯** on it in the Sessions list and choose **Remove worktree…**.

After you change away from such a command, the PM session is told which open items already
have work in a worktree of the command's, so that a second try carries on there. Switchboard
doesn't know which folder that is, and the PM session looks it up. If the first try failed in
a worktree that Switchboard made, the second try goes back to that one, and is told where the
other work is.

## Pause, Resume and Stop

The buttons are at the top of the board. While a job is paused or stopped, **Resume the job**
is also in the PM session's own menu: right-click it in the Sessions list. That works when the
session is closed too, and opens it. If it can't be opened, for example because its folder is
gone, the job stays paused and Switchboard says why.

- **Pause**: nothing new is started. Worker sessions that are running carry on.
- **Stop**: the same, and the running worker sessions are also asked to save their
  work, stop and report. No session is ended or closed.
- **Resume**: the job goes on, after a Pause or after a Stop.

![A paused job](img/pm-job-paused.png)

**A pause holds back new work only.** The PM session can still finish an item whose
work is ready, and that includes merging it. If you don't want that either, tell it so.

**To end a job for good**, press **Stop**, and then tell the PM session to cancel what
is left. It still answers you while the job is stopped.

### Near your weekly limit

A job also pauses by itself when 90% of your plan's weekly limit is used, so that
some is left for you. The board says how much is used and when the limit resets. The
job goes on by itself at the reset. To go on sooner, press **Resume**: it is not paused
for the limit again before then.

You can change the number, or turn this off, in
[the settings](32-pm-session-settings.md#running-a-job). If Claude has not said how
much is used, nothing is paused.

## When an item ends

An item ends in one of three ways. The PM session ends it, or you do, by closing its
worker session.

- **Done**: its work is good, and it was merged or left the way you chose. With **Open
  the PR and wait for me**, that is after you merged it and said so.
- **Failed**: a worker session could not do it, or its work was still not right after
  the last round of fixes. Then a second, fresh one took over in the same folder, and
  could not do it either. The board says why in one line.
- **Cancelled**: you told the PM session to drop it, or **you closed its worker session
  yourself** before it had reported.

**After a Done item**, its worker sessions are closed and its worktree, the folder
they worked in, is removed. **After a Failed or Cancelled one**, everything stays, so
that you can look. You can change both, in the settings or for one job.

### If you close a worker session yourself

Closing the worker session of an item that is being worked on ends that item. The board
says **Cancelled: you closed its session**. The PM session is told that it was you: it
starts no other session for the item, and goes on with the rest of the job. The branch
and the worktree stay, whatever you chose in the settings. The one exception is your own
tick: when Switchboard offers **Also remove the worktree** as you close the session, and
you tick it, the worktree goes.

- **To try again**, tell the PM session. It adds a new item for it and can carry on from
  what the closed session left.
- **Restarting a session, or switching its AI, is not closing it.** The item stays as it
  is, and the session can still finish and report.
- **Closing a pop-out window** does not end the item either. But the PM session only hears
  that the session is no longer running, not why, and it may start another one for the
  item. If you want the work to stop, close the session itself.
- **Close finished worker sessions** never cancels an item. It leaves out a session that
  stopped without a report while its item is still open.
- **After it has reported**, closing it changes nothing about the item.
- **Closing a review** leaves its item open. The PM session starts no other review for it
  unless you ask.

### Your work is not thrown away

**The branch is always kept**, with every commit on it.

⚠️ **Files that git ignores**, such as `node_modules` or a local `.env`, go with the
folder. If you want to keep such files, choose **Close its worker session and keep the
worktree** in the settings.

These stay whatever you chose, and are yours to close or remove:

- a session **you pinned**
- a session **you were the last to type a message to**. Clicking an answer on a question
  or an approval does not count, but a reply you typed in the message box does
- a session with **something in its message box that you did not send**
- a worktree with **changes that are not committed**, or with a file you have open in
  Switchboard and did not save
- a worktree that is **locked in Git** (`git worktree lock`)
- a worktree that **Switchboard did not make for this job**

A session that is still busy is closed a little later. Whatever stays is on the board
under **Not closed**, with the reason.

## When the job is finished

A job is **finished** when every item has ended. The PM session is then asked for its
final report: what was done, and a numbered list of what to test. If you get a notice
when a session is done, it shows the first line.

The PM session stays open and waits for you:

- **Ask for more**, such as "also do the footer", and the same job opens again.
- **Give it a new job**: right-click the session and choose **Start a job…**. The
  finished one moves to **Past jobs**.
- **Or close it**, as any session.

### Past jobs

Past jobs are under the items on the board, the newest first, each with how its items
ended. Click one to see its board as it was left. The last 20 are kept.

Switchboard also writes each job to a file that you can read or send to somebody: its items,
their stages and how each one ended. The files are in the folder `jobs`, inside
[the folder with the two texts](32-pm-session-settings.md#editing-them-in-your-own-editor). On
Windows that is `%APPDATA%\switchboard\pm-sessions\jobs`. It is a copy: changing the file
changes nothing in the job.

![Past jobs under the board](img/pm-past-jobs.png)

## After a restart

You can close Switchboard in the middle of a job, and it may also close for an update
or a crash. Open it again, and the job goes on from where it was. You don't have to
click anything.

- **A worker session that was working** opens again with its whole conversation, and is asked
  to look at what it had done and finish it. If it was waiting for your answer, it is to
  ask you again.
- **A quiet one** opens too, and is sent nothing.
- **One you were the last to type a message to** is yours, and nobody writes to it. Click
  it to go on. The other items don't wait for it.
- **One that can't be opened again** is replaced: the PM session is asked to start a new one
  in the same worktree, which keeps what is good and does the rest. That does not count as
  a failed try.

If there is news, the PM session gets one message with all of it, and then carries on.

Some jobs wait:

- **A paused job** stays paused. Right-click the PM session in the Sessions list and choose
  **Resume the job**. You don't have to open the session first. A job that paused for the
  weekly limit goes on by itself after the reset.
- **A job with no worker session open** waits until you click its PM session. So does a final
  report that was cut off.

If a worktree is gone, its item needs you and the others go on. Put the folder back and
open Switchboard again, or tell the PM session what to do with the item.

## Using a session you already have

If you have been talking something through with Claude and want to hand it over from
there, turn that session into a PM session. It keeps its conversation and its model.

1. Right-click the session, in the list or on its tab.
2. Choose **Make this a PM session…**, and fill in the form as above. There is no
   **Project** box: the session has a folder already.

It has to be a **Claude** session, and it has to be running. A session that another
session started can't become one.

To make it an ordinary session again, right-click it and choose **Turn off the PM
role**. That is dimmed until every item of its job has ended.

## If something goes wrong

- **No worker session starts.** See whether the job is paused, and whether **At once** is
  already reached. If the repository is not open as a project, open it with
  **+ project** and tell the PM session to go on.
- **An item stays at the same stage.** Read **Now**, or click the item and look. Its
  worker session may not have said that it moved on.
- **The Board tab is missing.** Either this is not a PM session, or it is not running.
  Click it in the Sessions list to open it. If its job is paused, right-click it and choose
  **Resume the job**.
- **The PM session did not do as it was told.** What it should do is in two texts that you
  can read and change. See
  [The playbook and the worker brief](32-pm-session-settings.md#the-playbook-and-the-worker-brief).
- **After a restart the job does not go on.** Click its PM session. If your plan's limit was used
  up when you opened Switchboard, each session is tried once more when that limit resets. After
  that, click it yourself.
- **You closed the form by accident.** What you typed is there when you open it again,
  with the choices you made. The project is not kept: check it before you start. If you
  had not changed the text in the job box, nothing is kept.
- **The form has a job in it that you gave before.** A new session was given that job and
  never began it. The form is set to the project that job was for. Press **Start the job**
  to hand it over again, or empty the job box to drop it. The **+ PM** of another project
  does not show it.

## Good to know

- **A PM session is Claude, following instructions.** It can misread a job, and so can a
  worker session. Read the final report and try the result, as you would with anybody's work.
- **A PM session runs one job at a time.** For two jobs side by side, start two PM
  sessions.
- A PM session may start worker sessions even if you turned off **Let sessions start
  other sessions** in Settings. You gave it a job, and that is how it does it.
- For two or three small things on the side, an ordinary session can start others too.
  See [Sessions that start other sessions](28-orchestrating.md).

---

Next: [PM session settings →](32-pm-session-settings.md)

[← Back to Contents](contents.md)
