<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
You can start one now, watch its board, change its settings and the two texts it
works from, and give a project rules of its own.

## Starting a job

1. Press **+ PM** at the top of the Sessions list.
2. **Project**: where the PM session works. It starts on the project of the
   session in front of you. **Other folder…** picks any other folder.
3. **The job**: say what you want done, in your own words. "The next 10
   tickets", a list of ticket numbers, or a goal such as "write a manual page
   for every feature that has none" all work.
4. **Stage template**: the steps each item goes through. The line under the box
   shows them.
5. **Worker sessions at once**: how many it may have running side by side. A
   session that checks another one's work counts too.
6. **Start command**: leave it empty unless the project has a command that does a
   whole item, such as `/start-ticket {item}`. If the project's rules name one, it
   is filled in for you. See [Project rules](#project-rules).
7. Press **Start the job**, or `Ctrl+Enter`.

A new session opens with the job in front of it. It splits the job into items
and starts worker sessions for them straight away. **Nothing asks you to approve
the plan first**, so say in the job what it should leave alone.

### Choices for this job only

**Choices for this job only** opens the rest of the form. Each box starts on
what Settings says, such as **Settings: Merge on green CI**, and a box you leave
there keeps following Settings. A model and how hard it thinks go together:
choose one, and this job keeps both.

| Box | What it decides |
|---|---|
| **When an item's work is good** | Merge it once CI is green, open the PR and wait for you, or leave the branch with no PR. In a repository with no CI, "merge" waits for you instead. |
| **Who checks an item** | A separate reviewer session, or the worker session itself, and how many rounds of fixes it gets. |
| **When an item is Done**, **When an item Fails or is Cancelled** | What becomes of the worker session and its worktree. See [When an item ends](#when-an-item-ends). |
| **Worker sessions run on**, **Lighter items run on** | The model, and how hard it thinks. The PM session picks between the two for each item. |
| **Worker permission mode** | How much a worker session asks you. It never gets a looser mode than the PM session has. |

### Using a session you already have

Right-click the session, in the list, on the strip or on its tab, and choose
**Make this a PM session…**. The same form opens without the project, because
the session already has a folder. It keeps its conversation.

- The choice is there on **Claude** sessions only, and not on a session that
  another session started.
- The session has to be **running** to take a job. If it is not, resume it first.
- Once its job has finished, **Start a job…** on the same menu gives it the next
  one, and **Turn off the PM role** makes it an ordinary session again.
- While a job is running the role cannot be turned off, and the menu item is
  dimmed.

### What you typed is not lost

- Close the form and it is all there the next time you open it.
- If the new session opens and does not take its job, the form comes back with
  everything in it.
- If the new session never starts, or Switchboard is closed first, the next
  **+ PM** offers the job again and says so.

## The board

A PM session has a **Board** tab beside its conversation. It shows the job, and
every item in it.

![The board as a list](img/pm-board-list.png)

At the top is the job in your own words. Under it:

- **Template**: the list of stages the items go through.
- **At once**: how many worker sessions are running, and how many this PM
  session may run. Type another number to change it, for this PM session only.
- **Merge**: what happens to a finished branch. If the job was to merge by
  itself once the checks are green, and the project has no checks, it says
  **waits for you (no CI found)**. With a start command it says **the start
  command decides**.
- **Week**: how much of your plan's weekly limit is used, when Claude has said.

Each item then has one row:

- its **title** and number. Click the number to open its ticket.
- its **stage**, and how far along the stages that is. See [Item stages](#item-stages).
- the **worker session** that has it. **You're in this one** means you were the
  last to write to that session, so the PM session leaves it alone until it
  reports.
- **Now**: what that session is doing this moment, such as the file it is
  editing or the tests it is running.
- its **pull request**, if there is one.

**What needs you comes first**, in amber, and says what to do. An item also
counts as needing you when its session has asked you a question or is waiting
for an approval.

**Click an item to open its worker session**, also when it is in a window of its
own. If that session has been closed, or none has started yet, the board says so.

### List or columns

**List** and **Columns** at the top right show the same items. Columns has one
column for each stage. Each PM session remembers which one you picked.

![The board as columns](img/pm-board-columns.png)

### In the Sessions list

A PM session stands first in its project and has a **PM** tag. The sessions it
started are listed under it, each with the item it is on and that item's stage.

![A PM session and its worker sessions in the Sessions list](img/pm-row-open.png)

The line under its name says how the job stands, and the bar shows the same in
colour. Press the small arrow to fold the worker sessions away; the line and the
bar stay.

![The same PM session, folded](img/pm-row-folded.png)

## Item stages

Every worker session is told the stages of its job and asked to say when its
item moves to another one, also when it goes back. That is what moves the item
on the board. A session that only checks an item says when the checking begins,
and the PM session moves the item on when nothing was found.

- **Round 2** beside a stage, as in **Implement · round 2**, means that the item
  is at that stage for the second time.
- **Point at the stage** to see every stage the item has been through, with the
  time it got there. With the keyboard, press `Tab` until you are on it;
  `Escape` closes the list again. The arrow keys scroll a long one.
- In **Columns** the card moves back to the earlier column. The column already
  says the stage, so a card carries it only once its item has gone back, or when
  it says something else, such as **Needs you**. For the stages of any other
  item, use **List**.

![A stage with its round, and the stages the item has been through](img/pm-item-stages.png)

An item starts at the first stage. If that is called **Queued**, the item moves
to the second one, usually **Working**, by itself when its worker session
starts. After that Switchboard guesses nothing: **an item whose session never
reports a stage stays where it is until it is Done.**

If a worker session's mode has it ask before it uses a tool, it asks before it
reports a stage too, and the item says **Needs you** until you answer.

### In your own skills

If your worker sessions run a skill of yours, the skill can say when a stage
begins. The line to paste into it is in **Settings ▸ PM sessions**, under the
stage templates. Pick the **Template**, and whether the line goes in one place
or at the step where one stage begins, then press **Copy**.

One line for every stage of the **Code** template:

```text
If the tool `mcp__switchboard__set_item_stage` is available, call it each time the work moves to another stage, also when it goes back to an earlier one, with `stage` set to one of: "Working", "QA", "PR". If there is no such tool, skip this.
```

The line for the step where checking begins:

```text
If the tool `mcp__switchboard__set_item_stage` is available, call it now with `stage` set to "QA". If there is no such tool, skip this.
```

The name has to be a stage of the job's own template. If it is not, the session
is told which names are. **Queued** and **Done** are left out, because
Switchboard and the PM session set those. Outside Switchboard the tool does not
exist, and the line does nothing.

## When an item ends

An item ends in one of three ways. Only the PM session ends an item.

- **Done**: it reached the last stage.
- **Failed**: a worker session could not finish it. A second, fresh worker
  session tries first, in the same worktree, with everything the first one did
  still there. Only when that fails too is the item Failed, with one line that
  says why. Switchboard holds the PM session to this. A session that you closed,
  or that ended because Switchboard was closed, does not count as a failed try.
  Nor does one that was sent nothing, because the start command was not there.
- **Cancelled**: you told the PM session to drop it.

Then Switchboard does what you chose for that ending, in Settings or for this
job only:

| Choice | What happens |
|---|---|
| **Close it and remove the worktree** | The item's worker sessions are closed, the one that checked it as well, and the worktree's folder is deleted |
| **Close it and keep the worktree** | The sessions are closed. The folder stays |
| **Keep both** | Nothing is closed |

A Cancelled item goes by the choice for an item that Fails.

**Your work is not thrown away.** Some things stay whatever you chose, and the
board lists them under **Not closed**, with the reason:

- a session that is **working**, has not reported, or still has something
  running in the background. It is closed when that is over. One that was cut off
  because Switchboard was closed has not reported, so it stays too.
- a session that is **waiting for your answer**.
- a session you **pinned**, one **you were the last to write to** (from your phone
  counts too), and one with **something in its message box that was not sent**.
  These are yours to close. If you write to a session while it is working, it
  stays open even when it reports straight after: its report may not take in
  what you wrote.
- a worktree with **changes that are not committed**, or with a file you have
  open in Switchboard and did not save.
- a worktree that Switchboard **did not make for this job**. If the PM session
  used one that was there already, it is yours, and it stays.
- a worktree that another session or another item still needs.
- a worktree whose repository is not open as a project in Switchboard. Open it
  as a project if you want worktrees removed for you.
- a worktree that your project's [start command](#when-the-command-makes-its-own-worktree)
  made for itself.

The **branch is always kept**, with every commit on it.

⚠️ Files that git is told to ignore, such as `node_modules` or a local `.env`,
do not count as changes. They go with the folder. If an item makes ignored files
that you want to keep, choose **Close it and keep the worktree**.

### When every item has ended

The job is **finished**. The PM session writes a final report: what was done,
and a numbered list of what to test. If you have notifications on for a session
that is done, the notice shows the report's first line. The board stays as it
was, and the PM session waits. It never closes itself.

- Ask for more ("also do the footer") and the same job opens again.
- Or give it a new job. The finished one moves to
  [Past jobs](#past-jobs).

## Pause, Resume and Stop

The buttons are at the top of the board.

- **Pause**: nothing new is started. Worker sessions that are running carry on.
  Switchboard refuses to start another one, or to give more work to one that has
  reported, whatever the PM session tries. A session whose worktree was already
  being built still opens.
- **Resume**: the PM session is told to carry on. It has to be running for this;
  if it is not, start it again first. After a restart that is done for you: see
  [After a restart](#after-a-restart).
- **Stop**: the same as Pause, and every worker session that is running is asked
  to save its work, stop and report. No session is ended or closed. **Resume**
  still works afterwards, and what a session reports because of **Stop** does
  not count as a failed try.

![A paused job](img/pm-job-paused.png)

A job stays paused when you close Switchboard and open it again.

**To end a stopped job for good**, tell the PM session to cancel what is left. A
job that has no items yet ends as soon as you press **Stop**.

### Near the weekly limit

With **Slow down near the weekly limit** on, a job pauses by itself once that
much of your plan's weekly limit is used. The line at the top says how much is
used and when the limit resets. The job goes on when:

- the limit resets, or
- you press **Resume**. It is not paused for the limit again before the reset.
- you raise the number in Settings, or turn the setting off.

If Claude has not said how much is used, nothing is paused.

## After a restart

You can close Switchboard in the middle of a job, or it can close for an update
or a crash. When you open it again, the job carries on from where it was. You do
not have to click anything, and the board shows the same items at the same
stages.

- **A session that was working goes on.** It opens again with its whole
  conversation, looks at what it had done, and finishes. If it was waiting for
  your answer, it asks again.
- **A session that was quiet is opened and sent nothing.** Opening one uses none
  of your plan.
- **A session you were writing to is yours.** Nobody writes to it, and no other
  session takes its place. Click it to go on.
- **A session that is lost is replaced.** The PM session starts a new one in the
  same worktree. The new one checks what is there, keeps what is good and does
  the rest. A session that was lost because Switchboard closed does not count as
  a failed try.
- **The PM session gets one message** with everything Switchboard found: each
  item, its session, its branch, files that are not committed, its pull request,
  and any report that came in while it was away. Then it carries on with the
  job. If there is nothing new to tell, it gets no message.

Some jobs are left alone:

- **A paused job stays paused.** Nothing is opened until you press **Resume**.
  That also opens the PM session if it is closed. A job that paused for the
  weekly limit goes on by itself once the limit has reset.
- **A job nobody was working on** waits until you open its PM session.
- **A finished job** stays finished.

Good to know:

- If a worktree is gone, its item says **needs you** and the others go on. Put
  the folder back and open Switchboard again, or tell the PM session what to do
  with the item.
- If your plan's usage limit is reached when you open Switchboard, each session
  tries once, and once more after the limit has reset. It does not keep trying.
- A finish command that was cut off is not run again. The item says so.
- A wrap-up command that was cut off is not run again either. The final report
  says so. If the report itself was cut off, it is written when you open the PM
  session.
- If the PM session itself cannot be opened, the job waits. Click the session
  to try again.

## Past jobs

A PM session can run one job after another. When it gets a new one, the finished
job moves to **Past jobs**, under the items. The newest is first, each with how
its items ended. Click one to see its board as it was left.

![Past jobs under the board](img/pm-past-jobs.png)

## Settings

Open **File ▸ Settings…** and pick the **PM sessions** tab, or press
**`Ctrl+Shift+P`** and type *PM session settings*. Everything is stored the
moment you change it, except the two texts at the bottom, which have a **Save**.
Every setting has its own **Reset**.

**Running a job**

| Setting | What it does | To begin with |
|---|---|---|
| **Worker sessions at once** | How many worker sessions one PM session may have running at the same time, 1 to 20 | 5 |
| **PM session model and effort** | What a new PM session starts on | Opus, high |
| **Worker session model and effort** | What a worker session runs on | Opus, high |
| **Light option for easy items** | A cheaper choice the PM session may use for a routine item | Sonnet, medium |
| **Worker session permission mode** | The mode its worker sessions start in. One never gets a looser mode than its PM session has | Same as the PM session |
| **Slow down near the weekly limit** | Pauses the job once this much of your weekly limit is used: nothing new is started. See [Pause, Resume and Stop](#pause-resume-and-stop) | On, from 90% |

The lists of models and efforts come from a Claude session that is running. If
none is, the page says so: start one, then press **Look again**.

**Checking and finishing an item**

| Setting | What it does | To begin with |
|---|---|---|
| **Who checks an item** | A separate reviewer (a fresh worker session, which counts towards the worker sessions at once) or the worker session itself, and the most rounds of fixing and checking, 1 to 10 | A separate reviewer, 3 rounds |
| **When an item's work is good** | Merge it once CI is green, open the pull request and wait for you, or leave the branch. In a repository with no CI, **Merge it** waits for you instead | Merge it once CI is green |
| **When an item is Done** | Whether its worker session is closed, and whether its worktree is removed | Close it and remove the worktree |
| **When an item Fails or is Cancelled** | The same, for an item that could not be finished, or that you told the PM session to drop | Keep both |

**Stages and the board**

- **Stage templates** are the lists of stages an item goes through. Three come
  with Switchboard: **Code**, **General** and **Simple**. Click one to open it.
  Then you can rename it, and add, rename, reorder or remove its stages.
  **Add a template** makes one of your own.
- The last stage is where a Done item stands, so a new stage goes in just before
  it.
- If something is missing, such as a stage with no name, the reason is shown
  and that template is not saved until it is right. **Undo this change** puts it
  back. If you close Settings first, only that unfinished change is lost.
- **Restore the built-in ones** brings back the three as they came and keeps
  your own. If you had changed one of the three, it asks first.
- A job that is already running keeps the stages it started with.
- **Board layout**: a list with one row for each item, or columns with one for
  each stage.

**Instructions**

The **Playbook** and the **Worker brief** are here in full. Change the text and
press **Save**. A mark beside the name says whether it is the text Switchboard
came with, your own, or not saved yet. Text you have not saved is still there
if you close Settings and come back, until you quit Switchboard.

- **Open in editor** and **Show in folder** take you to the file itself.
- **Reset to the built-in text** asks first, because your own text is thrown
  away.
- If the file was changed outside Switchboard while you had unsaved changes
  here, nothing is written over. **Keep my text** replaces the file, and **Use
  the file's text** drops your changes.

## Changing the texts outside Switchboard

Switchboard keeps two Markdown files you can open in any editor:

- **`playbook.md`**: what a PM session is told. How to split a job, what to run
  side by side, how to check and finish an item.
- **`worker-brief.md`**: what every worker session it starts is told. How to
  work, what never to do, and how to report back.

They are in the `pm-sessions` folder inside Switchboard's own data folder:

- **Windows:** `%APPDATA%\switchboard\pm-sessions`
- **Mac:** `~/Library/Application Support/switchboard/pm-sessions`
- **Linux:** `~/.config/switchboard/pm-sessions`

1. Open the file and change what you want.
2. Save it. There is nothing to restart: the next job, and the next worker
   session, get the new text. One that is already running keeps what it was
   given.

To go back to the text Switchboard came with, use **Reset to the built-in
text** in Settings, or delete the file. It is written again when it is next
needed, or when Switchboard next starts.

## Good to know

- **A new version of Switchboard may ship better texts.** A file you never
  changed is brought up to date by itself. A file you did change is yours, and
  is left alone.
- Some things are not in these files, because they have settings of their own:
  how many worker sessions run at once, which model they use, and what happens
  to finished work.
- Leave `shipped.json` alone. It is how Switchboard knows whether you have
  changed a file.

## Project rules

A project can have rules of its own for PM sessions. They are kept in a file in
the repository, `.switchboard/pm-rules.md`, so once you commit it everyone who
works on the project has the same ones.

**To edit them:** press **⋯** on the project in the Sessions list and choose
**Edit PM rules…**. The file is made the first time you save. You can also edit
it by hand. The rules count only in a folder that is open as a project there.

![Edit PM rules](img/pm-rules.png)

| In the window | What it does |
|---|---|
| **Start command** | Each worker session runs this as its first message, in place of the worker brief |
| **The start command makes its own branch and worktree** | Worker sessions start in the project's main folder, and Switchboard makes no worktree. Off unless you tick it |
| **Stage template for the start command** | The stages the form picks when there is a start command. **Simple**, unless you choose another |
| **Finish command** | Runs once an item is Done, in its worker session, before anything is closed |
| **Wrap-up command** | Runs once in the PM session when every item has ended, before its report |
| **Added to the playbook** | What every PM session in this project is told, after the playbook |
| **Added to the worker brief** | What every worker session in this project is told, with a start command too |

A job that is already running keeps the commands it began with. A change to
the two texts reaches the next job, and the next worker session.

### A start command, by example

Say your project has a command file, `.claude/commands/start-ticket.md`, that
does one ticket from beginning to end:

```markdown
---
argument-hint: <ticket>
---
Do ticket $0.
Make a branch, write the change and its tests, open a pull request, and
merge it once the checks are green.
```

1. Open **Edit PM rules…** and type `/start-ticket {item}` as the **Start
   command**. `{item}` stands for the item's id, so the worker session for ticket
   12 gets `/start-ticket 12`.
2. Press **Save**.
3. Press **+ PM** and give it a job, such as "tickets 12, 13 and 14". The start
   command is there already. You can type another one for this job only, or empty
   the box to use the worker brief.

> **In a command file, `$0` is the first word after the command and `$1` is the
> second.** In `/start-ticket 12 urgent`, `$0` is `12` and `$1` is `urgent`. If
> your file says `$1` for the ticket number, the number never gets there: Claude
> reads the two characters `$1` instead.

Good to know:

- **The command decides about the pull request and the merge.** The box **When an
  item's work is good** says **Let the start command decide** and can't be
  changed. The PM session writes down the pull request and the merge, and does
  neither itself.
- **The command checks its own work too**, so no reviewer is started, unless you
  choose one under **Choices for this job only**.
- The worker session is still told to report back and to keep its stage up to
  date. You don't see that in the conversation: the command is the whole first
  message.
- **If Claude does not have the command there, nothing is sent.** The item says it
  needs you and names the command. A common reason is a command file that is not
  committed, so a new worktree does not have it.
- A start command begins with `/` and is one line. Claude's own settings
  commands, such as `/permissions`, can't be used.
- An item's id has to be one plain word, such as `12`, `#12` or `ABC-7`.

### A finish command and a wrap-up command

Some work is only right once an item is Done: move the ticket, tell the
team, clean up. Put it in a command, say `.claude/commands/finish-ticket.md`:

```markdown
---
argument-hint: <ticket>
---
Ticket $0 is done and its pull request is merged.
Move the ticket to Done, and add a line about it to docs/shipped.md on main.
```

With `/start-ticket {item}` as the start command and `/finish-ticket {item}` as
the **Finish command**, this is what happens to ticket 12:

1. A worker session opens and its first message is `/start-ticket 12`. It does the
   ticket and reports.
2. The PM session ends the item as Done. The board says **Done. The finish command
   is running**, and nothing is closed yet.
3. Switchboard sends `/finish-ticket 12` to that same worker session.
4. When it is over, Switchboard asks the session, in a second message, whether
   everything was done. You see that message in the conversation.
5. The answer is yes: the session is closed and its worktree removed, as your
   settings say.

**If it does not get through, the item needs you and nothing is closed.** The
board says why. That is so when:

- the session says that something failed, was left out or waits for you, or it
  does not answer
- the command was stopped or ended with an error, or took more than 30 minutes
- Claude does not have the command there
- the session is closed or suspended
- you are in that session: you wrote to it last, or you typed something there and
  did not send it. Switchboard does not run a command between your words

When you have put it right, tell the PM session. It clears the mark, and the
session is closed as usual, unless you wrote in it yourself: then it is yours to
close. **The command is not run a second time**: run it yourself if it still has to.

If the command asks you something, the item needs you until you answer. Then it
goes on by itself, and the 30 minutes start again. A permission nobody answers is
declined after five minutes, as everywhere, and the session goes on without it. In a
session that asks before it uses tools, you may also be asked to allow
`command_result`: that is how it answers Switchboard. Allow it, or the item needs you.

Good to know:

- Whether the command did its job is what the session says. Switchboard sees that
  the command ended, not whether your ticket moved. Tell the command to check its
  own work.
- It runs in the newest session that *worked* on the item, also when there is no
  start command. It never runs in a reviewer's session, or for an item that Failed
  or was Cancelled. If no session worked on the item, it is not run at all.
- A paused job still runs the finish command of an item that is Done.
- If you quit Switchboard while one runs, it is not run again. The item needs you.

The **wrap-up command** is for the end of the whole job, such as writing the
release notes. The PM session runs it once, after the last finish command, and
then writes its report. It can't have `{item}` in it. If it can't be run, the
report says so. It is sent even while you are typing in the PM session; your words
stay in the box. If you add items to a finished job, it runs again when those have
ended.

**For one job only:** open **Choices for this job only** in the **+ PM** form. Both
commands are there. Type another one, or empty the box for none.

### When the command makes its own worktree

Tick **The start command makes its own branch and worktree** if it does. Worker
sessions then all start in the project's main folder, and several can be there at
once until each has moved to its own worktree. If your command only makes a
branch and stays in that folder, two of them would get in each other's way: set
**Worker sessions at once** to 1.

**Switchboard does not remove these worktrees.** It did not make them, so when an
item ends it closes the sessions and leaves every folder alone, also when you
chose **Close it and remove the worktree**. The board says so under **Not
closed**. When you no longer need one, remove it from the project's card. A
second try at an item starts in the main folder as well, and the PM session
tells it where the first one's work is.

### The file

```markdown
# Project rules

- Start command: /start-ticket {item}
- Start command makes its own branch and worktree: no
- Finish command: /finish-ticket {item}
- Wrap-up command: /wrap-up
- Stage template: Simple

## Playbook

Do the tickets marked "urgent" first.

## Worker brief

Never change the database by hand.
```

- A line Switchboard can't use is left out, and the rest still counts. **Edit PM
  rules…** says which line and why, and so does the job form. The line stays in
  the file until you change it.
- While the file holds an unfinished merge, nothing in it is used. Finish the
  merge in your editor first.
- If the file changed while you were editing it in Switchboard, nothing is written
  over until you choose **Keep my text** or **Use the file's text**.

**These rules come with the repository.** Anyone who can change the repository can
change what your worker sessions are told and which command they run, just as they
can change its `CLAUDE.md`. The rules can't change a session's permission mode,
but a command file can allow some tools by itself, and Claude honours that. In a
repository you don't know, read the rules and the command they name before you
start a job.

## If something goes wrong

- **Your change has no effect**: check that the file still has its name and is
  not empty. An empty file, or one Switchboard cannot read, counts as "use the
  text that came with Switchboard".
- **The Board tab is missing**: only a PM session has one, and only while it is
  running. Press **Resume** on one that was suspended.
- **A very long text is cut**: only the first 60,000 characters are used. A
  file longer than that can't be changed in Settings; shorten it in your editor.
- **A setting says “That can't be used”**: the old value was kept. Try another
  one.

---

[← Back to Contents](contents.md)
