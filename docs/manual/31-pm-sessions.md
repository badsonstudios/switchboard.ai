<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
The buttons to start one and its settings page are not in the app yet, so this
page covers the parts that are: the board, and the two texts a PM session works
from.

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
- its **stage**, and how far along the stages that is.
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

## Changing how a PM session works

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

To go back to the text Switchboard came with, delete the file. It is written
again when it is next needed, or when Switchboard next starts.

## Good to know

- **A new version of Switchboard may ship better texts.** A file you never
  changed is brought up to date by itself. A file you did change is yours, and
  is left alone.
- Some things are not in these files, because they will have settings of their
  own: how many worker sessions run at once, which model they use, and what
  happens to finished work.
- Leave `shipped.json` alone. It is how Switchboard knows whether you have
  changed a file.

## If something goes wrong

- **Your change has no effect**: check that the file still has its name and is
  not empty. An empty file, or one Switchboard cannot read, counts as "use the
  text that came with Switchboard".
- **The Board tab is missing**: only a PM session has one, and only while it is
  running. Press **Resume** on one that was suspended.
- **A very long text is cut**: only the first 60,000 characters are used.

---

[← Back to Contents](contents.md)
