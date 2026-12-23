<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
You can start one now, watch its board, and change its settings and the two texts
it works from.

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
6. Press **Start the job**, or `Ctrl+Enter`.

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
| **When an item is Done**, **When an item Fails** | What should become of the worker session and its worktree. The choice is kept with the job, but nothing acts on it yet. |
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
  **waits for you (no CI found)**.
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
| **Slow down near the weekly limit** | Tells the PM session to start nothing new once this much of your weekly limit is gone. It is an instruction the PM session follows, not something Switchboard enforces | On, from 90% |

The lists of models and efforts come from a Claude session that is running. If
none is, the page says so: start one, then press **Look again**.

**Checking and finishing an item**

| Setting | What it does | To begin with |
|---|---|---|
| **Who checks an item** | A separate reviewer (a fresh worker session, which counts towards the worker sessions at once) or the worker session itself, and the most rounds of fixing and checking, 1 to 10 | A separate reviewer, 3 rounds |
| **When an item's work is good** | Merge it once CI is green, open the pull request and wait for you, or leave the branch. In a repository with no CI, **Merge it** waits for you instead | Merge it once CI is green |
| **When an item is Done** | Whether its worker session is closed, and whether its worktree is removed | Close it and remove the worktree |
| **When an item Fails** | The same, for an item that could not be finished | Keep both |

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
