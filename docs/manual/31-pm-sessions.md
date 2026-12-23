<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
The buttons to start one and its board are not in the app yet, so this page
covers what you can already look at and change: the settings, and the two texts
a PM session works from.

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
- **A very long text is cut**: only the first 60,000 characters are used. A
  file longer than that can't be changed in Settings; shorten it in your editor.
- **A setting says “That can't be used”**: the old value was kept. Try another
  one.

---

[← Back to Contents](contents.md)
