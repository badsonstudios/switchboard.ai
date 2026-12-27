<p align="right"><a href="contents.md">☰ Contents</a></p>

# Projects: one repo, many pieces of work

> Status: draft (step 2 of 4; see "Coming next")

A **project** is a git repository you open once. Switchboard lists the repo's
**worktrees** (each one a branch checked out in its own folder) and, under each
worktree, the sessions working in it. That way you can see at a glance which
session is working on which branch, and two sessions never have to share one
folder.

## Opening a project

1. In the Sessions list, click **+ project** (or press `Ctrl+Shift+P` and type
   "Open project").
2. Click **Browse…** and pick the repo's folder (any folder inside it works).
3. The dialog lists the worktrees it found. Worktrees you made yourself with
   `git worktree add` are listed too.
4. Change the name if you like, then click **Open project**.

Opening a project starts no session. Its [PM](#the-projects-pm), the session you can hand a
whole job to, is there as the first row, and starts when you first write to it. Sessions already open in that repo move
under the project in the list; they keep running.

## What the project card shows

This is the **Boxed** look of the list. In the two
[looks with no boxes](02-sessions.md#three-looks-for-the-list) the project's own card
is the same, and inside it a worktree is a line with its branch, with its sessions
under it. The worktree's ⊕ and ⋯ come up when you point at that line.

Each project is a box of its own in the Sessions list. Its left edge is a thick
bar in the project's colour, and the rest of its outline is a thick line a
little brighter than the other outlines in the list (darker, on the light
theme), so you can see at a glance where one project ends and the next begins.
The worktree boxes inside it have a thinner outline.

- **The header:** the project's name and colour, how many worktrees and sessions
  it has, and how many of them need you. Click the dot to change the colour;
  double-click the name to rename it. The header has two buttons: **＋** makes a new worktree, and **⋯**
  opens the project's menu.
- **The project's [PM](#the-projects-pm)**, first in the project, with a **PM** tag.
- **One box per worktree**, named after its branch, with its folder name after
  it when the two differ (hover the name for the full folder). A worktree with
  no branch (git calls it "detached") is named by its folder first, such as
  **orch-docs · detached at 702da43**. Each worktree sits in a
  framed box of its own inside the card, so you can see at a glance which
  sessions belong to which worktree. The box's left edge is in the project's
  colour for the repo's main folder and grey for the other worktrees. The boxes
  follow **Settings ▸ Appearance ▸ Group style**, in a lighter version of how
  that style draws a group. A project with only its main folder still shows it
  as one box.
  - **PRIMARY** marks the repo's main folder.
  - **FOUND** marks a worktree made outside Switchboard. Worktrees Switchboard
    made itself don't have it.
  - **no PR**, **PR open**, **PR merged** and the like say where the branch's
    pull request stands, when the GitHub CLI is signed in. See
    [the pull request label](#the-pull-request-label).
  - **⊕** starts a new session in that worktree's folder.
  - **⋯** ▸ **Open folder in editor** opens that worktree in your editor (the
    one chosen in Settings ▸ General ▸ Editor).
- **The sessions in each worktree**, exactly as they look anywhere else in the
  list. You can drag them to reorder them within their worktree.
- **An empty worktree says where it came from.** A box with no session in it
  tells you which of these it is, so you can tell a worktree that is about to
  be used from one that was forgotten:
  - **Made by *session*, 4 min ago**: a session in Switchboard made this
    worktree, with its own `git worktree add` or by asking Switchboard to build
    one for a session it starts. Click the session's name to go to it.
  - **Found, no session in it. Last used 3 days ago.**: nobody in Switchboard
    is known to have made it, and this is when anything last changed in it (a
    commit, a checkout, a file). Without **Found,** the worktree was made by
    Switchboard itself.
  - **No sessions here yet**: Switchboard knows neither.

  This is for reading only. To get rid of a worktree you no longer need, use
  its **⋯** menu or **Clean up finished worktrees…** (below).

![A project card with three worktree boxes inside it: the main folder with one session, and two worktrees with no sessions yet](img/project-worktree-boxes.png)

## Folding a project or a worktree

You can fold things away at three levels:

- **A whole project:** click the **▼** at the start of the card's header (or
  anywhere on the header). Only the header is left, with its counts and what
  the sessions inside are doing (see below).
- **One worktree:** click the **▼** at the start of the worktree's box (or
  anywhere on the box's top strip). That worktree's sessions are hidden; the
  other worktrees stay as they are.
- **Every worktree in a project:** the card's **⋯** ▸ **Collapse all
  worktrees**. The card stays open with just the worktrees' top strips showing.
  **Expand all worktrees** opens them again. Each is dimmed when there is
  nothing for it to do.

**A folded project still says what its sessions are doing.** After *12
worktrees · 11 sessions* its header says, in this order:

- **"1 needs you"** in yellow, when something inside is waiting on you. This
  always comes first.
- **"3 working"**, with the working mark a working session has, when sessions
  inside are busy. You see it next to "needs you", so a project with one
  question and three running sessions tells you both. The running helpers
  of a session count here too (see
  [Watching a session's helpers](#watching-a-sessions-helpers)),
  so there is one working number, not one for the sessions and another for
  the helpers.
- **"1 waiting"** for a session that finished its turn and is waiting for
  your next prompt. It stays until you give it one, or until you
  [dismiss its "waiting"](02-sessions.md#dismissing-waiting).
- **"calm"** when nothing inside needs you, waits or works, or **"2 in the
  background"** when all that is left is work a session started in the
  background.

These are the same words a folded session group uses (see
[Groups](02-sessions.md)), and the header changes as sessions start and finish,
without opening the card. An open project card leaves this to its sessions'
rows, which are on screen.

A folded worktree still tells you what it is hiding, on two lines:

- **The first line says whose it is.** With one session in it, that is the
  session's full name, with its state at the right in the state's colour
  (*working*, *question*, *waiting for you* and so on, the same word its row
  uses). With several, it says how many (*2 sessions*), how many need you, and
  what the rest are doing, in the same words as a folded project (*1 working*,
  *calm*); hover the box to see their names.
- **The second line is the rest, quieter:** the branch name, its ↑ahead
  ↓behind and +added −removed numbers, the **PRIMARY** or **FOUND** tag, and
  the box's **⊕** and **⋯** buttons. A long branch name is shortened here, and
  when there is little room for it the buttons go below; hover the box for the
  whole branch and folder.

A folded box whose session needs you is lit the way its row would be: a bar in
the state's colour at the box's edge, the name in bold. If a session in it is
waiting for an approval, the worktree's top strip also gets the same pulsing
ring the session's row would have. A folded project card does the same on its
header. A folded worktree with no sessions keeps its branch name on top, with
*no sessions* under it. A worktree that is still being built stays in view
whatever is folded.

**A worker session's worktree starts folded.** When the PM starts a worker
session in a worktree, that worktree's box arrives folded, so a run with several
worker sessions takes a few lines instead of filling the column. Click it to
open it. Each box you open or fold yourself stays that way. When a different
worker session later starts in the same folder, its box starts folded again. See
[The worker sessions](#the-worker-sessions).

Folds are kept when you restart. If a worktree is removed, its fold is
forgotten with it.

To fold all your projects at once, or everything in the list, see
[Folding many cards at once](07-workspace.md#folding-many-cards-at-once).

## Putting projects in order

Project cards sit at the top of the Sessions list, above your groups. A new
project goes at the bottom of them. To change the order, either:

- **Drag a card by its header** (its name) and let go above or below another
  project card. A line shows where it will land before you let go.
- Use the card's **⋯** ▸ **Move project up** or **Move project down**. The top
  card's **Move project up** and the bottom card's **Move project down** are
  dimmed, because there is nowhere to go. After a move the keyboard stays on
  the card you moved.

The order is kept when you restart. Removing a project leaves the others where
they were. Projects only move among projects: you can't drop one between your
groups, or a group between your projects, and dragging a session inside a card
still just reorders that session within its worktree. Projects gathered into a
[project group](#grouping-projects) move as described there.

## Putting worktrees in order inside a project

Inside a project card, the worktree boxes start in the order git lists them:
the main folder first, then the others. You can move your own worktrees up and
down, for example to put the worktree you are in most above the others:

- **Drag a worktree by its top strip** (its branch name) and let go on the top
  or bottom half of another worktree in the same card. A line shows where it
  will land before you let go.
- Use the worktree's **⋯** ▸ **Move worktree up** or **Move worktree down**.
  They are dimmed at the top and the bottom. After a move the keyboard stays on
  the worktree you moved.

Good to know:

- The order is kept per project, and kept when you restart. A project you have
  never reordered looks exactly as it always did.
- A worktree that appears later (one you make, or one found on disk) goes at
  the bottom. A removed worktree simply drops out.
- The main folder moves like any other worktree.
- A worktree can't be dragged into another project.
- **Worktrees of worker sessions are placed for you.** A worktree that holds
  only sessions another session started has no Move items and can't be dragged.
  It sits **directly under the worktree of the session that started them** (the
  *starter* below), a little indented, with a thin line joining the two boxes,
  so the card reads top-down as "this one runs those". Hover its strip to see
  whose it is.
  - The starter's worktree stays wherever you put it. Move it (drag, or
    **Move worktree up / down**) and the worktrees of its worker sessions come
    along.
  - A line showing where a dragged worktree will land never falls between a
    starter and its worker sessions: "below the starter" means below the last
    one of them.
  - A worktree whose sessions were started from one of those stands under that
    one in turn, one step further in. After three levels the steps stop, and in a
    very narrow list they are smaller, so the names keep their room.
  - The box of such a worktree starts folded, showing the worker session's name
    and state (see [Folding a project or a worktree](#folding-a-project-or-a-worktree)).
    Folding the starter's worktree folds only that box; the others stay as they
    were, and each folds on its own.
  - A worktree with worker sessions of two different starters, or of a starter
    in another project, is not indented. It stays just after the worktree it
    follows in git's list.
  - A session started in the **same** worktree as its starter has no box of its
    own to indent. It is a row under the starter's row, with an arrow to fold it:
    see [Sessions under other sessions](02-sessions.md#sessions-under-other-sessions).
  - When the starter is closed, the worktree moves up to the session above it. If
    there is none, or you start a session of your own in such a worktree, it
    becomes an ordinary worktree: no indent, it goes to the bottom, and you can
    move it.
- With [the sessions across the top](07-workspace.md#listing-sessions-across-the-top-instead),
  a project is one pill with no worktree boxes inside, so there is nothing to
  drag there. Its sessions are listed in your worktree order.

## Grouping projects

Some products are several repos: one product, three projects. A **project
group** puts those projects under one heading that folds and opens with one
click, so three project cards become one line.

Nothing changes in the list until you make your first one.

**To make a project group:** open a project's **⋯** menu. Under **Project
group**, choose **New project group…**, type a name and press Enter. The
project is now under a heading with that name. Press Esc instead to make
nothing. There is no button for this at the top of the list on purpose; the
menu is the only place.

**To add more projects to it,** either:

- open another project's **⋯** and pick the group's name under **Project
  group**, or
- drag the project's card by its name and let go on the lower half of the
  group's heading. The heading gets a ring to show the project will join.
  (Let go on the upper half instead, where a line shows, and the project goes
  just above the group without joining it.)

**To take a project out,** pick **None** under **Project group** in its **⋯**
menu, or drag its card onto the bar that closes the group (it lands just below
the group) or next to a project that is not in a group. A project can be in one
project group at most.

**What you see.** The heading shows the group's name and how many sessions its
projects have between them. Under it are the project cards, exactly as they
were: they are not indented and not boxed again. A bar in the group's colour
under the last card shows where the group ends. Each project keeps its own
colour; the group's colour is only on the heading and that bar.

**Folded,** the group is one line: its name, how many projects and sessions it
holds, and how many sessions **need you**. A session waiting for an approval
rings the folded heading the way it rings a folded project card, so folding
never hides a session that wants you. Hover the heading for a list of the
projects in it and each one's session count. When you open the group again,
each project card is folded or open as you left it.

**The heading's own ⋯ menu** (or right-click the heading; from the keyboard,
Tab to the heading's arrow and press the Menu key or Shift+F10):

- **Rename project group**. Double-clicking the name does the same.
- **Next colour** steps the group through the same colours groups use.
- **Move project up** / **Move project down** move the whole group past the
  project or group next to it.
- **Remove project group** deletes the heading only. Its projects stay in the
  list where the group was.

**Order.** Project groups and loose projects share one order. Drag a group by
its heading, or a project by its name, and a line shows where it will land.
Inside a group, **Move project up** and **Move project down** move a project
among that group's projects and stop at its ends.

**Good to know**

- **A project group with nothing in it goes away.** Take out its last project,
  or remove that project from the list, and the heading disappears. This is
  different from the groups you make for sessions, which stay when empty.
- Project groups hold projects, and the groups further down the list hold
  sessions. They never mix: a session can't go in a project group, and a
  project can't go in a session group. A project group can't hold another
  project group.
- **Collapse all projects**, **Collapse everything**, **Expand everything** and
  the **PROJECTS** heading fold and open project groups along with the cards.
- **The strip across the top** shows a project group as one pill. Its list
  shows each project's name with that project's sessions under it.
- The look of the heading is a setting with three choices: see
  [Settings › Project group style](10-settings.md#project-group-style).
- With **Group colours** switched off in Settings, project groups are drawn in
  grey like the others.
- The group, what is in it, the order and what is folded are all kept when you
  restart.

**If something goes wrong**

- *The Project group section is missing from the ⋯ menu.* You are on a
  worktree's or a session's menu. It is on the project card's own **⋯**, at
  the right end of the line with the project's name.
- *I dropped a project on a heading and nothing happened.* It is already in
  that group. To move it within the group, drop it above or below another
  project card in the group.
- *I dropped a project on a heading and it landed above the group instead of
  in it.* You let go on the upper half of the heading. Aim for the lower half,
  and let go when the heading shows a ring.
- *My group vanished.* Its last project was taken out or removed. Make it
  again from any project's **⋯** menu.

## The project's PM

Every project has one **PM**. It is a Claude session that runs whole jobs for you. You
write to it what you want done, such as "tickets 12 to 20". It splits the job into
pieces, gives each piece to a session of its own, checks what comes back, and keeps a
board that shows where everything stands.

![The board of a PM, as a list](img/pm-board-list.png)

The PM is there from the moment you open the project: the first row in it, called
**PM:** and the project's name. It has not started then, and **uses none of your plan
until you write to it**. Looking at its card does not start it. You can't make a second
one, and no other session can become one.

You don't have to use it. Your own sessions in the project work as they always did.

| Word | What it means |
|---|---|
| **Job** | Work you handed over in one message |
| **Item** | One piece of a job, such as one ticket |
| **Worker session** | A session the PM started to work on one item |
| **Stage** | Where an item is, such as *Working*, *QA* (being checked) or *PR* (pull request) |
| **Board** | The page with all the items of the project's jobs, and their stages. A project has one |
| **Needs you** | The mark on an item that is stuck until you do something |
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

1. Click the project's **PM** in the Sessions list. Its card opens with a message box.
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

There is no form to fill in. If the job is about tickets or pull requests, Claude has to
be able to reach them, just as in an ordinary session.

**Not every message is a job.** The PM decides which one is new work:

- "Do 14 first", "How is it going?" or "Drop ticket 13" are about what it is doing already.
- "Also do ticket 21" adds an item to the job it belongs to.
- "Now the import tickets" is new work, and a job of its own.

If it takes one for the other, say so. It can put that right.

### Give it another while it works

You don't have to wait. A second job goes on the board beside the first, with a number of
its own, and the PM works on both. The number of worker sessions at once is for the
project, so two jobs share it. Their items are on the same board, each with a label that says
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

- **An item says Needs you:** read why, beside it, and see
  [When an item needs you](#when-an-item-needs-you).
- **You want something changed:** type it to the PM, as to any session.
- **You want no new work started:** press **Pause** on the board.

When every item of a job has ended, the PM writes a final report: what was done, and
what you should try for yourself.

### What it remembers

The PM is one session that goes on and on, so it remembers what you told it earlier, like
any session. The board is the record of the work. If you type `/clear` to it, it forgets
the talk and reads its board again before it goes on: no job is lost.

### Closing the PM

You can close its card like any other. That stops its session and puts the card away. The
PM, its conversation and its board stay in the project: click it to go on. While it is
closed it starts nothing new, and its worker sessions go on by themselves. To look at the
board without starting the PM, see [The board](#the-board).

**When a project has no card open**, the PM's card is shown there, alone. So a project you
open for the first time starts with its PM, and one where you closed the last card comes
back to it. If you close the PM's card as well, the project stays empty until you come back
to it. With [Queue](07-workspace.md) as the layout an empty project stays empty.

If you remove the project from the list, a PM you never wrote to goes with it. One that has
worked stays in the list as a session, with its board.

### If you had PM sessions before

In earlier versions you could make as many PM sessions as you liked. They are all still
there, with their jobs, and they still work. One of them is the project's PM: the one
with a job open, or else the one with the latest job. A PM session outside every project
stays as it is too.

### If an ordinary session started others before

Up to version 0.8.167 any session could start worker sessions. Now only a PM does. A
session that had already started some keeps them:

- **They go on**, and nothing is closed. Their rows still say **started by**, and later
  **reported done**, **failed** or **blocked**. The row of the session that started them
  still counts them: **3 sessions started: 1 working · 1
  waiting on you · 1 done**.
- **Their reports still arrive** in the session that started them. When that session is not
  running, a report waits for it, and it gets the report once it runs again.
- **It can still write to them and close them**, and so can you: right-click its row and
  choose **Close finished worker sessions**. What it writes to them goes straight in. If you
  had **Let sessions start other sessions** off, those messages used to wait for your Enter.
- **It can't start another.** When it tries, it is told that only a PM does that, and what
  this project's PM is called. It then does the work itself or tells you. Give the rest of
  a list to the PM: it starts worker sessions for it.

The setting **Let sessions start other sessions** is gone, whatever you had chosen.

### The board

Each project has one board, for all of its jobs. It never ends: when a job is finished, the
board stays for the next one.

**It is there whether or not the PM is running:**

- **The PM is running:** click it in the Sessions list, then click the **Board** tab beside its
  conversation.
- **It has not started yet:** the same. Its card has the two tabs **Session** and **Board**.
  Looking starts nothing.
- **You closed it:** right-click it in the Sessions list and choose **Show the board**. It stays
  closed, also when you close and open Switchboard. (A plain click on it starts it again.)
- **It stopped or could not start:** click it, then click **Board**.

While the PM is not running, a line at the top of the board says so. **Start the PM** on it
starts the PM again. If it has not started yet, the button takes you to its message box.

![The board of a PM that is not running](img/pm-board-not-running.png)

At the top is what counts for the whole project:

- **At once**: how many worker sessions have not reported yet, and how many may be
  open like that. One that waits for your answer counts. Type another number to
  change it for this project. Nothing is stopped if you lower it.
- **Week**: how much of your plan's weekly limit is used, once Claude has said.
- **Pause**, **Stop** and **Resume**.

#### Jobs

Under that is **Jobs**: the jobs that are not finished, one line each. A line has the job's
number, your own words, who asked for it, and how many of its items are left. It also says
when items of it need you, and shows what you said
[for this job only](#something-for-one-job-only). With many jobs the list has its own scroll,
so that the items under it stay in view.

**Click a job to see only its items.** A line then says **Showing only Job 2**. Press **Show
all items** in that line, or click the job again, to see everything. If an item of another job
needs you meanwhile, the line says so, so you don't miss it.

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

Items that need you come first, in amber. Items that have ended come last. They stay on the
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

The PM stands first in its project, with a **PM** tag, so `Ctrl+1` goes to it unless you have
pinned sessions, which count first. Its worker sessions are under it, each with its item and that item's stage. The line under its name,
and the coloured bar, say how the work stands, all jobs together. They count items, not sessions.

**A review stands under the worker session it reviews**, one step further in. So
six items being worked on are six rows under the PM, whether or not some of
them are being reviewed. When an item is tried again by a new worker session, each
review stays with the one it was started for. If you close the worker session, its
review moves up to the PM.

![A PM and its worker sessions in the Sessions list](img/pm-row-open.png)

Press the small arrow to fold the worker sessions away. The line and the bar stay.
A worker session with a review under it has an arrow of its own. While that one is
folded, the worker session's row says so when the review needs you.

![The same PM, folded](img/pm-row-folded.png)

### The worker sessions

A worker session is a session like any other, with its own row, worktree and conversation.
You can read it, type to it and stop it. The differences are few:

- **Only a PM starts them**, and only in its own project. If you ask an ordinary session, or
  a worker session, to start one, it tells you that and names the project's PM. You can still
  start a session yourself, with **＋** or with
  [Dispatch](20-dispatch.md) from a session's menu.
- **It does not open on your screen.** It gets its row and starts to work, and what you are
  looking at stays in front. **Click its row** to open it, with everything it did so far.
- **Its first message is its task**, as the PM wrote it, with a note on how to report.
- **Its row stands under the PM**, with its item and that item's stage. **Go to the session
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
- **It uses your plan** like a session you start yourself: four of them use about four
  sessions' worth.

If two sessions work in the same folder they can overwrite each other's changes. The PM is told
when it starts one where another is at work.

#### Closing finished worker sessions

Switchboard closes most of them itself, [when their item ends](#when-an-item-ends). For the
others, right-click the row of the session that started them and choose **Close finished
worker sessions**. The number after it says how many. It is not there when none has finished.

1. Switchboard asks once for all of them.
2. A worktree that would be left with no session in it has a box, **Also remove the
   worktree**. It starts unticked. When the worktree has changes that are not committed, the
   box is greyed out and says why.
3. Press **Close**. The branches are kept, and the conversations stay in History.

One that is still working, has not reported, waits for your answer, or that you pinned, is
left alone.

### When an item needs you

An item that is stuck until you act is marked **Needs you**, with the reason beside
it. The other items carry on.

| Why | What to do |
|---|---|
| Its session is **asking you a question** | [Answer in the PM](#answering-from-the-pm), or click the item and answer there. It waits as long as it takes |
| Its session is **waiting for your approval** | Allow or decline, in the same two places, within five minutes |
| There is a **pull request to look at** | Click the pull request's number and read it. If it is good, merge it yourself, then tell the PM. If not, tell the PM what should change |
| **Anything else**, such as a sign-in or a decision | Do what it says, then tell the PM |

The mark goes away by itself once you have answered a question or an approval. In the
other two cases the PM takes it away, after you told it. When an item is done and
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
- **While the PM is not running**, such as after you suspended it, the violet box is
  gone. Answer in the worker sessions, or start the PM again.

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

The buttons are at the top of the board, and they count for the whole project: every job on
the board. While the work is paused or stopped, **Resume the work** is also in the PM's own
menu: right-click it in the Sessions list. That works when the PM is closed too, and opens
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

#### Near your weekly limit

The work also pauses by itself when 90% of your plan's weekly limit is used, so that
some is left for you. The board says how much is used and when the limit resets. The
work goes on by itself at the reset. To go on sooner, press **Resume**: it is not paused
for the limit again before then.

You can change the number, or turn this off, in
[the settings](32-pm-session-settings.md#running-a-job). If Claude has not said how
much is used, nothing is paused.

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

- **Paused work** stays paused. Right-click the PM in the Sessions list and choose
  **Resume the work**. You don't have to open the PM first. Work that paused for the
  weekly limit goes on by itself after the reset.
- **A job with no worker session open** waits until you click the PM. So does a final
  report that was cut off.

If a worktree is gone, its item needs you and the others go on. Put the folder back and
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
- **The Board tab is missing.** Either this is not the PM, or it is not running.
  Click it in the Sessions list to open it.
- **The PM did not do as it was told.** What it should do is in two texts that you
  can read and change. See
  [The playbook and the worker brief](32-pm-session-settings.md#the-playbook-and-the-worker-brief).
- **After a restart the work does not go on.** Click the PM. If your plan's limit was used
  up when you opened Switchboard, each session is tried once more when that limit resets. After
  that, click it yourself.

**Good to know:** the PM is Claude, following instructions. It can misread a job, and so can a
worker session. Read the final report and try the result, as you would with anybody's work.

## Making a new worktree

1. Click the **＋** in the project's header, or press `Ctrl+Shift+N` (also in the
   command palette, as **New worktree…**). The shortcut uses the project you last
   clicked in the Sessions list (the project itself, one of its worktrees, or a session in
   it), or that of the session you last worked in, whichever was later. You worked in a
   session when you went to it, or clicked or typed in it or on its tab, also in a window of
   its own. When nothing says which of your projects you mean, a **Project** box says **Pick a
   project**, and you can't go on before you have.
2. Under **What's it for?**, say what the work is. That becomes the session's
   name, and suggests a branch name.
3. Check the **Branch** and **Start from**:
   - A new branch name makes a new branch, starting from **Start from**. That
     is the project's own starting branch if you set one (see
     [Project settings](#project-settings)), otherwise the repo's main branch on
     its remote, such as `origin/main`. You can type or pick a different one for
     this worktree only.
   - The name of a branch that already exists checks that branch out as it is.
   - A branch that is already checked out in another worktree can't be used
     (git allows one folder per branch).
4. Click **Create & start** (or press `Ctrl+Enter`).

The dialog closes straight away. The new worktree appears at the bottom of the
project card with a progress bar while it is built, and its session starts in it
when it is ready. When it starts from a branch on the remote (such as
`origin/develop`), Switchboard first fetches that one branch, so the worktree
begins at its latest commit rather than at whatever was last downloaded. You can keep working in other sessions meanwhile. If
something goes wrong, the card says what, and nothing else is affected:

- **Couldn't create it** — git refused (its own words are shown). Nothing was
  left behind. Click **Dismiss**.
- **Setup failed** — the worktree is there, but the setup command (see below)
  failed. Choose **Start session anyway**, **Keep, no session**, or **Discard
  worktree** (which removes the folder and the brand-new branch).
- A line like **Not copied** or **Not shared** means one copy or share step was
  skipped; the rest went ahead.
- **Couldn't fetch** *branch* means the latest copy of the starting branch could
  not be downloaded (you're offline, or the remote didn't answer within 30
  seconds). The worktree is still made, from the copy of that branch already on
  your computer, so it may be behind. Hover the line for git's own words.

### Notes on a new worktree

A line that begins **Not copied**, **Not shared** or **Couldn't fetch** is a
note: the worktree was made, and one step was skipped. Once its session has
started, the note is behind a small **notes** button:

- on the worktree's own box;
- on the row of the worker session in it, when the project's [PM](#the-projects-pm)
  started it (the first row, when several sessions work in that worktree);
- on the **project's header**, when two or more worktrees have the same note. It
  is said once there, with the branches it is about. A file on your copy list
  that is not in the main folder does this, because every new worktree misses it.

Point at the button to read the note. Or click it, or reach it with `Tab` and
press `Enter`: the note opens with a **Dismiss** button. `Escape` closes it and
keeps the note. **Dismiss** on the project's header clears the note for all the
worktrees it names, and leaves any other notes they have.

When a row is folded away, its note moves to what is still showing: the row it is
folded under, or the header of the box around it, and it then says which
branch it is about. When the **whole project** is folded, only the notes that
several worktrees share are on its header. Open the project to see the others.

A worktree that is not shown on the card, such as one you have hidden, keeps a
row at the bottom, marked **Made, with notes**, for the notes only it has. A
note it shares with other worktrees is on the project's header, with its branch.

To stop a **Not copied** note for good, put the file in the main folder, or take
it off the copy list in [Project settings](#project-settings).

Switchboard keeps the notes of the eight worktrees it started last, until you
dismiss them, remove the worktree, or close Switchboard.

### Where worktrees go

New worktrees go in one folder **outside** the repo, so they never show up as
new files in your main folder. By default that is `switchboard-worktrees` in
your home folder, with one folder per repo inside it, and one per branch inside
that (for example `switchboard-worktrees\MyRepo\feat-login`). If you pick the
folder that holds the repo itself (say `C:\Projects` for `C:\Projects\MyRepo`),
worktrees go in `C:\Projects\MyRepo.worktrees` so they stay out of the repo.
Change it for
every project in **Settings ▸ General ▸ Worktree folder**, or for one project in
its settings.

## Project settings

Open them from the project's **⋯** ▸ **Project settings…** (or the link in the
new-worktree dialog). The window has two parts, and one **Save** for both:

- **Worktrees**: how new worktrees are made. That is what this section is about.
- **Project rules**: what the [PM](#the-projects-pm) does differently in this
  project. See [Project rules](33-project-rules.md).

A new worktree has only the files git tracks; the three steps under **Worktrees**
fill in the rest:

1. **Copy into each new worktree** — small files each worktree should have its
   own copy of, such as `.env`. One per line, written relative to the repo.
2. **Share between worktrees (link, don't copy)** — big folders git ignores,
   such as `node_modules`, linked from the main folder instead of copied. Only
   folders git ignores can be shared; anything else is refused and the dialog
   says so. It's off by default because a branch that changes its dependencies
   would change them for every worktree sharing the folder.
3. **Then run** — a command run in the new folder before the session starts,
   such as `npm ci`. The new-worktree dialog has a box to skip it for a quick
   look.

You can also set where new worktrees go, and where they start from. What is under
**Worktrees** is saved in the app, not in the repo, and kept when you restart.
**Project rules** are saved in a file in the repo.

### Where new worktrees start from

**New worktrees start from** is the branch each new worktree's branch is made
from. Leave it empty and Switchboard picks the repo's main branch on its remote
(`origin/main`, or whatever the remote calls its default), then a local `main`
or `master`, then the branch your main folder is on. The box shows that default
in grey.

Set it when your day-to-day branch isn't the remote's default, such as a
`develop` branch:

- Write the branch name, such as `develop`. If the remote has that branch,
  Switchboard uses the remote's copy (`origin/develop`) and fetches it before
  each new worktree, so you start from the latest. A branch that exists only on
  your computer is used as it is. A tag works too.
- The new-worktree dialog fills it in for you; you can still pick another branch
  for one worktree.
- **Update from**, the numbers beside each worktree, and the branch a pull
  request goes into all follow it too, so a `develop` project updates from
  `develop` and opens pull requests into `develop`.
- A branch on another remote works too: write it in full, such as
  `upstream/develop`. New worktrees and **Update from** fetch it from that
  remote, and pull requests go into `develop`. Which GitHub repository a pull
  request opens on is the one `gh` is set to use (`gh repo set-default`), as
  it is when you run `gh pr create` yourself.
- In a clone made with `--single-branch`, Switchboard still fetches the latest
  copy of the starting branch. A branch that kind of clone has never downloaded
  isn't listed, though, so the setting uses the default until you fetch that
  branch once yourself (for example
  `git fetch origin develop:refs/remotes/origin/develop`).
- If the branch is deleted later, nothing breaks: the new-worktree dialog says
  it can't find it and uses the default instead, until you change the setting.
  Right after the app starts, before the numbers beside the worktrees appear,
  the **⋯** menu can still say **Update from** the deleted branch for a moment.
  Clicking it then updates from the default, and the message afterwards names
  the branch it really used.

Whenever Switchboard removes a worktree (**Discard worktree**, or **Remove
worktree…** below), it unlinks shared folders first, so the real `node_modules`
in your main folder is never touched. If the worktree can't be removed after all,
the links are put back. If a discard stops half way, the card says so and names
what is left: choose **Discard worktree** once more to delete the rest.

## When a folder is already in use

If you start an ordinary session (with **+ session**, `Ctrl+N`, or by dropping a
folder on the window) in a folder another running session is already using,
Switchboard asks first: two sessions in one folder can switch branches or
overwrite files under each other. You see which session is there, its branch and
how many files it has changed, and choose:

- **New worktree…** — opens the new-worktree dialog for that repo (opening it as
  a project if it isn't one yet). Nothing is made until you click **Create &
  start**.
- **Share folder** — start the session there anyway. Fine for questions and
  reading.

Tick **Don't ask again** to remember your answer, or set it in **Settings ▸
General ▸ When a folder is already in use** (Ask / Always share the folder /
Always offer a new worktree). Starting a session from a worktree's **⊕**, a
group's **⊕**, or **Duplicate** never asks: those already say "here".

## Finishing a worktree

A worktree's **⋯** menu carries the end of its life. "Main" below means the
project's starting branch: `main` unless you set
[where new worktrees start from](#where-new-worktrees-start-from), and the menu
uses that branch's name. Beside each worktree's branch the card shows where it
stands against main: **↑2 ↓3** means two commits
that aren't on main yet and three on main that this worktree doesn't have, and
**+120 −8** is the lines it changes (counting what isn't committed yet). Hover
for the same in words. When the branch name and all of this do not fit on one
line, part of it goes to a second line, so that you can still read the name. The
numbers are refreshed whenever you switch back to the app.

### The pull request label

Each worktree's box also says, in one small grey word, where its branch's pull
request stands, so you can see which worktrees are still in progress, waiting on
review or done without opening GitHub:

- **no PR**: nobody has opened a pull request for this branch yet.
- **PR draft**, **PR open**: a pull request is open (as a draft, or ready for
  review).
- **PR merged**: its work is in. This worktree is probably ready to
  [clean up](#clean-up-finished-worktrees).
- **PR closed**: it was closed without merging.

A dot after the word (**PR open •**) means the branch has commits you haven't
pushed yet, so the pull request doesn't have them. Hover the label for the pull
request's number and how many commits aren't pushed. **Click the label** to open
the pull request in your browser. The open ones of your sessions and jobs are also listed at
the top of the Sessions list, in
[Awaiting PRs](09-notifications.md#awaiting-prs-the-pull-requests-that-wait-on-you).

Some things to know:

- The label needs the GitHub CLI (`gh`), installed and signed in, the same one
  **Push & open pull request…** uses. Without it the label simply isn't shown:
  no error and no prompt. Run `gh auth login` in a terminal if you want it.
- Switchboard asks GitHub once per project when the app starts, when you switch
  back to it, and after you use a worktree's **⋯** menu to update, open a pull
  request, merge or remove. It doesn't keep checking in the background, so a pull request
  merged on GitHub shows up the next time you come back to the app (it asks at
  most once a minute, so give it a minute if you just merged).
- When Switchboard can't be sure, it shows nothing rather than a wrong word. For
  example, a new branch that reuses the name of an old, merged one gets no label
  until it has a pull request of its own.
- The main folder's box has no label: it's on the branch pull requests go into.
  A repo with no remote has no labels at all.
- It only ever reads. Nothing on the label pushes, opens or changes anything on
  GitHub; it only opens the page.

### Update from main

**Update from main** (it shows how many commits behind you are) brings main's
new commits into the worktree's branch. When main is a branch on a remote,
Switchboard first fetches the latest copy of that one branch from that remote,
then **merges** main in. It merges rather than rebases so a branch
you have already pushed, or opened a pull request for, never needs a force-push.

- **Changes that aren't committed** stop it before anything happens, and the
  dialog lists the files. Commit them (or ask the session to), then try again.
  Nothing is stashed for you.
- **If both sides changed the same lines,** git stops half-way and Switchboard
  leaves the folder exactly like that, so nothing is lost. The dialog lists the
  files and offers three ways on:
  - **Ask *session* to resolve** sends the worktree's session a message naming
    the files and asking it to resolve them, run the tests and commit the merge.
  - **Abort the update** puts the worktree back exactly as it was.
  - **I'll do it myself** just closes the dialog. The merge stays in progress
    until you finish it (resolve, then commit) or run `git merge --abort`.

Switchboard never resolves a conflict for you.

### Push & open pull request…

A pull request is how a worktree's work gets into main. **Push & open pull
request…** pushes the branch and opens a pull request into main with the GitHub
CLI (`gh`). The title starts as what you said the worktree was for (or its
session's name), and the description lists the worktree's sessions and what each
is working on. Edit both, and tick **Open as a draft** if it isn't ready for
review. GitHub opens in your browser when it's done.

- If a pull request is already open for that branch, the dialog says so and
  offers **Push new commits and open it** instead of making a second one.
- If `gh` isn't installed or isn't signed in, the dialog says which (run
  `gh auth login` in a terminal), and nothing is pushed.

### Merge into main locally

Only for a repo with **no remote** (nowhere to push a pull request to): **Merge
into main locally** merges the branch into main in the main folder, after you
confirm. The main folder has to be on main with nothing uncommitted. If the two
branches conflict, nothing is merged and the main folder is left as it was;
update the worktree from main, resolve it there, then try again.

### Remove worktree…

**Remove worktree…** asks once and tells you what you would lose:

- **Files changed but not committed** are listed, and the button becomes
  **Remove anyway**. Those changes are lost if you go ahead.
- If the branch has **commits that aren't on main** and no merged pull request,
  it says so and **Keep the branch** is ticked: the folder goes, the commits
  stay, and you can check the branch out again later. Untick it to delete the
  branch too. A branch whose pull request was merged starts unticked.
- **Open sessions in the worktree are closed first.** Their conversations stay
  in History (Claude Code keeps them, and Switchboard never deletes them).
- **Linked folders such as `node_modules` are unlinked before anything is
  deleted,** so the real folder in your main folder is never touched. The same
  goes for links you made yourself. If Git then refuses to remove the worktree,
  every link is put back as it was. If one can't be, because something else is in
  its place by then, the message says which one and where the link is now (a
  folder beside the worktree, with `.links-` in its name, where the links are
  numbered). If Switchboard can't look into a folder of the worktree to see
  if there is a link in it, or can't take a link out, it deletes nothing and says
  why. Links made in WSL are taken out the same way.
- **Links that are committed in the repository** don't get in the way. A worktree
  with nothing changed in it is removed like any other. If you changed one of
  those links, it counts as a changed file and is listed like the others. This
  needs Git 2.36 or newer; with an older one, the worktree stays and the message
  says that Git is too old.
- **A changed file that Git was told not to look at** (`git update-index
  --assume-unchanged` or `--skip-worktree`) counts as a changed file too, although
  `git status` doesn't show it.
- **Sometimes only the folder is left,** because a program still has it open. Git
  no longer has the worktree then, so it is off the card. The message says what
  is still in the folder, and where the links that were in it are. If you asked
  for the branch to be deleted too, it was not. Once nothing uses the folder,
  delete it yourself.
- **A big worktree gets the time it needs.** There is no time limit as long as
  what was in the folder is still going. Files another program makes and deletes
  there don't count. When nothing has gone for about three minutes, Switchboard
  stops Git, and the message says what state the worktree is in.
- **A removal can stop half way:** Git was stopped, the computer went down, or a
  file could not be deleted. Part of the folder is still there then, and the
  worktree stays on the card with a line that says so. While a worktree is being
  removed, its card says that instead, and its menu offers nothing that has to
  wait for it. Choose **Remove
  worktree…** again. It lists what is still in the folder and names what Git
  doesn't have, or has differently, because that could be yours: changed and new
  files, new folders as a whole, and submodules with work in them. If there are
  many, it names the first ones and says how many more there are. Files that your
  `.gitignore` leaves out are not named there. **Delete the rest** then deletes
  what you were shown, links aside as always, and the worktree is gone. If a file
  or a link is new or has changed since you were shown the list, nothing is deleted
  and you are asked again. If something changes later, while the rest is already
  being deleted, Switchboard stops there and keeps that file. What was deleted
  before it is gone.
  Switchboard does this only when Git still has the record of that worktree at
  that place. Any other folder without a checkout in it is left alone, and the
  message says so.
- **A worktree on no branch** may have commits that nothing else has. The dialog
  says how many no branch, tag or remote has: they may be lost with it.
- **A worktree that is locked in Git** (`git worktree lock`) is never removed,
  not even with **Remove anyway**. The message says that it is locked, with the
  reason if one was given. No session is closed and nothing in it is touched. To
  remove it, run `git worktree unlock` with the worktree's folder first.

If a different checkout has appeared at that folder since, Switchboard refuses
and removes nothing. The main folder can't be removed.

A worktree you delete outside the app (in a terminal or Explorer) drops off the
card the next time it's read: when you come back to the Switchboard window, or
when any session in that project finishes a turn. So a worktree a session
removes or makes itself (with `git worktree remove` or `git worktree add`)
shows on the card as soon as that session stops, without you clicking away.

### Closing the last session in a worktree

When you close a session with its **✕** (on its tab, on its row in the Sessions
list, with a middle-click on the tab, or from a popped-out window) and it is the
**last session working in that worktree**, the usual "Close?" question has one
more line: **Also remove the worktree *folder* (branch *branch*)**. Tick it to
close the session and remove the worktree in one go, instead of going to the
card's **⋯** ▸ **Remove worktree…** afterwards.

- **The box starts unticked** the first time, because removing deletes a
  folder. After that it starts the way you last left it.
- **Under the box** you see what removing would mean, the same facts **Remove
  worktree…** shows: commits that aren't on main, and whether the branch is
  kept. It is kept unless everything on it is already on main; to delete a
  branch whose pull request was merged, use **Remove worktree…**, which lets
  you choose.
- **If anything would be lost, the box can't be ticked** and says why: files
  changed but not committed, or a folder Switchboard couldn't check. You can
  still close the session; commit first, or use **Remove worktree…**, which
  lets you remove anyway.
- **Ticked, Close and remove** ends the session first, then removes the
  worktree exactly as **Remove worktree…** does, and says when it's done.
- **Cancel** closes nothing and removes nothing.

You get the plain "Close?" question, with nothing about the worktree, when the
session is in the main folder, in a folder that isn't part of a project, or in
a worktree another session is still working in. A worktree Claude Code moved the
AI into by itself (see below) isn't offered either: that one is Claude Code's.

### Closing many sessions at once: Close all, Close others

**Close all sessions** (in the command palette) and **Close other tabs in this
group** (on a tab's right-click menu, in the main window or a popped-out one)
close several sessions with one question. When that would leave one or more
worktrees with **no session at all**, the question lists them, one line each:
**Also remove the worktree *folder* (branch *branch*)**.

- **Every box starts unticked**, every time. A close-everything action never
  removes a folder unless you tick it for that folder. (The single close's
  remembered choice doesn't carry over here.)
- **Tick the ones you want gone.** The button then says **Close and remove 1
  worktree** (or 2, 3, …). The sessions close first, then each ticked worktree
  is removed exactly as **Remove worktree…** removes it, one after another.
  **The branch is always kept**; delete it afterwards if you want to.
- **Under each line** you see commits on the branch that aren't on main.
- **A worktree that would lose something is greyed out** with the reason:
  files changed but not committed, or a folder Switchboard couldn't check. It
  can't be ticked and is never removed. The sessions still close.
- **Only worktrees really left empty are listed.** The tab you keep with
  **Close other tabs**, a pinned session **Close all** keeps, or any other
  session still working in a worktree keeps that worktree off the list. The
  main folder and folders that aren't part of a project are never listed.
- **If a ticked worktree still can't be removed** (something changed since you
  were asked, or a session there didn't stop in time), one message at the end
  lists each one and why. The others are still removed.
- **Nothing ticked** closes the sessions exactly as before. **Cancel** closes
  nothing and removes nothing. With a long list, the list scrolls and the
  buttons stay where they are.

When no worktree would be left empty, you get the same plain question these
commands always asked.

### Clean up finished worktrees…

When several pieces of work have finished, their worktrees pile up on the
project card. **Clean up finished worktrees…** on the project's **⋯** menu
removes them in one go.

It lists every worktree of the project except the main folder. A worktree
counts as **finished** when all three are true:

- no session is open in it,
- nothing in it is uncommitted,
- its work is already in main: its pull request was merged, or it has no
  commit that main lacks.

Finished worktrees are at the top with their box ticked. Untick any you want
to keep. The others are greyed, each with the reason it was left alone ("2
files are not committed", "A session is open in it", "3 commits are not on
main"), so you can see why. Each row also says when the worktree was last
worked in.

**Remove N worktrees** then removes the ticked ones, one after another, the
same way **Remove worktree…** removes one: shared folders are unlinked first
and conversations stay in History. **Also delete the branches of the
worktrees removed** is ticked to begin with; untick it to keep the branches.
When it is done you are told once what went, and what did not go and why.

Good to know:

- Nothing is forced, and nothing happens until you press the button. Every
  worktree is checked again at the moment it is removed. One that gained an
  uncommitted file or a new commit since the list was read is refused and
  stays, with its branch.
- If a session is opened in a ticked worktree after you press the button,
  that worktree is left alone and the session is not closed.
- A worktree locked in git (`git worktree lock`) is never offered.
- A worktree that has main itself checked out can be removed, but main is
  never deleted.
- A worktree with no branch (git calls it "detached") counts as finished when
  the commit it stands on is already in main.
- When git or GitHub can't say whether the work is merged, the worktree is
  not offered. Use **Remove worktree…** on it if you are sure.
- A brand-new worktree with no commits yet also has nothing main lacks, so it
  is listed as finished. Untick it if you are about to work in it.

## When the AI moves a session into a worktree

Claude Code can decide by itself to move a conversation into a git worktree
(when you ask it to work in one, or your project instructions say so), and to
move back out again. Switchboard follows it:

- **The Session view** gets one quiet line: "Moved to worktree *name*
  (*folder*)", or "Back in *name* (*folder*)" when it leaves.
- **The card's header** says **in *name*** before the branch, so you can tell at
  a glance where each session is really working. Hover it for the full folder.
- **Changes, History and diffs** show the worktree the AI is working in, not the
  folder the session started in.
- **On the project card,** the session moves to that worktree's section. A
  worktree the AI just made appears on the card by itself.
- **After a restart,** the session reopens in the worktree it was last in.

Switchboard only watches: it never creates, enters or leaves a worktree for the
AI. If it can't tell where the AI went, the views simply stay where they were.
The grey line is shown while the session runs; after a restart the AI's own
**EnterWorktree** step in the conversation still shows where it moved.

## Watching a session's helpers

> Status: draft

Claude can split work up inside one session. You ask it to "look into these
four things", and it starts a **helper** (Claude calls it a subagent) for each
one, sometimes each in its own worktree. The helpers run inside that session, so
they are not sessions of their own, and they are not a PM's
[worker sessions](#the-worker-sessions).

Each helper gets a slim row under the worktree it is working in:

- **What it is for**, in the words of the session that started it.
- **A status word** and how long it has been going:
  - **working**: it is doing something now.
  - **done**: it finished. The row stays, so the worktree keeps saying what
    happened in it, until another helper starts there or the session
    ends.
  - **failed**: it reported that it could not finish.
  - **stopped**: it was stopped before it finished.
  - **unknown**: Switchboard lost track of it and can't tell whether it is
    still running. It is never shown as stopped on a guess.
- **The latest thing it did**, or its closing line once it has ended.
- **helper of *name***: which session started it.

The row of the session itself shows a count, such as **3 helpers: 2 working ·
1 done**, and an open project's header shows the same count.

A **folded** project says it once. Its running helpers join the header's one
**"N working"**, with the sessions that are running, so you never see two
different working numbers side by side. The helpers part then says only how
many helpers there are and how the others ended: **3 working · 3 helpers: 1
done** for one session, two running helpers and one finished, or just **3
helpers** when all of them are running. A folded project whose session
is idle but whose helpers are busy says **working**, not **calm**.

**Click a helper's row** to open the session it belongs to, scrolled to that
helper's messages. If the helper has not said anything yet, the session just
opens.

A helper that is not working in a worktree (one sent off to research
something, say) shows under the session that started it while it runs, and
goes when it ends.

Good to know:

- **The rows are for watching.** You can't type to a helper, stop one or
  answer one from its row. If a helper needs an approval, the question shows
  in the session that started it, as it always has.
- **Switchboard works out the worktree from what the session told the
  helper** (the folder or the branch named in its instructions) and from the
  helper's first steps. If it can't tell, the helper shows under the
  session instead.
- **Helpers end with their session.** Close or restart it and its helper
  rows go.
- **Worktrees a helper made are tagged FOUND**, like any worktree made outside
  Switchboard. While no session is in one, its box says **Made by** the
  session and how long ago.

## Picking up a removed worktree's conversation

Removing a worktree never deletes its conversations. Open a session's History
(**All projects**): the worktree's conversations are marked **folder removed**.
Pick one and choose **Reopen in** *the project's main folder* (or **Choose a
folder…**); a new card carries the conversation on there, and keeps doing so
after a restart.

This also works when the AI had moved the session into the worktree by itself
and you removed the worktree before it moved back: History lists that
conversation under the worktree it was last in (marked **folder removed**),
not under the folder it started in.

## When two sessions want the same port or database

Worktrees keep each piece of work in its own folder, but they still share your
computer's ports and any local database their settings point at. Copying `.env`
into a new worktree (a common choice in **Project settings**) means the new
worktree starts out using exactly the same port and database as the first one.

Switchboard watches for this while sessions run, and adds one marked line to
the Session view of the session that ran into it, naming the other session and
suggesting a fix. It notices:

- **A port that is already in use** ("address already in use", or a dev server
  saying "Port 3000 is in use"), when another running session uses that port.
- **Two servers started on one port**, for example two sessions both running
  `PORT=3000 npm run dev`.
- **Two worktrees with the same settings:** their `.env`, `.env.local`,
  `.env.development` or `.env.development.local` set the same `PORT` (or
  another `…_PORT` for a web server), or point `DATABASE_URL` (and similar
  settings) at the same database on your own computer.

The usual fix is to give the new worktree its own `PORT`, or its own database
name in `DATABASE_URL`, in its `.env`. Each clash is mentioned once; it can be
mentioned again after one of the two sessions closes.

Good to know:

- **It only warns.** Nothing is stopped, blocked or edited.
- Two sessions in the **same folder** are not warned about their shared `.env`:
  sharing that folder was your choice. Settings are only compared between
  folders of the **same repository** (a project and its worktrees), because
  unrelated projects often use the same default port.
- A command that only looks at text (such as `cat`, `grep` or `echo`) doesn't
  count as starting a server, and a server started more than half an hour ago
  is no longer assumed to be running.
- A port used by a program **outside** Switchboard is not reported, and
  databases on another computer are left alone (sharing one is usually on
  purpose).
- Settings are read when a session starts and when the AI moves it to another
  folder, so an `.env` you edit later is read at the next start.

## Hiding and removing

- **Hide a worktree:** its **⋯** ▸ **Hide this worktree**. Only an empty worktree
  that isn't the main folder can be hidden. Bring them back from the project's
  **⋯** ▸ **Show hidden worktrees**.
- **Remove a project:** its **⋯** ▸ **Remove project from the list**. This only
  takes the card away. No session stops, nothing on disk changes, and its
  sessions go back to where they were in the list (including any group you had
  put them in).

## Good to know

- **"Made by" lasts while the session that made the worktree is in your list**
  and Switchboard is running. Close that session, or restart Switchboard, and
  the box says how long since the worktree was last used instead. A worktree a
  session makes itself with git is only noticed for Claude Code sessions. One a
  session asks Switchboard to build for a new session names the session that
  asked, unless the build fails or you discard it. Then that request names
  nobody, even if a worktree on that branch is made later some other way.

- **A project wins over groups.** A session in a project's repo is shown in the
  project, even if you put it in a group. Remove the project and it goes back
  to its group. While it is in a project, **Move to group** is not offered and
  dragging it onto a group does nothing, because the project decides where it
  sits.
- **Worktrees are read fresh** when the app starts and whenever you switch back
  to it, so a worktree you add or remove in a terminal shows up then.
- **One card per repo.** Opening a repo that is already a project just says so.
- **Projects are saved with your workspace**, not in the repo.

## If something goes wrong

- **"This folder isn't in a git repository"** — pick the repo's folder (or a
  folder inside it). A plain folder can still be used for an ordinary session.
- **"Can't read this repo's worktrees right now"** — git couldn't answer (the
  repo moved, or git isn't installed). The card still lists its sessions; it
  will try again when you switch back to the app.
- **You renamed or moved the repo's folder** — open one of its sessions and click
  **Choose its new folder…**. The project follows, with its colour, settings and
  worktrees, and so do its other sessions if you say yes. If nothing shows that
  it is the same repository, you are asked first. See
  [Moving a session to its new folder](11-troubleshooting.md#moving-a-session-to-its-new-folder).
- **A session isn't under the project** — it is in a different repo, or its
  folder isn't a git repo. Sessions in a project are found by their folder.

---

[← Back to Contents](contents.md)
