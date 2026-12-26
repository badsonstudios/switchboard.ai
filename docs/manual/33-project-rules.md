<p align="right"><a href="contents.md">☰ Contents</a></p>

# Project rules for PM sessions

> Status: current

A project can have rules of its own for [PM sessions](31-pm-sessions.md): its own stages, its
own answer to who checks and who merges, a few extra instructions, or a command of yours that
does a whole ticket. You need none of this to use PM sessions.

The rules are kept in a file in the repository. They work for you as soon as you save them.
Other people get them only if you commit the file, so at work you can also leave it uncommitted.

⚠️ Is it somebody else's repository? Read
[Before you use somebody else's rules](#before-you-use-somebody-elses-rules) first.

## Editing the rules

1. In the Sessions list, press **⋯** on the project and choose **Project settings…**.
2. Press **Project rules**, at the top. (The other part, **Worktrees**, is about
   [how new worktrees are made](26-projects.md#project-settings).)
3. Fill in what you need, and leave the rest as it is.
4. Press **Save**. It saves both parts. The file is made the first time you save a rule.

![The Project rules part of Project settings](img/pm-rules.png)

| In the window | What it does |
|---|---|
| **Stage template** | The stages this project's items go through. **Default template** until you pick another. See [below](#what-this-project-does-differently) |
| **When an item's work is good** | Merge it, open the pull request and wait for you, or leave the branch |
| **Who checks an item**, **Rounds of fixes, at most** | A separate reviewer or the worker session itself, and how often work may go back |
| **Start command** | Each worker session runs this as its first message, in place of the [worker brief](32-pm-session-settings.md#the-playbook-and-the-worker-brief) |
| **The start command makes its own branch and worktree** | Switchboard then makes no worktree. See [below](#when-the-command-makes-its-own-worktree) |
| **Finish command** | Runs in an item's worker session once the item is Done, before anything is closed |
| **Wrap-up command** | Runs once in the PM session when every item has ended, before its report |
| **Added to the playbook** | Something every PM session in this project should know |
| **Added to the worker brief** | Something every worker session in this project should know. It reaches them even when a start command replaces the brief |

A change to the last two texts counts from the next job and the next worker session.

Everything else counts from the next job by itself. A job that is running keeps its stages, its
choices and its commands, so that a pull can't change them under it. **To use the new command in
a running job too**, press **Edit the job…** on its board. The form says that the rules have another command,
and **Use it** takes it. The next worker session that starts runs it. See
[Change a job that is running](31-pm-sessions.md#change-a-job-that-is-running).

**If all you want is to tell the sessions something**, such as "never change the database
by hand", those two boxes are enough, and you can stop reading here.

**Escape** closes the window and keeps the project rules you typed but did not save. The next
time, it opens on them. **Cancel** throws them away. What you typed under **Worktrees** is kept
only by **Save**.

## What this project does differently

Your choices in **Settings ▸ PM sessions** hold for every project. A project can have its own
answer to some of them. Say you have a work repository where nothing may be merged without you:

1. Open **Project settings… ▸ Project rules**.
2. Set **When an item's work is good** to **Open the PR and wait for me**, and press **Save**.

From the next job on, this project waits for you, and your other projects go on as Settings says.

- **What the project says wins over Settings.** While a box begins with **Settings:**, such as
  **Settings: Merge on green CI**, the project says nothing about it and follows Settings.
- **The job form shows it**, in a line that begins with **From the project rules:**. Under
  **Choices for this job only** the box itself begins with **Project rules:**. What you choose
  there wins for that one job.
- **With a start command**, that command decides about the merge, whatever is chosen here.

### The project's stages

Every project is on the **default template**, also one you have just added. Nobody asks you about
it. You choose which template that is in
[Settings ▸ PM sessions](32-pm-session-settings.md#the-default-template). To give one project other
stages, pick another **Stage template** here. The project remembers it by its name: if you have no
template of that name, jobs start on the default one, and the job form says so.

**A change counts for new jobs.** Items that are on a board already finish on the stages they
started with.

## A start command, step by step

Say your team has a command that does one ticket from beginning to end. It is a file in the
repository, `.claude/commands/start-ticket.md`:

```markdown
---
argument-hint: <ticket>
---
Do ticket $0.
Make a branch, write the change and its tests, and check your own work.
Open a pull request, and merge it once the checks are green.
```

You use it by typing `/start-ticket 12`, and `$0` becomes `12`.

> **In a command file, `$0` is the first word after the command, and `$1` is the second.** If
> your file says `$1` for the ticket number, the number never gets there. `$ARGUMENTS` is
> everything after the command, and works too.

To have PM sessions use it:

1. Open **Project settings… ▸ Project rules** and type `/start-ticket {item}` as the **Start command**.
   `{item}` stands for the item's id, so the worker session for ticket 12 is sent
   `/start-ticket 12`.
2. Leave **The start command makes its own branch and worktree** unticked. This command
   makes a branch, but no worktree.
3. Press **Save**. Commit the command file as well, if you have not yet, on the branch that new
   worktrees start from, usually `main`. A new worktree has only what is committed.
4. Press **+ PM** and give it a job, such as "Tickets 12, 13 and 14". The start command is
   filled in for you.
5. Press **Start the job**.

For one job only, you can type another command in the form, or empty the box to use the
worker brief instead. That also works for a job that is running, with **Edit the job…** on its
board.

### What is different with a start command

- **The command decides about the pull request and the merge.** On the form, **When an item's
  work is good** says **Let the start command decide**, and you can't change it. To look at
  pull requests first, write that into the command itself.
- **The command checks its own work.** No reviewer is started, unless you choose one in the project
  rules or under **Choices for this job only**. If you do, take the merge out of the command, or the review
  comes too late.
- **The worker session is still asked** to report back and to keep its stage up to date. You
  don't see that in the conversation, where the command is the whole first message.

### If the command is not there

If Claude does not have the command in the worker session's folder, nothing is sent. The item
needs you, and says which command is missing. Most often the command file is not committed.
Commit it, then tell the PM session to start the item again in a new worktree: the one it has was
made before the file was there.

If the command's name was wrong, press **Edit the job…** on the board and put it right. The PM
session is told, and starts those items again with the new one.

### What a command can be

- One line that begins with `/`, 500 characters at most.
- Not one of Claude's own settings commands, such as `/permissions`.
- `{item}` becomes the item's id, as you see it on the board. For a ticket that is its number,
  sometimes with a `#` before it, so let your command accept both `12` and `#12`. An item without a
  ticket gets an id from the PM session, always one word.

## Let your command move the item

The board shows where each item is, and it only knows what the worker session tells it. If your
command has steps of its own, such as checking or opening a pull request, it can say when each
one begins.

1. Pick a template with those stages: in **Project settings… ▸ Project rules**, set **Stage
   template** to **Code**, for example.
2. Open **File ▸ Settings… ▸ PM sessions** and find **For your own skills**.
3. Under **Template**, pick the same one. Under **Goes in**, pick **One place, for every stage**.
4. Press **Copy**, and paste the line into your command or skill.

For the **Code** template, the line is:

```text
If the tool `mcp__switchboard__set_item_stage` is available, call it each time the work moves to another stage, also when it goes back to an earlier one, with `stage` set to one of: "Working", "QA", "PR". If there is no such tool, skip this.
```

If you would rather say it at the step itself, pick that step under **Goes in**. This one goes
where the checking begins:

```text
If the tool `mcp__switchboard__set_item_stage` is available, call it now with `stage` set to "QA". If there is no such tool, skip this.
```

- **Queued** and **Done** are left out. Switchboard and the PM session set those.
- The name has to be a stage of the job's own template. If it is not, the session is told which
  names it can use.
- Outside Switchboard the tool does not exist, and the line does nothing. So it is safe in a
  skill you share.
- Switchboard lets a worker session report a stage without asking you, in **ask** mode too.

## A finish command and a wrap-up command

Some work is only right once an item is Done: moving the ticket, telling the team, cleaning up.
Put it in a second command file, say `.claude/commands/finish-ticket.md`:

```markdown
---
argument-hint: <ticket>
---
Ticket $0 is done and its pull request is merged.
Move the ticket to Done, and leave a comment on it with a link to the pull request.
Check that both really happened.
```

Commit it like the first one. Then open **Project settings… ▸ Project rules**, type
`/finish-ticket {item}` as the **Finish command**, and press **Save**. This is what then happens to ticket 12:

1. A worker session opens, and its first message is `/start-ticket 12`. It does the ticket and
   reports.
2. The PM session ends the item as Done. The board says **Done. The finish command is running**,
   and nothing is closed yet.
3. Switchboard sends `/finish-ticket 12` to that same worker session.
4. When that is over, Switchboard asks the session, in a second message, whether everything was
   done. It answers with a tool called `command_result`, and that does not ask you.
5. If the answer is yes, the session is closed and its worktree removed, or whatever your
   settings say.

The **wrap-up command** is for the end of the whole job, such as writing the release notes. The
PM session runs it once, after the last finish command, and then writes its report. It can't have
`{item}` in it. If you add items to a finished job, it runs again when those have ended.
If you quit Switchboard while it runs, it is not run again, and the report says so.

For one job only, both commands are in the form, under **Choices for this job only**. Empty a box
for none.

### If the finish command does not get through

**The item needs you, and nothing is closed.** The board says why. The usual reasons:

- the session says that something failed, was left out or waits for you, or it does not answer
- the command was stopped, ended with an error, or took more than 30 minutes
- Claude does not have the command there
- you were the last to type a message to that session, or typed something there that you did not
  send. Switchboard does not run a command between your words

Put it right, then tell the PM session, in its message box. It takes the mark away, and the worker
session is then closed as usual. Until you have written to it, Switchboard does not let it do that. If you typed a message in that session, it is yours to close. **The command is not
run a second time**, so run it yourself if it still has to.

### Good to know about the finish command

- **Whether it did its job is what the session says.** Switchboard sees that the command ended, not
  whether your ticket moved. That is why the example ends with "Check that both really happened".
- If the command asks you a question, the item needs you until you answer. The 30 minutes start
  again then.
- It runs in the newest session that *worked* on the item, with or without a start command. It never
  runs in a reviewer's session, or for an item that Failed or was Cancelled.
- It runs in a paused job too, for an item that is Done. If you quit Switchboard while it runs, it is
  not run again, and the item needs you.

## When the command makes its own worktree

By default Switchboard makes a worktree for each item and starts your command there. A command that
only makes a branch is fine that way. Tick **The start command makes its own branch and worktree**
only if your command really makes a worktree.

- Worker sessions then all start in the project's main folder, and several can be there at once until
  each has moved to its own worktree.
- If you tick it for a command that stays in the main folder, two of them get in each other's way.
- **Switchboard never removes these worktrees**, because it did not make them, also when the job gets
  another command later. The board says for which items there is one. When you no longer need one,
  press **⋯** on it in the Sessions list and choose **Remove worktree…**.

## The file itself

The rules are in `.switchboard/pm-rules.md`, in the project's main folder. **Open in editor** in the
window opens it, and you can write it by hand:

```markdown
# Project rules

- Start command: /start-ticket {item}
- Start command makes its own branch and worktree: no
- Finish command: /finish-ticket {item}
- Wrap-up command: /wrap-up
- Stage template: Code
- Merge: open the PR and wait
- Checked by: a separate reviewer
- Rounds of fixes: 2

## Playbook

Do the tickets marked "urgent" first.

## Worker brief

Never change the database by hand.
```

- **Merge** can be `merge on green CI`, `open the PR and wait` or `leave the branch`. **Checked by** can
  be `a separate reviewer` or `the worker session`. **Rounds of fixes** is a number from 1 to 10. Leave a
  line out to follow Settings.
- **A line Switchboard can't use is left out**, and the rest still counts. **Project rules** says which
  line and why, and so does the job form.
- **If it can't tell what the file says about merging, new jobs open the pull request and wait for
  you.** That is so for a Merge line it can't read, for two that say different things, and for a file
  that can't be used at all, for example because a merge in it is not finished. The job form warns you,
  and **Project rules** says what is wrong.
- **An older Switchboard** (0.8.166 and before) doesn't know the last three lines. It says so, follows
  Settings for them, and uses the rest of the file.
- **If the file changed while you were editing it in Switchboard**, nothing is written over until you
  choose **Keep my text** or **Use the file's text**.
- The rules count only for a repository that is open as a project.

## Before you use somebody else's rules

⚠️ **These rules come with the repository.** Anyone who can change the repository can change what your
worker sessions are told, which command they run, and whether good work is merged without you, just as they
can change its `CLAUDE.md`. The job form shows you the commands and the choices before you start. It
doesn't show what the rules add to the playbook and the worker brief: read those in **Project
settings… ▸ Project rules**. The rules can't change a session's permission mode, but a command file can allow some tools by itself, and Claude
honours that. In a repository you don't know, read the rules and the commands they name before you start
a job.

---

[← PM session settings](32-pm-session-settings.md) · [PM sessions](31-pm-sessions.md)

[← Back to Contents](contents.md)
