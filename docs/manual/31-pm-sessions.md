<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
You can start one now, and change the two texts it works from. The rest is on
its way.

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
- **A very long text is cut**: only the first 60,000 characters are used.

---

[← Back to Contents](contents.md)
