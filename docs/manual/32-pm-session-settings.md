<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM session settings

> Status: current

These settings say how every [PM session](31-pm-sessions.md) runs its jobs. They
work as they are, so you can leave this page until something bothers you.

Open **File ▸ Settings…** and pick the **PM sessions** tab. Or press
`Ctrl+Shift+P` and type *PM session settings*.

- A change is stored the moment you make it, except in the two long texts at the
  bottom, which have a **Save**.
- Every setting has its own **Reset**. It is dimmed while the setting is as it
  came.
- **For one project**, you can choose another stage template, who checks the work and what
  happens to it. That wins over this page. See
  [What this project does differently](33-project-rules.md#what-this-project-does-differently).
- For one job, you can choose differently in the form that starts it. See
  [The other boxes on the form](31-pm-sessions.md#the-other-boxes-on-the-form).

## Running a job

| Setting | What it does | To begin with |
|---|---|---|
| **Worker sessions at once** | How many worker sessions one PM session may have running, 1 to 20 | 5 |
| **PM session model and effort** | What a new PM session runs on | Opus, high |
| **Worker session model and effort** | What a worker session runs on | Opus, high |
| **Light option for easy items** | A cheaper choice, which the PM session may use for a routine item | Sonnet, medium |
| **Worker session permission mode** | How much a worker session asks you before it acts | Same as the PM session |
| **Slow down near the weekly limit** | Pauses every job once this much of your plan's weekly limit is used, 50 to 99% | On, from 90% |

- **Most changes on this page reach a running job too**, in every box of its form that
  was left on **Settings:**. These don't: the number of **Worker sessions at once**, which
  you change on the job's board, the stages, and the PM session's own model.
- **A session you turn into a PM session** keeps the model it has.
- **The lists of models** come from a Claude session that is running. If none is, the
  page says so: start one, then press **Look again**.
- **The permission mode** never gets looser than the PM session's own, whatever you
  pick here. With **Same as the PM session** the two are alike.
- **Slowing down** is the same as pressing **Pause**. The job goes on when the limit
  resets, when you press **Resume** on its board or in its menu, when you raise the
  number here above what is used, or when you turn this off. See
  [Near your weekly limit](31-pm-sessions.md#near-your-weekly-limit).

## Checking and finishing an item

![Who checks an item, and what happens to it after that](img/pm-settings.png)

| Setting | What you can choose | To begin with |
|---|---|---|
| **Who checks an item** | **A separate reviewer**: a fresh worker session that did not write the work. Or **The worker session checks its own work**: quicker and cheaper, and less likely to notice its own mistakes | A separate reviewer |
| **At most … rounds of fixing and checking** | 1 to 10. Work that is still not right after that counts as a failed try | 3 |
| **When an item's work is good** | **Merge it once CI is green**, **Open the pull request and wait for me**, or **Leave the branch, with no pull request** | Merge it once CI is green |
| **When an item is Done** | **Close its worker session and remove the worktree**, **Close its worker session and keep the worktree**, or **Keep both** | Close and remove |
| **When an item Fails or is Cancelled** | The same three | Keep both |

- A separate reviewer counts towards the worker sessions at once.
- **CI** is the tests your code host runs on a pull request. Switchboard looks for it in
  the project's files when the job starts. If it finds none, **Merge it once CI is green**
  opens the pull request and waits for you. CI that was set up only on a website is not
  found, so there you merge by hand.
- With a [start command](33-project-rules.md), the command decides about the pull request,
  the merge and the checking.
- Some things are never closed or removed, whatever you choose. See
  [Your work is not thrown away](31-pm-sessions.md#your-work-is-not-thrown-away).

## Stages and the board

### Stage templates

A stage template is the list of stages the board shows for an item. It does not decide who checks the work or what is merged: the settings above do.
Three come with Switchboard:

| Template | Its stages |
|---|---|
| **Code** | Queued → Working → QA → PR → Done |
| **General** | Queued → Working → Review → Done |
| **Simple** | Queued → Working → Done |

Click a template to open it. The one that says **default** is the
[default template](#the-default-template).

- **Change it**: rename it, or add, rename, reorder and remove its stages. It can have
  2 to 12.
- **The last stage always means Done.** A new stage is added just before it.
- **Add a template** makes one of your own. You can reorder and delete templates too.
- **Not saved yet** on a template means that it can't be stored as it is, for example
  because a stage has no name. It says what is wrong. Put it right, or press **Undo this
  change**. If you close Settings first, that one change is lost.
- **Restore the built-in ones** puts the three back as they came, and keeps your own. If
  you had changed one of the three, it asks first.

A job that is running keeps the stages it started with.

### The default template

Every project is on this stage template, and so is every project you add from now on. Nobody
asks you about it. It starts out as the first one in your list, which is **Code** unless you
changed that. Pick another one here.

- **Your work goes through other stages?** Change the default template itself, or add one of your
  own and pick it here. Every project then has those stages.
- **One project needs something else?** Pick another template in its
  [project rules](33-project-rules.md#the-projects-stages).
- **For one job**, the form still lets you pick any template.
- If you delete the default template, the first one in the list takes its place.

A change counts for new jobs. Items that are on a board already finish on the stages they
started with.

### For your own skills

You need this only if your worker sessions run a skill or command of your own. It gives you
a line to paste into it, so that the board stays up to date meanwhile. See
[Let your command move the item](33-project-rules.md#let-your-command-move-the-item).

### Board layout

How the board of a PM session is first drawn: **List**, with a row for each item, or
**Columns**, with one for each stage. A board where you picked one yourself keeps that.

## The playbook and the worker brief

Under **Instructions** are the two texts that tell the sessions what to do. You can read
both here, and change them.

- **Playbook**: what every PM session is told. How to split a job, what to run side by
  side, how to check and finish an item.
- **Worker brief**: what every worker session is told. How to work on its item, what
  never to do, and how to report back.

Change the text and press **Save**. A mark beside the name says whether it is the
**Built-in text**, **Changed from the built-in text**, or **Not saved yet**.

- **When it counts:** from the next job, and the next worker session. One that is
  running keeps what it was given.
- **Going back:** press **Reset to the built-in text**. It asks first, because your own
  text is thrown away.
- **The settings above are not in these texts.** The playbook says *how* to check an item.
  *Who* checks it, how many sessions run at once, their models and the merge are settings.
- **Waiting for you:** a PM session you start with only the text that is in the job box
  already is told to wait for your first message. Its first message says so too, so this
  also holds with a playbook you changed. If you add work to that text, it starts on it.
- **For one project only**, use its [project rules](33-project-rules.md) instead.
- **New versions of Switchboard** may bring better texts. One you never changed is
  brought up to date by itself. One you did change is left alone.

### Editing them in your own editor

Both texts are ordinary files. **Open in editor** opens one, and **Show in folder** shows
where it is:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\switchboard\pm-sessions` |
| Mac | `~/Library/Application Support/switchboard/pm-sessions` |
| Linux | `~/.config/switchboard/pm-sessions` |

`playbook.md` is the playbook, and `worker-brief.md` is the worker brief. Save the file and
you are done; there is nothing to restart. Leave `shipped.json` alone: it is how
Switchboard knows whether you changed a text.

If a file changes while you have unsaved changes in Settings, nothing is written over.
Choose **Keep my text** or **Use the file's text**.

## If something goes wrong

- **"That can't be used, so the old value was kept."** Try another value.
- **A model is "not on the list Claude gives here".** Claude may not accept it. Pick one
  from the list to be sure.
- **Your change to a text has no effect.** Check that the file still has its name and is not
  empty. An empty file, or one that can't be read, counts as the built-in text.
- **A text can't be changed here.** It is longer than 60,000 characters. Only that much is
  used, so shorten it in your editor.

---

[← PM sessions](31-pm-sessions.md) · Next: [Project rules for PM sessions →](33-project-rules.md)

[← Back to Contents](contents.md)
