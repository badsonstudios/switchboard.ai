<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM sessions

> Status: draft

A **PM session** is a Claude session that runs a job for you: it splits the job
into items, hands each item to a session of its own, checks what comes back,
and keeps a record of where everything stands. This is being built in steps.
The buttons to start one, its board and its settings page are not in the app
yet, so this page covers the one part you can already look at and change: the
two texts a PM session works from.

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
