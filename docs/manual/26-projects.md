<p align="right"><a href="contents.md">☰ Contents</a></p>

# Projects: one repo, many pieces of work

> Status: draft

A **project** is a git repository you open once. It gets a heading in the
[Sessions list](34-sessions-list.md), and a [PM](#the-projects-pm): a session you can hand
whole jobs to. [You can add more PMs](#more-than-one-pm). The project also has the repo's **worktrees**: each one a branch checked out
in its own folder, so that two sessions never have to share one folder. They have a page of
their own: [Worktrees](35-worktrees.md).

## Opening a project

1. In the Sessions list, click **+ project** (or press `Ctrl+Shift+P` and type
   "Open project").
2. Click **Browse…** and pick the repo's folder (any folder inside it works).
3. The dialog lists the worktrees it found. Worktrees you made yourself with
   `git worktree add` are listed too.
4. Change the name if you like, then click **Open project**.

Opening a project starts no session. Under its heading in the list is its
[PM](#the-projects-pm), and that starts when you first write to it. Sessions you already had
open in that repo keep running, and stand under the project from then on, after the PM.

## The project in the Sessions list

The project is a heading that says how it stands, such as **1 needs you · 3 working**. Click it
to fold the project away, and again to open it. Under it are its PMs (it can have
[several](#more-than-one-pm)), each with its running work,
and then your own sessions in the project. All of that is on a page of its own:
[The Sessions list](34-sessions-list.md).

Click the coloured dot to change the project's colour. Double-click the name to rename the
project. **⋯** opens the project's menu, with a [new worktree](35-worktrees.md#making-a-new-worktree)
and **Manage worktrees…** for [all its worktrees](35-worktrees.md#where-you-see-them).

## Putting projects in order

Projects are above your plain sessions in the Sessions list. A new
project goes at the bottom of them. To change the order, either:

- **Drag a project by its heading** (its name) and let go above or below another
  project. A line shows where it will land before you let go.
- Use the project's **⋯** ▸ **Move project up** or **Move project down**. They are
  dimmed at the top and at the bottom, because there is nowhere to go. After a move
  the keyboard stays on the project you moved.

The order is kept when you restart. Removing a project leaves the others where
they were. Projects only move among projects, never between your plain sessions.
A project's PMs, and your own sessions in it, have
[an order of their own](34-sessions-list.md#putting-things-in-order).

## The project's PM

A new project comes with a **PM**. It is a session that runs whole jobs for you, on Claude or on
[another AI](#which-ai-a-pm-runs-on). You
write to it what you want done, such as "tickets 12 to 20". It splits the job into
pieces, gives each piece to a session of its own, checks what comes back, and keeps a
board that shows where everything stands.

![The board of a PM, as a list](img/pm-board-list.png)

The PM is there from the moment you open the project: it has a row under the project's heading
in the Sessions list, with a **PM** badge. Its card is called **PM:** and the project's name. It has not started then,
and **uses none of your plan until you write to it**. Looking at its card does not start it.

You can [add more PMs](#more-than-one-pm), turn a session of your own into one, or have none.
What this page says of "the PM" goes for each of them.

You don't have to use it. Your own sessions in the project work as they always did.

| Word | What it means |
|---|---|
| **Job** | Work you handed over in one message |
| **Item** | One piece of a job, such as one ticket |
| **Worker session** | A session the PM started to work on one item |
| **Stage** | Where an item is, such as *Working*, *QA* (being checked) or *PR* (pull request) |
| **Board** | The page with all the items of a PM's jobs, and their stages. Each PM has its own |
| **Needs you** | The mark on an item whose session asks for your approval or asks you a question |
| **Waiting for you** | The mark on an item that waits for you to do something, with what that is |
| **Stuck** | The mark on an item where something broke, with what that is |
| **To report** | What a worker session does when it has finished, or can't: it tells the PM |

A worker session is an ordinary session. You can open it, read it, type in it and
stop it. Its questions come to you, and you can answer them
[in the PM](#answering-from-the-pm).

Two more pages go with this one, and you need neither to begin:

- [PM session settings](32-pm-session-settings.md): how many sessions run at once, which
  models they use, who checks the work, and what happens to it.
- [Project rules](33-project-rules.md): what one project does its own way, such as a
  `/start-ticket` command of yours.

### Give it a job

1. Click the PM's row under the project in the Sessions list. Its card opens with a message box.
2. Say what you want done, in your own words. All of these work:
   - "The next 10 tickets"
   - "Tickets 12, 13 and 14. Leave the payment code alone."
   - "Write a manual page for every feature that has none"
3. The first time, read the [two things to know first](#two-things-to-know-first), just
   below.

4. Press `Enter`.

![The card of a PM that has not started](img/pm-not-started.png)

Did the work begin in a session of your own? Choose **Hand to the PM…** in that session's
menu, and a briefing of it is put in the PM's message box for you to
[read and send](20-dispatch.md#handing-work-to-the-projects-pm).

The PM starts, puts the job on its board in your words, splits it into items and starts
worker sessions straight away. **Nothing asks you to approve the plan first**, so say in
the message what it should leave alone.

There is no form to fill in. If the job is about tickets or pull requests, the PM has to
be able to reach them, just as an ordinary session does.

**Not every message is a job.** The PM decides which one is new work:

- "Do 14 first", "How is it going?" or "Drop ticket 13" are about what it is doing already.
- "Also do ticket 21" adds an item to the job it belongs to.
- "Now the import tickets" is new work, and a job of its own.

If it takes one for the other, say so. It can put that right.

### Which AI a PM runs on

A PM starts on your default AI, the one new sessions start on ([Settings ▸ AIs](24-ais.md)). If you have
more than one AI set up, you can choose:

- **Before its first message**, with the **AI** menu on the PM's card.
- **After that**, with the [AI chip](25-switching-ais.md) under its message box, at any time, also in
  the middle of a job.

An AI that can't be a PM is dimmed in both, and the reason is there: you have to sign in to it first, it is
not installed, or it cannot pick up a conversation after a restart. PMs you already had stay on the AI they are on.

**When you move a PM to another AI, it stays the PM.** Its board, its jobs and its worker sessions stay as they
are, and they go on working. The new AI gets a summary of the conversation, as with
[any switch](25-switching-ais.md). If a job is open, it also gets where everything stands, with the
reports that came in on the way, and goes on from there. If you paused the work, it gets that when you press **Resume**.

**If the new AI does not start**, the PM and its board are still there. Its card says what is wrong. Put that right
and press **Try again**, or press **Choose another AI…** and go back to the one it was on, which
picks up its own conversation.

**What is different when a PM is not on Claude:**

- **Remote Control is Claude's.** A PM on another AI can't be opened in the Claude app on your phone.
  Its worker sessions on Claude can.
- **The weekly limit.** Each AI has its own, and only the AIs that a PM's board uses pause its work. Switchboard can read
  that of Claude and of Codex. For another AI the board says that the week **cannot be read**, and the work does not
  pause for it. See [Near your weekly limit](#near-your-weekly-limit).
- **If a usage limit stops it in the middle of a job**, it is not tried again by itself when the limit
  resets, as on Claude. Write to it, or move it to another AI.
- **Its model.** The [PM's model and effort](32-pm-session-settings.md) in Settings are for Claude. Another
  AI starts on its own model. Change it under the message box.
- **Commands that start with a slash are Claude's.** The project's
  [wrap-up command](33-project-rules.md#a-finish-command-and-a-wrap-up-command) is not run, and the PM's report says so.
- **An AI you added by hand**: Switchboard cannot limit what it does without asking, whatever mode its card shows. That
  is said where you choose it. The mode only decides what the PM may start and whether its worker sessions on such an AI are
  held, and one that you pick counts at once. Such a PM may also ask you before it writes to its own board.
- **Worker sessions never have more permission than their PM** when the PM, the worker session or both are on another AI than
  Claude. If you move the PM to another AI or give it a stricter mode, that counts for those worker sessions too. One on Claude that is
  running takes the stricter mode when it starts again, and its card shows both modes until then.
- **With the PM and the worker session both on Claude** that is checked only when the worker session is started. If you
  give the PM a stricter mode later, the worker session keeps the mode it has, also after a restart. The same goes for a PM you move back
  to Claude. Change the mode of such a worker session on its own card.

What a PM on Codex asks you is in [A PM on Codex](23-using-codex.md#a-pm-on-codex).

### Give it another while it works

You don't have to wait. A second job goes on the board beside the first, with a number of
its own, and the PM works on both. The number of worker sessions at once is for the
PM, so its two jobs share it. Their items are on the same board, each with a label that says
which job it is from.

### Something for one job only

Say it in the message: "the import tickets, and **wait for me before you merge**". The PM
keeps it with that job, and the board shows it there as **For this job only**. Your
other jobs go on as before. You can still say it, change it or take it back later, in words.

What should count for every job belongs in the [settings](32-pm-session-settings.md), or
for one project in its [rules](33-project-rules.md).

**If you change a setting while a job runs**: who checks the work, what happens to good
work, and the models count straight away, in every job that follows the settings. What a
job took from the *project's rules* when it began, such as its start command, its stages and
who merges, stays as it was. Tell the PM "go by the new rules for this job" and the next
worker session it starts does. One that is running keeps what it was started with.

### Two things to know first

**Good work is merged without asking you.** Switchboard tells the PM to have each item
reviewed by another session, and then to merge its pull request once its *CI* (the tests
your code host runs) is green. It is told to merge nothing else.

- To look at each pull request first, say so in your message. To have that every time, set
  **When an item's work is good** to **Open the pull request and wait for me** in the
  [settings](32-pm-session-settings.md).
- In a repository where Switchboard finds no CI, it waits for you anyway.
- If the project has a [start command](33-project-rules.md), that command decides
  instead.

**An approval nobody answers is declined after five minutes.** The session then goes
on without it. How often you are asked depends on the *mode*:

- The PM starts in the mode you set for
  [new sessions](10-settings.md#new-sessions-start-in), so set that before you first write
  to it. In **ask** you are asked the most, in **auto-edit** less. Later you change it under
  the PM's message box.
- A worker session gets the mode the PM has at that moment, unless you chose a stricter one
  in the settings. If you change the PM's mode, only the worker sessions it starts after
  that get the new one.
- **full-auto** hardly asks at all. Read
  [what it really is](04-approvals-and-autonomy.md#what-full-auto-really-is) first.
- **Keeping the board up to date does not ask you**, in **ask** mode either. A worker session
  says which stage its item is at and makes its report, and the PM puts a job on its board,
  adds items, changes them and reads the board back.
- **What the PM does with other sessions still asks** in **ask** mode: starting a worker
  session, sending it a message and closing it. So does ending an item.

### What to do while it runs

You can leave it alone. Look at the board now and then, and:

- **An item says Needs you, Waiting for you or Stuck:** read why, beside it, and see
  [When an item needs you](#when-an-item-needs-you).
- **You want something changed:** type it to the PM, as to any session.
- **You want no new work started:** press **Pause** on the board.

When every item of a job has ended, the PM writes a final report: what was done, and
what you should try for yourself.

### What it remembers

The PM is one session that goes on and on, so it remembers what you told it earlier, like
any session. The board is the record of the work. If you type `/clear` to it, it forgets
the talk and reads its board again before it goes on: no job is lost.

### More than one PM

One PM can run several jobs beside each other, so you may never need a second one. Add one when
you want two conversations, each with its own work: one for the tickets and one for a big change,
say. Each PM has **a conversation of its own, a board of its own and worker sessions of its own**.

**To add one:** click **+ PM** beside the project's name in the Sessions list.

1. Give it a name. One is filled in for you.
2. Choose where it works: in the main folder, or in one of the project's other
   [worktrees](35-worktrees.md). It can also make a new worktree for a branch: see
   [A PM on a branch of its own](#a-pm-on-a-branch-of-its-own). Its worker sessions get folders of
   their own, wherever it is.
3. Click **Add PM**. Like the first one, it does not start until you write to it.

Each PM has **a row under the project's heading**, with its own work under that. The heading counts
them all together. Drag a PM's row to
[change their order](34-sessions-list.md#putting-things-in-order).

**To make a session of yours a PM:** right-click it in the Sessions list and choose **Make this a
PM**. It keeps its conversation, gets a board, and can start worker sessions from then on. It has
to be in the project's folder or one of its worktrees, on an AI that [can be a PM](#which-ai-a-pm-runs-on).
A session on another AI than Claude is opened again for it, in the same conversation, so wait until it has finished
what it is doing.

**To make a PM a plain session again:** right-click it and choose **Make this a plain session**. It
keeps its conversation. Its board is put away, and is there again if you make it a PM once more.
While it has a job open you can't choose this: let the job finish, or tell the PM to cancel what is
left of it.

**To take a PM out of the list**, right-click it and choose **Remove this PM**. See
[Closing or removing a PM](#closing-or-removing-a-pm). **A project can have no PM at
all.** It then says so under its heading, and **+ PM** adds one again. Switchboard never makes one
by itself where you took them away.

**What to know when there are several:**

- **They don't talk to each other**, and none sees the board of another.
- **A piece of work is for one of them.** If a PM starts an item whose ticket, branch or worktree
  another PM of the project has at work, Switchboard does not start it. The PM is told which PM has
  it, asks you what to do, and marks its own item as waiting for you.
- Two PMs can call different work by the same short number. The PM that is stopped by that adds
  its item again under another one.
- **At once** counts for each PM by itself. Two PMs with 5 each can have 10 worker sessions
  open, and use your plan as fast as 10 sessions do.
- The project's [rules and settings](#project-settings) count for all of them.
- **[Hand to the PM…](20-dispatch.md#handing-work-to-the-projects-pm)** asks which one.

### A PM on a branch of its own

A PM works on the branch its folder is on. For one in the project's main folder nothing is
special: its worker sessions start from the branch
[new worktrees start from](35-worktrees.md#where-new-worktrees-start-from), and their pull
requests go into it.

A PM in a **worktree** has a branch of its own, such as `release/2`. Then:

- **Its worker sessions start from that branch**, from the copy on the remote, fetched first. So
  push what they need. If you or the PM have commits there that are not pushed, the PM is told how
  many when it starts a session.
- **Their pull requests go into that branch**, not into main, also when one of them was started from
  something else. The PM brings the branch itself to main when you ask it to.
- **Your word goes first.** Say "start this one from main", or write it in the
  [project's rules](33-project-rules.md), and the PM does that.
- **Without a remote** there are no pull requests. **Merge into … locally** then merges in the folder
  that has the branch checked out, which is mostly the PM's. That folder has to be clean: while
  something in it is not committed, the menu item is dimmed and says so.
- **The PM can make that merge too**, for a finished item, also when it works in the main folder. It is the
  same merge, so [files that Git ignores are safe](35-worktrees.md#merge-into-main-locally): when one is in
  the way, nothing is merged, and the PM is told which. The merge pushes nothing, keeps the item's branch and
  does not end the item. In **ask** and **auto-edit** you are asked first, unless you chose to always allow it.
  A project with a remote whose merge policy is a pull request gets its pull request as before. If you want an
  item merged on your computer there all the same, say so to the PM. The question you then get shows
  `user_asked: true`, and nothing is pushed. A cancelled item is also merged only when you ask for it.
- **Git hooks do not run for a merge that Switchboard makes**, the PM's or the one in the menu. If your repository
  has a `pre-merge-commit` or `commit-msg` hook, `git merge` in a terminal would run it. The PM's answer names
  the ones that were left out, so that you can check by hand what they check.

To make one, choose **+ PM** in the project's **⋯** menu. At **Works in**, pick a worktree, or
**A new worktree for a branch…** and type the branch:

| The branch is | What happens |
|---|---|
| on your computer | It is checked out in a folder of its own |
| only on the remote | It is fetched, and checked out in a folder of its own |
| not there yet | It is made, from the branch in **Starts from** |
| checked out somewhere already | Nothing: git allows a branch in one folder only. Pick that worktree instead |

The worktree is built in the background, with the project's own setup, and the PM appears when it is
ready. It has not started, and uses none of your plan until you write to it. Switchboard removes the
worktree of a finished item, but **never one that a PM works in**. If you quit Switchboard while the
worktree is being built, the folder can be left without a PM. Choose **+ PM** again and pick that
worktree.

**Did the branch change?** If you switch the PM's folder to another branch or rename it, the PM
is told beside your next message, and starts nothing on the new branch before it knows. If
the branch was deleted, or the folder is on no branch, it starts no new worktree and says why.
It never goes over to main by itself.

**What was started before keeps the old name.** If that branch is gone, Switchboard does not update
those worktrees or open pull requests for them, and says why. Make a branch of the old name again, or
open the pull request yourself into the right branch.

A branch name can have letters, digits and `. _ / + @ -`. With another one, such as `fix/#12`, the PM
starts nothing and tells you. Rename the branch, or tell the PM what to start from.

### Closing or removing a PM

When you close a PM, with the **✕** on its row, on its card or in its menu, Switchboard asks what you
mean:

- **Close for now**: it stops working, and stays in the Sessions list with its conversation and its
  jobs. While it is closed it starts nothing new, and its worker sessions go on by themselves.
  What they report is kept, and the PM gets it by itself when you open it again. The number on its
  row says how many messages wait for it. Point at the row and it says so in words, and the PM's page
  does too. While its work is paused, the PM gets them when that goes on.
- **Remove this PM**: its row goes too, for good.

![The question when you close a PM](img/pm-close.png)

**To open a closed PM again**, click its row. The card says **This PM is closed**. Press **Open this
PM again**. The click on the row alone doesn't start it, and neither does a restart of Switchboard,
also not when its worker sessions still had work to do ([After a restart](#after-a-restart)). To
look at its board and leave it closed, see [The board](#the-board).

This is not the same as **Resume the work**, which lets work go on that you
[paused](#pause-resume-and-stop). If a PM is closed *and* its work is paused, its card says so. **Open this
PM again** then leaves the work paused, and **Resume the work** in its menu does both.

**To remove a PM**, choose **Remove this PM** in that question, in its menu, or on its card
when it is closed. The question says what you lose and what stays:

| | |
|---|---|
| **Goes** | Its row, its card and its board, and a message in its box that you have not sent. The question shows you that message first |
| **Stays** | Its conversation, every file, branch and worktree, and the worker sessions that are still open |
| **An item that is stuck, and a report that was never written** | The question names both. Nobody goes on with the item, and the report is not written any more |
| **Its finished jobs** | They leave the board. The reports that were written are in the conversation, and a copy of each job stays in the folder **jobs**, next to the playbook (**Settings ▸ PM sessions ▸ Show in folder**) |

- **A PM with a job open can't be removed**, also when the job is paused. The question says so. Let
  the job finish, or open the PM and tell it to cancel what is left.
- **To read its conversation again**, open it from the
  [session history](02-sessions.md#opening-a-conversation-you-had-before). It is a plain session then.
- **You can remove the last PM of a project.** **+ PM** adds a new one.
- **A PM you never wrote to** goes from its menu without a question, unless a message waits in its box.

**When a project has no card open**, the PM's card is shown there, alone; with several PMs it is
the first one. So a project you
open for the first time starts with its PM, and one where you closed the last card comes
back to it. If you close the PM's card as well, the project stays empty until you come back
to it. With [Queue](07-workspace.md) as the layout an empty project stays empty, and so does one
that has no PM.

If you remove the project from the list, the PMs you never wrote to go with it. One that has
worked stays in the list as a session, with its board.

### If you used an older version

**From 0.8.167.** Every PM session you had is a PM of its project, with its own board. Any session
could start others then. Now only a PM does.

**From 0.9.0.** That version left each project with one PM, and made plain sessions of the others. They
are PMs again, each with its own jobs back.

See [What the update changed](36-what-changed.md). A PM session whose folder could not be read at that
moment is a PM of no project, with its board. Open its folder as a project, and it is a PM of that project.

The setting **Let sessions start other sessions** is gone, whatever you had chosen.

### The board

Each PM has one board, for all of its jobs. It never ends: when a job is finished, the
board stays for the next one. If the project has several PMs, each board shows the jobs of its
own PM and nothing of the others.

**It is there whether or not the PM is running:**

- **The PM is running:** click the project in the Sessions list, then click the **Board** tab beside its
  conversation.
- **It has not started yet:** the same. Its card has the two tabs **Session** and **Board**.
  Looking starts nothing.
- **You closed it:** right-click the project in the Sessions list and choose **Show the board**.
  The PM stays closed, also when you close and open Switchboard. (A plain click on the project
  shows the closed card, and starts nothing either.) With [several PMs](#more-than-one-pm), right-click
  the row of the PM.
- **It stopped or could not start:** click it, then click **Board**.

While the PM is not running, a line at the top of the board says so. **Open this PM again** on it
starts the PM again. If it has not started yet, the button takes you to its message box.

![The board of a PM that is not running](img/pm-board-not-running.png)

At the top is what counts for all the jobs on it:

- **At once**: how many worker sessions have not reported yet, and how many may be
  open like that. One that waits for your answer counts. Type another number to
  change it for this PM. Nothing is stopped if you lower it.
- **Week**: how much of your plan's weekly limit is used, once Claude has said. When the board uses another AI, there is one for
  each AI it uses, with its name. See [Near your weekly limit](#near-your-weekly-limit).
- **Pause**, **Stop** and **Resume**.

#### Jobs

Under that is **Jobs**: the jobs that are not finished, one line each. A line has the job's
number, your own words, who asked for it, and how many of its items are left. It also says
when items of it need you, are stuck or wait for you, and shows what you said
[for this job only](#something-for-one-job-only). With many jobs the list has its own scroll,
so that the items under it stay in view.

**Click a job to see only its items.** A line then says **Showing only Job 2**. Press **Show
all items** in that line, or click the job again, to see everything. If an item of another job
needs you or waits for you meanwhile, the line says so, so you don't miss it.

![One job shown alone](img/pm-board-one-job.png)

While one job is shown, or when there is only one, you also see what it goes by:

- **Template**: the stages its items go through.
- **Start command**: only there when the job has one. It is the one the next worker
  session is started with.
- **Merge**: what happens to good work. **waits for you (no CI found)** means that
  the job was to merge by itself, but Switchboard found no checks in the project.

#### The items

There is a row for each item, of every job, with:

- its **title**, its number, and a small label with its job, such as **Job 2**. Point at the
  label to read the job's words. If the item has a ticket, click the number to open it.
- its **stage**, and how far along that is.
- its **worker session**. **You're in this one** means that you were the last to
  type a message to it. The PM is told to leave it alone until it reports.
- **Now**: what that session is doing this moment, such as the file it is editing.
- its **pull request**, if there is one.

Items that are your move come first: what needs you, then what is stuck, then what waits for you. Items that have ended come last. They stay on the
board until their whole job is finished and the PM has reported on it.

**Click an item to open its worker session.** If none has started yet, or it has
been closed, the board says so.

When a worker session asks you something, you can answer it on the board too. See
[Answering from the PM](#answering-from-the-pm).

#### List or columns

**List** and **Columns**, at the top right, show the same items. Columns has one
column for each stage. Each project remembers which one you picked.

Two jobs can have different stages. A stage with the same name is then one column, and the
others stand between them in their own order. Click a job to see only its own stages.

![The same board as columns](img/pm-board-columns.png)

#### Its branch, its pull request and its worktree

Each item says **the branch** it is worked on, and **its pull request**: its number
(click it to open the page) and one word for how it stands. In a wide list they have the last
column, **Branch and PR**. In **Columns**, and in a narrow card, they are under the title.

| You see | It means |
|---|---|
| **no PR** | This branch has no pull request yet |
| **draft**, **open** | It is open, as a draft or ready for review |
| **merged** | The work is in |
| **closed** | It was closed without merging |

**Details**, on the same row, says from which branch the item's work **started** and into which
one its **pull request goes**, for items started from version 0.9.1 on. Under that it has the item's
**worktree**: the folder, how it stands against the main branch (or the PM's own, if it has one), who
works in it, and its **⋯** menu. See [Worktrees](35-worktrees.md).

![An item with its details open: the worktree it is worked on in](img/pm-item-worktree.png)

- **Nobody has started on it?** Then there is no branch yet, and no **Details**.
- **The branch goes** when the item's worktree is removed, or when something else is
  being worked on in there by now. **Details** then says that the worktree is gone, and the pull
  request stays.
- **A number without a word** means that GitHub could not say. The words need the GitHub CLI, and are
  as fresh as [the pull request's word on a worktree](35-worktrees.md#how-its-pull-request-stands).

#### An item can go back

Checking often finds something to fix. The item then goes back to an earlier
stage, and that is normal. **Round 2** beside a stage, as in **QA · round 2**,
means that the item is there for the second time.

**Point at the stage** to see every stage the item has been through, and when.
With the keyboard, press `Tab` until you are on it, and `Escape` to close it.

![The stages an item has been through](img/pm-item-stages.png)

An item moves when a session at work on it says so, until that session reports. Every
worker session is asked to do that. If one forgets, its item stays where it is until it is
Done, so trust **Now** over the stage when the two don't fit.

#### In the Sessions list

Each PM has a row under the project's heading. `Ctrl+1` goes to the first one, unless you have
pinned sessions, which count first.

The project's heading says how the work stands, all jobs of all its PMs together:
**1 needs you · 2 waiting for you · 3 working**. What broke or crashed has words of its own there, such as
**1 stuck**. Point at a number that calls you to read which items it means and why, and click it to go
to the first one on its board. Point at
the other words for the rest of the numbers, with several PMs for each of them by name. If some of
them are paused and others are not, the heading says so: **1 PM paused · 3 working**.

**The foot of the list says the same for all your projects together.** An item that its PM left for you
counts there too, also when it has no session, for example when the PM waits for a decision before it
starts.

The items that are still going are under their PM,
one line each: number, title and stage. Click a line to open the worker session. An item
with no session yet, or whose session was closed after it reported, is listed as well; clicking
it shows the board. **An item that has ended leaves the list** and stays on the board.

**A review stands under the item it checks**, one step further in. So
six items being worked on are six lines, whether or not some of
them are being reviewed.

![A project and its running work in the Sessions list](img/pm-row-open.png)

Folded, the project is one line, and still says how it stands. You can also fold one PM's work,
with the small arrow in front of its row: the row then says how that PM's work stands.

![The same project, folded](img/pm-row-folded.png)

### The worker sessions

A worker session is a session like any other, with its own row, worktree and conversation.
You can read it, type to it and stop it. The differences are few:

- **Only a PM starts them**, and only in its own project. If you ask an ordinary session, or
  a worker session, to start one, it tells you that and names the project's PMs. You can still
  start a session yourself, with **+ session** or with
  [Dispatch](20-dispatch.md) from a session's menu.
- **It does not open on your screen.** It gets its line and starts to work, and what you are
  looking at stays in front. **Click its row** to open it, with everything it did so far.
- **Its first message is its task**, as the PM wrote it, with a note on how to report.
- **Its row is a line under the project**, with its item's number, title and stage. Point at it
  for the session's own name. **Go to the session
  that started this** in the row's menu takes you to the PM.
- **It reports once**, to the PM, and never needs your approval for that. If it stops without
  a report, or sits idle for a minute and a half, Switchboard tells the PM.
- **What the PM writes to it goes straight in.** What it writes to the PM, other than its
  report, waits in the PM's message box for you, like any
  [message between sessions](02-sessions.md#sessions-can-message-each-other).
- **The model, the effort and the mode** come from the
  [settings](32-pm-session-settings.md), or from what you tell the PM: "do the docs ticket on
  Haiku". The mode is never looser than the PM's own. If the PM has
  **Allow all (this session)**, a worker session starts with it too, unless its mode is stricter.
- **The AI** is Claude Code, unless you ask for another one. See
  [Worker sessions on another AI](#worker-sessions-on-another-ai).
- **It uses your plan** like a session you start yourself: four of them use about four
  sessions' worth.

If two sessions work in the same folder they can overwrite each other's changes. The PM is told
when it starts one where another is at work.

#### Worker sessions on another AI

Worker sessions run on Claude Code. If you have another AI set up in
[Settings ▸ AIs](24-ais.md), such as Codex, a PM can start one on that instead. **Ask for it
in your own words:**

- "Do ticket 14 with Codex."
- "Let Codex review this one." Works both ways: a session on Claude can check what Codex wrote, and
  the other way round.
- "Do all of these with Codex, on its smallest model."

**The PM uses another AI only when you ask for it**, or when you made it your
[worker default or light option](32-pm-session-settings.md#which-ai-worker-sessions-run-on) or that of
[the project](33-project-rules.md#what-this-project-does-differently). The question about the start then names
the AI. If it can't be used, for example
because you are not signed in, nothing is started. The PM tells you why and which ones you can use now.
It does not take a different one.

**You see which AI is at work** by its icon: on the item on the board, on the session's row, and on its
card. Point at it for the name.

**What is different on Codex:**

- **It asks you before each commit, each push and anything on the internet**, and in **ask** and
  **plan** also before it changes a file. If nobody answers in five minutes, that is a no. So a Codex
  worker you want to leave alone overnight needs a PM in **full-auto**.
  [Its modes in a table](23-using-codex.md#a-worker-session-on-codex).
- **Commands that start with a slash are Claude's.** A project with a
  [start command](33-project-rules.md) can't start its items on Codex. A finish command is not run for
  an item that was done on Codex: that item is marked **Stuck**, and
  [the board says what to do](33-project-rules.md#if-the-finish-command-does-not-get-through). If you move a
  worker that began with a start command to Codex, it goes on in the way the command had begun.
- **Its models are its own.** Name one of Codex's, or none and it uses its default. A name it does not
  have is refused, and the PM gets the list.
- **It uses your Codex plan**, not Claude's. While it is open, the work of its PM also
  [pauses near Codex's weekly limit](#near-your-weekly-limit).

**An AI you added by hand** can only be started by a PM in **full-auto**: Switchboard cannot limit what it
does without asking. If you take the PM out of full-auto later, its sessions on that AI are held:

- One that is in the middle of its work finishes that turn. After that, the PM and Switchboard send it
  nothing. You can still write to it yourself, and the line under its title bar says so.
- Once it has ended, for example because you closed Switchboard, it is not started again. Its card says why.
- **To let it go on**, press **Choose another AI…** on its card. Or set the PM to full-auto, and then press
  **Try again** on the session's card. A PM on Claude takes a new mode only when it starts, so the chip alone is not
  enough there: close it for now, then open it again. A PM on Claude that is in no project, because you took its project
  out of the list, can't be closed for now: set it to full-auto, then quit Switchboard and open it again.
- **If its PM is gone**, because you removed it, moving the session to another AI is the only way.
- **Stop** can't ask it to save its work. The board names the ones that were not asked.
- The PM is told once that they are held, and once when they can go on.

**If you remove an AI from Settings** and a worker session was on it, that session is not moved to another AI
by itself. Its card says which AI it was. Press **Choose another AI…**, or add the AI again. One that is
running when you remove its AI goes on until it ends.

**A worker session you move to another AI yourself**, with the [AI chip](25-switching-ais.md), is told the
same as one that was started there: how to report, and the project's rules. If
you move it to an AI that Switchboard cannot limit, it starts there, and the card says that the PM's limit no
longer holds. From then on it is held like one on an AI you added by hand, unless the PM is in full-auto. If you
pick a mode that allows more than the PM has, the mode goes back and the card says why.

**A second try stays on the AI the last one was on**, unless you say otherwise.

#### Finished ones go to sleep

A worker session that has reported often waits for hours until its item ends, and each one
holds an AI and its helper programs in your computer's memory. So Switchboard lets it sleep:
its programs are ended, and its card, its conversation and its worktree stay.

- **When:** 15 minutes after the last thing that happened in it. It has to have reported, with
  its turn over, nothing running in the background, no question or approval open and nothing
  unsent in its message box. One that is on your screen, or in a window of its own, stays awake.
  So does one that waits for a review it asked for, or whose review is still on its card: **Inject
  findings** or **Got it** ends that, **Mark as seen** does not.
- **One with a timer or a schedule of its own** stays awake too, until that is over, which can take
  weeks. Point at its row: when nothing else keeps it awake, the hint says **Stays awake: it has set a
  timer or a schedule of its own**.
- **What you see:** its row says **sleeping**. It asks nothing of you, and it isn't counted
  anywhere. Its report stands, and the board is as it was.
- **It wakes by itself** when its PM has more for it. The message goes in as soon as it is open
  again, once, and it goes on in the same conversation, model, effort and mode.
- **Work you stopped stays stopped.** While you have paused or stopped the work, or have closed
  the PM, a message that waits wakes nothing, not after a restart either. It stays on the card and
  goes in when you resume the work, or open the PM again. At most 20 messages from other sessions
  wait for one session; your own always go in. When its item has ended, or its PM is
  gone, only you can wake it. Its page says which it is.
- **You can wake it too.** Click its row: a page says that it sleeps. Write in the box there and
  press **Enter**, or press **Wake it** to read the conversation first. Only looking at the page
  wakes nothing. To attach a file or to use **@** and **/**, wake it first.
- **Your PM, the sessions you start yourself, and a worker session you wrote to last** never
  go to sleep.
- **Your PM can read what it said while it sleeps**, except when it runs on an AI that keeps its
  conversations to itself, such as Codex. Then the PM is told that it is asleep and can be read
  once it is awake.
- **It still sleeps after a restart** of Switchboard, and it is closed with its item like any other.
- **What a wake costs:** starting it again uses none of your plan. The first message after a
  long break costs more than usual, because Claude has dropped its
  [prompt cache](02-sessions.md#is-it-cheap-to-come-back-to-the-prompt-cache-countdown) of the
  conversation. The same is true of a session that stayed open that long.

If its row says **cannot wake**, open it: the page says why. Its folder is gone, your plan's usage
limit is reached, or its AI did not start. When a message of its PM waits, the PM is told as well.
What was sent to it is kept and goes in when it wakes. When it was the limit, Switchboard tries again once the limit resets.
When it was the folder, put it back or press **Choose its new folder…**, then **Wake it**.

Rather keep them all open? Turn off **Let finished worker sessions sleep** in
[Settings ▸ PM sessions](32-pm-session-settings.md). Those that sleep already go on sleeping until
they are woken.

#### Closing finished worker sessions

Switchboard closes most of them itself, [when their item ends](#when-an-item-ends). For the
others, right-click the row of the session that started them and choose **Close finished
worker sessions**. The number after it says how many. It is not there when none has finished.

1. Switchboard asks once for all of them.
2. A worktree that would be left with no session in it has a box, **Also remove the
   worktree**. It starts unticked. When the worktree has changes that are not committed, the
   box is greyed out and says why.
3. Press **Close**. The branches are kept, and the conversations stay in History.

One that is still working, has not reported, waits for your answer, has a message it has not
read yet, or that you pinned, is left alone.

If you close a session that has a message it has not read, the question says so, because the
message goes with it. Its PM is told that the message was not delivered.

### When an item needs you

An item that can't go on without you is marked, with the reason beside it. The other items carry on.
The mark says what kind of thing it is:

| Mark | Why | What to do |
|---|---|---|
| **Needs you** | Its session is **asking you a question** | [Answer in the PM](#answering-from-the-pm), or click the item and answer there. It waits as long as it takes |
| **Needs you** | Its session is **waiting for your approval** | Allow or decline, in the same two places, within five minutes |
| **Waiting for you** | There is a **pull request to look at** | Click the pull request's number and read it. If it is good, merge it yourself, then tell the PM. If not, tell the PM what should change |
| **Waiting for you** | **You put it on hold**, or it waits for a sign-in, a decision or steps only you can do | Do what it says, then tell the PM |
| **Stuck** | **Something broke**: its [finish command](33-project-rules.md#if-the-finish-command-does-not-get-through) did not get through, its worktree is gone, or Claude does not have its [start command](33-project-rules.md#if-the-command-is-not-there) | Put it right as the reason says, then tell the PM |

**Where you see it.** On the board, the item's stage makes way for the mark and the reason is written out. In the
Sessions list the item's line has the same word, and the reason shows when you point at the line. The
project's heading counts it, a folded PM's row does too, and so does the foot of the list. **Click such a
count** and the board opens with the item in view. **Needs you** at the top of the list has
only approvals and questions, so an item that waits for you has no line there.

**How it goes away.** Needs you goes by itself once you have answered. In the
other cases the PM takes the mark away, after you told it. When an item is done and
only its [finish command](33-project-rules.md#if-the-finish-command-does-not-get-through)
is stuck, it can't take the mark away before you have written to it.

#### Answering from the PM

You don't have to look for the session that asks. What it asks is shown in the PM
session too, in a violet box:

- in the PM's conversation, just above the message box
- on the board, in the row of the item. With **Columns** picked, it is above the columns.

The top of the box says who asks and what: **2126 page snapshots: 3 questions**, or **2166
review The export: needs your approval** when it is the session that checks the work. Below it are the same choices and
buttons as in that session, and they do the same. **Allow all (this session)** is for that
worker session, not for the others and not for the PM. For how to answer, see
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
- **While the PM is not running**, such as after you closed it, the violet box is
  gone. Answer in the worker sessions, or open the PM again.

When the PM itself asks you something, that is below the violet box and as wide as
the card, as in any session.

**Worker sessions don't pop up.** One you have put away stays away when it finishes a turn,
or while something of its runs in the background. When it asks you something, the PM
comes forward instead, if your setting for
[interruptions](07-workspace.md#when-a-session-interrupts-you) lets a session come forward
at all. The worker session comes back itself when you would not see the question in the PM
session: it is not running, it is behind another tab or in a window you are not in, or it is
open on another view than **Session** or **Board**. A worker session you have never opened is
then only marked in the Sessions list.

**The PM's AI does not see what was asked or what you answered**, and it can't
answer for you. If a session has waited for you for two minutes, it is told that, and whether
it is for an answer or for which tool, as before.

### Pause, Resume and Stop

The buttons are at the top of the board, and they count for that PM: every job on its board.
They are also in the PM's menu: right-click its row in the Sessions list
and choose **Pause the work**, **Stop the work** or **Resume the work**.
**Resume the work** works when the PM is closed too, and opens
it. If it can't be opened, for example because its folder is gone, the work stays paused and
Switchboard says why.

- **Pause**: nothing new is started. Worker sessions that are running carry on.
- **Stop**: the same, and the running worker sessions are also asked to save their
  work, stop and report. No session is ended or closed.
- **Resume**: the work goes on, after a Pause or after a Stop.

![Paused work](img/pm-job-paused.png)

**A pause holds back new work only.** The PM can still finish an item whose
work is ready, and that includes merging it. If you don't want that either, tell it so.

**To end a job for good**, press **Stop**, and then tell the PM to cancel what
is left. It still answers you while the job is stopped.

#### All the PMs of a project

Pausing one PM leaves the others at work. To hold all of them at once, open the menu of the
project (**⋯** on its heading) and choose **Pause all** or **Stop all**, and later **Resume all**.
With the list across the top, right-click the project there. They are there when the project has
more than one PM, and only while they would do something.

**Resume all does not start a PM you had paused by itself.** A message says which one stays paused,
and that PM goes on when you press **Resume** on its own board or in its own menu. If those are
the only paused ones, **Resume all** is dimmed.

#### Near your weekly limit

The work of a PM also pauses by itself when 90% of your plan's weekly limit is used, so that
some is left for you. The board says whose limit it is, how much is used and when it resets. The
work goes on by itself at the reset. To go on sooner, press **Resume**: it is not paused
for that limit again before then. With several PMs, **Resume all** does that for all of them.

Each AI has a limit of its own. The ones that count are those of the AIs the board uses: the AI the PM
runs on, and the AIs of its worker sessions that have not reported yet.

- **A PM on Codex with only Codex worker sessions** is not paused by Claude's limit. With a worker session on
  Claude it is, until that one has reported.
- **When the PM wants a worker session on any other AI** that is near its limit, only that one is not started. The PM is
  told which AI it is and tells you, and goes on with the rest. You can have the item done on another AI, or raise the number
  in the settings. The PM is not called when that limit resets: ask it to go on with the item then.
- **Two limits at once**: the board names both, and the work goes on when both have reset. **Resume** goes past the ones that
  the board names, and no others.

You can change the number, or turn this off, in
[the settings](32-pm-session-settings.md#running-a-job). If an AI has not said how
much is used, nothing is paused for it.

### When an item ends

An item ends in one of three ways. The PM ends it, or you do, by closing its
worker session.

- **Done**: its work is good, and it was merged or left the way you chose. When it waits for you, that is after you merged it and said so.
- **Failed**: a worker session could not do it, or its work was still not right after
  the last round of fixes. Then a second, fresh one took over in the same folder, and
  could not do it either. The board says why in one line.
- **Cancelled**: you told the PM to drop it, or **you closed its worker session
  yourself** before it had reported.

**After a Done item**, its worker sessions are closed and its worktree, the folder
they worked in, is removed. **After a Failed or Cancelled one**, everything stays, so
that you can look. You can change both in the settings.

#### If you close a worker session yourself

Closing the worker session of an item that is being worked on ends that item. The board
says **Cancelled: you closed its session**. The PM is told that it was you: it
starts no other session for the item, and goes on with the rest of the job. The branch
and the worktree stay, whatever you chose in the settings. The one exception is your own
tick: when Switchboard offers **Also remove the worktree** as you close the session, and
you tick it, the worktree goes.

- **To try again**, tell the PM. It adds a new item for it and can carry on from
  what the closed session left.
- **Restarting a session, or switching its AI, is not closing it.** The item stays as it
  is, and the session can still finish and report.
- **Closing a pop-out window** does not end the item either. But the PM only hears
  that the session is no longer running, not why, and it may start another one for the
  item. If you want the work to stop, close the session itself.
- **Close finished worker sessions** never cancels an item. It leaves out a session that
  stopped without a report while its item is still open.
- **After it has reported**, closing it changes nothing about the item.
- **Closing a review** leaves its item open. The PM starts no other review for it
  unless you ask.

#### Your work is not thrown away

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

### When a job is finished

A job is **finished** when every item of it has ended. The PM is then asked for its
final report: what was done, and a numbered list of what to test. If you get a notice
when a session is done, it shows the first line. If the project has a
[wrap-up command](33-project-rules.md), it runs once for that job, just before the report. (If
the job gets more work before the report is written, it runs again when that has ended.)

Each job is reported when its own items have all ended. The others go on.

The PM stays open and waits for you:

- **Ask for more**, such as "also do the footer", or give it something else. That is a new
  job.
- **Ask about it**, such as "why did ticket 13 fail?". It knows.

#### Finished jobs

When the report is there, the job and its items move to **Finished jobs**, under the items on
the board. The one that finished last is first, each with how its items ended. Click one to see its items as
they were left. If a session or a worktree of it is still there, the line says **something was
left open**, and you find it inside. The last 200 are kept.

Switchboard also writes each job to a file that you can read or send to somebody: its items,
their stages and how each one ended. The files are in the folder `jobs`, inside
[the folder with the two texts](32-pm-session-settings.md#editing-them-in-your-own-editor). On
Windows that is `%APPDATA%\switchboard\pm-sessions\jobs`. It is a copy: changing the file
changes nothing in the job.

![Finished jobs under the board](img/pm-past-jobs.png)

### After a restart

You can close Switchboard in the middle of a job, and it may also close for an update
or a crash. Open it again, and the job goes on from where it was. You don't have to
click anything.

- **A worker session that was working** opens again with its whole conversation, and is asked
  to look at what it had done and finish it. If it was waiting for your answer, it is to
  ask you again.
- **A quiet one** opens too, and is sent nothing.
- **One you were the last to type a message to** is yours, and nobody writes to it. Click
  it to go on. The other items don't wait for it.
- **One that can't be opened again** is replaced: the PM is asked to start a new one
  in the same worktree, which keeps what is good and does the rest. That does not count as
  a failed try.

If there is news, the PM gets one message with all of it, and then carries on.

Some jobs wait:

- **The jobs of a PM you closed** wait until you open it again. A restart never opens it, and
  neither does the end of a weekly pause or of a usage limit. A worker session of its that was in
  the middle of something opens again and finishes that, as it would have if Switchboard had stayed
  open, and the quiet ones open beside it. If none was at work, nothing opens. When you open the PM,
  it gets everything in one message.
- **Paused work** stays paused, of the PMs you paused and no others. Right-click the PM's row
  in the Sessions list and choose
  **Resume the work**. You don't have to open the PM first. Work that paused for the
  weekly limit goes on by itself after the reset, or, when you closed its PM, once you open that.
- **A job with no worker session open** waits until you open the PM. So does a final
  report that was cut off.

If a worktree is gone, its item is marked **Stuck** and the others go on. Put the folder back and
open Switchboard again, or tell the PM what to do with the item.

### If something goes wrong with a job

- **It answered, and no job is on the board.** It took your message for a question or a
  remark. Tell it that this is new work.
- **No worker session starts.** See whether the work is paused, and whether **At once** is
  already reached.
- **The PM says that the project's rules can't be used.** The file with the
  [project rules](33-project-rules.md) can't be read, or holds an unfinished merge. No new job
  starts before that is put right, because the PM would not know the project's commands.
- **Your first message came back into the box.** The PM's session could not start, or did not
  take it. The card says why. Send it again when that is put right.
- **An item stays at the same stage.** Read **Now**, or click the item and look. Its
  worker session may not have said that it moved on.
- **The PM says that another PM has the ticket.** Then two PMs of the project were given the same
  work. Decide which of them goes on with it, and tell the other one to cancel its item.
- **The Board tab is missing.** Either this is not a PM, or it is not running.
  Click the PM's row under the project in the Sessions list, and press **Open this PM again** if it
  is closed.
- **The PM did not do as it was told.** What it should do is in two texts that you
  can read and change. See
  [The playbook and the worker brief](32-pm-session-settings.md#the-playbook-and-the-worker-brief).
- **After a restart the work does not go on.** Click the PM. If your plan's limit was used
  up when you opened Switchboard, each session is tried once more when that limit resets. After
  that, click it yourself.

**Good to know:** the PM is an AI, following instructions. It can misread a job, and so can a
worker session. Read the final report and try the result, as you would with anybody's work.

## Project settings

Open them from the project's **⋯** ▸ **Project settings…** (or the link in the
new-worktree dialog). The window has two parts, and one **Save** for both:

- **Worktrees**: how new worktrees are made: what is copied into them, what they share, what
  runs first, where they go and where they start from. See
  [What a new worktree gets](35-worktrees.md#what-a-new-worktree-gets).
- **Project rules**: what the [PM](#the-projects-pm) does differently in this
  project. See [Project rules](33-project-rules.md).

What is under **Worktrees** is saved in the app, not in the repo, and kept when you restart.
**Project rules** are saved in a file in the repo.

## Watching a session's helpers

> Status: draft

Claude can split work up inside one session. You ask it to "look into these
four things", and it starts a **helper** (Claude calls it a subagent) for each
one, sometimes each in its own worktree. The helpers run inside that session, so
they are not sessions of their own, and they are not a PM's
[worker sessions](#the-worker-sessions).

The row of the session says how many there are and how they are doing, such as
**3 helpers: 2 working · 1 done**. Click that line, and each helper gets a slim row of its own
under the session. Click it again to put them away.

- **What it is for**, in the words of the session that started it.
- **A status word** and how long it has been going:
  - **working**: it is doing something now.
  - **done**: it finished. The row stays, so that you can see what happened, until the
    session ends or starts new helpers.
  - **failed**: it reported that it could not finish.
  - **stopped**: it was stopped before it finished.
  - **unknown**: Switchboard lost track of it and can't tell whether it is
    still running. It is never shown as stopped on a guess.
- **The latest thing it did**, or its closing line once it has ended.

**Click a helper's row** to open the session it belongs to, scrolled to that
helper's messages. If the helper has not said anything yet, the session just
opens.

Good to know:

- **The rows are for watching.** You can't type to a helper, stop one or
  answer one from its row. If a helper needs an approval, the question shows
  in the session that started it, as it always has.
- **Helpers end with their session.** Close or restart it and its helper
  rows go.
- **Worktrees a helper made** are in the project's [Manage worktrees window](35-worktrees.md#where-you-see-them)
  too. While no session is in one, it says **Made by** the session and how long ago.

## Taking a project out of the list

**⋯** ▸ **Remove project from the list** only
takes the heading away. No session stops and nothing on disk changes. Your own sessions in it move
to the plain sessions, and each PM that has worked gets a row of its own there.

## Good to know

- **One project per repo.** Opening a repo that is already a project just says so.
- **Projects are saved with your workspace**, not in the repo.

## If something goes wrong

- **"This folder isn't in a git repository"** — pick the repo's folder (or a
  folder inside it). A plain folder can still be used for an ordinary session.
- **"Can't read this repo's worktrees right now"** — git couldn't answer (the
  repo moved, or git isn't installed). The project stays in the list; Switchboard
  tries again when you switch back to the app.
- **You renamed or moved the repo's folder** — open one of its sessions and click
  **Choose its new folder…**. The project follows, with its colour, settings and
  worktrees, and so do its other sessions if you say yes. If nothing shows that
  it is the same repository, you are asked first. See
  [Moving a session to its new folder](11-troubleshooting.md#moving-a-session-to-its-new-folder).
- **A session isn't under the project** — its folder is in another repository, or in none. See
  [The Sessions list](34-sessions-list.md#if-something-goes-wrong).

---

[← Back to Contents](contents.md)
