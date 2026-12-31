<p align="right"><a href="contents.md">☰ Contents</a></p>

# PM session settings

> Status: current

These settings say how the [PM of every project](26-projects.md#the-projects-pm) runs its jobs. They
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
- **For one job**, say it to the PM. See
  [Something for one job only](26-projects.md#something-for-one-job-only).

## Running a job

| Setting | What it does | To begin with |
|---|---|---|
| **Worker sessions at once** | How many worker sessions one PM may have running, for all its jobs together, 1 to 20. Two PMs in a project count each for itself | 5 |
| **The PM's model and effort** | What a project's PM runs on when it starts for the first time | Opus, high |
| **Worker session model and effort** | What a worker session runs on. With a second AI set up, also [which AI](#which-ai-worker-sessions-run-on) | Opus, high, on Claude Code |
| **Light option for easy items** | A cheaper choice, which the PM may use for a routine item | Sonnet, medium |
| **Worker session permission mode** | How much a worker session asks you before it acts | Same as the PM |
| **Slow down near the weekly limit** | Pauses the work once this much of the weekly limit of an AI it uses is used, 50 to 99% | On, from 90% |
| **Let finished worker sessions sleep** | Ends the programs of a worker session that has reported and has had nothing to do for 15 minutes, to free memory. It [wakes by itself](26-projects.md#finished-ones-go-to-sleep) when it gets a message | On |

- **Most changes on this page reach a running job too.** These don't: its stages, what the
  project's own rules decided when it began, and the model of a PM that has started. You
  change that one under the PM's message box.
- **A PM with a number of its own** for the worker sessions at once, typed on its board,
  keeps that number.
- **The lists of models** come from a Claude session that is running. If none is, the
  page says so: start one, then press **Look again**.
- **The permission mode** never gets looser than the PM's own, whatever you
  pick here. With **Same as the PM** the two are alike.
- **Slowing down** is the same as pressing **Pause**. It goes PM by PM: only the limits of the AIs a PM's board uses count. The work goes on when the limit
  resets, when you press **Resume** on the board or **Resume the work** in the PM's menu, when you raise the
  number here above what is used, or when you turn this off. See
  [Near your weekly limit](26-projects.md#near-your-weekly-limit).

### Which AI worker sessions run on

If you have more than one AI set up, **Worker session model and effort** and **Light option for easy
items** each have an **AI** menu. It says **Claude Code** until you change it.

- **Pick Codex, for example**, and worker sessions run on that from then on, on the model and effort you choose
  from its own lists. Asking for those lists uses none of your plan.
- **The light option stays on Claude** unless you pick another AI for it too. To have everything on one AI,
  change both.
- **What it means is said below the menu.** Codex asks you before each commit, each push and anything on the
  internet, and in **ask** and **plan** also before it changes a file. No answer in five minutes is a no.
- **An AI you can't pick is dimmed**, and the reason is below the menu: it is not signed in, not installed, or
  one you added by hand. Switchboard cannot limit what such an AI does without asking, so only a PM in
  **full-auto** can start it. Then you name it to the PM.
- **If the AI you picked can't be used later**, for example because you signed out, no worker session is
  started in its place on Claude. The PM tells you.
- **A project can name its own AI.** Its rule then counts for all its worker sessions, the light option too,
  whatever you pick here.
- **When a PM asks you before it starts a session**, the question names the AI if it is not Claude Code.

Which AI the PM itself runs on is chosen on its card: see [Which AI a PM runs on](26-projects.md#which-ai-a-pm-runs-on).
The PM's model and effort on this page are for a PM on Claude. For one project only, see
[What this project does differently](33-project-rules.md#what-this-project-does-differently). For one item or
one job, say it to the PM: see [Worker sessions on another AI](26-projects.md#worker-sessions-on-another-ai).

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
  [Your work is not thrown away](26-projects.md#your-work-is-not-thrown-away).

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
- If you delete the default template, the first one in the list takes its place.

A change counts for new jobs. Items that are on a board already finish on the stages they
started with.

### For your own skills

You need this only if your worker sessions run a skill or command of your own. It gives you
a line to paste into it, so that the board stays up to date meanwhile. See
[Let your command move the item](33-project-rules.md#let-your-command-move-the-item).

### Board layout

How the board of a PM is first drawn: **List**, with a row for each item, or
**Columns**, with one for each stage. A board where you picked one yourself keeps that.

## The playbook and the worker brief

Under **Instructions** are the two texts that tell the sessions what to do. You can read
both here, and change them.

- **Playbook**: what every PM is told. How to split a job, what to run side by
  side, how to check and finish an item.
- **Worker brief**: what every worker session is told. How to work on its item, what
  never to do, and how to report back.

Change the text and press **Save**. A mark beside the name says whether it is the
**Built-in text**, **Changed from the built-in text**, or **Not saved yet**.

- **When it counts:** for a PM that starts for the first time, and for the next worker
  session. A PM that has already started keeps the text it was given, until you tell it to
  read its playbook again. A worker session that is running keeps its brief.
- **Going back:** press **Reset to the built-in text**. It asks first, because your own
  text is thrown away.
- **The settings above are not in these texts.** The playbook says *how* to check an item.
  *Who* checks it, how many sessions run at once, their models and the merge are settings.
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

[← Projects](26-projects.md#the-projects-pm) · Next: [Project rules →](33-project-rules.md)

[← Back to Contents](contents.md)
