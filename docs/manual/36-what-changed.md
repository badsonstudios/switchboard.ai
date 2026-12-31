<p align="right"><a href="contents.md">☰ Contents</a></p>

# What the update changed

> Status: current

This page is for somebody who used an older version yesterday. Look up which one: **0.9.1**,
**0.9.0** or **0.8.167**.

## If you had 0.9.1

Your sessions, PMs, jobs and settings are as you left them, and what you had closed stays closed. There is
no list of changes at the first start.

**One question you may meet, once in a project.** A project can bring its own settings for Claude, such as
hooks and tool servers, in its `.claude` folder and in `.mcp.json`. If you have not trusted that folder in
Claude Code yet, a session there opens without them, and its card shows what they are. If you have only ever
worked in the app, you will meet this in each of your projects that has such settings.

- Press **Use them and open the session again**, and the project is settled, with its worktrees. The
  conversation goes on.
- Until you do, your own tool servers that run on this computer are off in that session too. It works
  without them, and does not wait for your answer.
- There is more in [A project with Claude settings of its own](04-approvals-and-autonomy.md#a-project-with-claude-settings-of-its-own).
  Codex sessions ask in the same way about
  [a project's settings for Codex](23-using-codex.md#a-folder-with-codex-settings-of-its-own).

There is nothing else to do. This is what looks or works differently since 0.9.2, also if you come from an
older version:

| You knew | Now |
|---|---|
| **Needs you** on everything that was your move | Only when a session [asks for your approval or asks you a question](09-notifications.md#needs-you-everything-that-waits-in-one-place). What a PM left for you, such as a pull request to merge, says **Waiting for you**. Where something broke it says **Stuck**. Each has [its own count](09-notifications.md#waiting-for-you-and-what-else-calls-you): point at it to read what it counts, and click it to go there |
| The **Events** panel on the right edge, and `Ctrl+E` | Gone. Requests and questions are in **Needs you**, at the top of the Sessions list. What a session has to tell you, such as a review that came back, is [on its own card](09-notifications.md#what-a-session-has-to-tell-you). What the app has to tell you is in [a banner over your sessions](09-notifications.md#what-the-app-itself-has-to-tell-you) |
| **Allow** on every notification about a permission | [Only when the notification shows all you would allow](09-notifications.md#answering-a-permission-from-the-pop-up-itself). Otherwise it has **Open session**, which takes you to the question |
| Closing a PM left its row in the list | You are asked: **Close for now** or **Remove this PM**. [Both are explained here](26-projects.md#closing-or-removing-a-pm) |
| A PM you had closed could start again by itself | It stays closed until you press **Open this PM again** on its card. That button was called **Resume** |
| A PM merged an item on your computer with `git merge` | It has [a step of its own](35-worktrees.md#merge-into-main-locally) for that, which merges nothing when a file of yours that Git ignores is in the way. In **ask** and **auto-edit** you are asked about a tool called **merge_item** |
| Finished worker sessions stayed open until their item ended | After 15 quiet minutes they [go to sleep](26-projects.md#finished-ones-go-to-sleep) and free their memory. They wake by themselves when there is more to do. You can turn this off in **Settings ▸ PM sessions** |
| Plain sessions were always all in the list | Click the **Plain sessions** heading to [fold them](34-sessions-list.md#folding-the-plain-sessions) to one line |
| Codex 0.160.1 | Codex 0.180.0. The first Codex session after the update downloads it, about 175 MB, and [its card says so](23-using-codex.md#starting-a-codex-session) while it waits |

**New, when you want it:**

- **A PM can start worker sessions on another AI**, such as Codex. Say so in your message to it: "do
  ticket 14 with Codex". Until you ask, everything runs on Claude Code as before. See
  [Worker sessions on another AI](26-projects.md#worker-sessions-on-another-ai).
- **A Codex session can be handed to the PM** as well, with
  [Hand to the PM…](20-dispatch.md#handing-work-to-the-projects-pm).
- **Pictures and files a session sends you** [show in its window](03-session-view.md#files-a-session-sends-you).

**To go back to 0.9.1**, close Switchboard and install that version over this one. Your sessions, PMs, jobs
and settings stay. Only what that version doesn't know is dropped: new worker sessions start on Claude Code
again, and finished ones don't sleep.

## If you had 0.9.0 or 0.8.167

Switchboard changed its own records to fit the new version, once, the first time you started it. The rest
of this page is about that.

In both cases every session that was a [PM](26-projects.md#the-projects-pm) is a PM now, with a board
of its own. A project can have any number of them.

**No session was closed, no message was sent, and none of your files, branches or worktrees was
touched.**

### The first start

1. Before it changes anything, Switchboard copies what it had saved to a folder of its own. When
   another program, such as a virus scanner, has one of those files open, it can take some seconds
   until the window opens. Starting Switchboard again does no harm: there is one window, when it is done.
2. At the top of the window a list says what changed, with numbers. Your sessions are under it, and
   you can work while it is there.
3. Press **Got it** when you have read it. To read it again, choose **Help ▸ What the Update
   Changed**.

There is no list when there was nothing to change.

### If you had 0.8.167

| You had | Now |
|---|---|
| PM sessions in a project, one or several | Each is a PM of that project, in the order they had in the list. It keeps its conversation, its board, its finished jobs and its worker sessions. Its row is under the project's heading |
| A project without one | It has a PM that starts when you first write to it |
| A PM session in a repository that was no project | The repository is a project now, and the session is a PM of it |
| A PM session in a folder that is in no repository | It is a PM as before, and belongs to no project |
| A job that was running | It is on its PM's board as you left it, with the stages and choices it had |
| A job that was paused | It is still paused. The other PMs of the project go on |
| Finished jobs | They are on their PM's board, under **Finished jobs** |
| A session that a session of your own had started | A plain session, with its conversation. It does not report to the other one any more |
| The worker sessions of a PM, and sessions you dispatched | As before |
| Any other session | A plain session, with its name, its colour and its place in the order |
| Groups of sessions | Gone. The sessions are under their project, or under **Plain sessions** when they are in none, in the order they had |
| Groups of projects | Gone from the list. Their names and projects are written in a file, `products.md`, and the list of what changed says where it is |
| Pinned sessions | Still pinned, and on screen in every project |

The next job of a project goes through the stages of its last one. You can choose others in
**Project settings… ▸ Project rules**.

### If a PM of yours works in a worktree

This is new for both versions. A PM whose folder is a worktree starts its new work from **that
worktree's branch**, and the pull requests go to that branch, also in a job that is under way. Before,
they went by the project's main branch. Work that had already begun goes on as it was, and nothing
changes for a PM in the project's main folder.

The branch stands beside the PM's name in the list. If you want its work to go to the main branch
all the same, tell the PM so, or write it in **Project settings… ▸ Project rules**.

### If you had 0.9.0

That version gave every project one PM. When a project had several PM sessions, it kept one,
made the others plain sessions, and put their jobs on the one board. This is undone:

| You had in 0.9.0 | Now |
|---|---|
| A plain session that was a PM before 0.9.0 | A PM of its project again, with its conversation |
| Its jobs, on the board of the project's PM | On its own board again, **as they stand now**. What happened to them since is kept, and one that has finished since is under its **Finished jobs** |
| An item that got another number, such as **12.2** | It is **12** again, unless its board has another 12 by now |
| Worker sessions on those jobs | They report to that PM again |
| A job you gave since the update to 0.9.0 | It stays with the PM you gave it to |
| Everything else | As it was |

Switchboard finds out who was a PM, and whose each job was, from the copy that 0.9.0 made in its own first
start. So some things cannot come back, and the list says so:

- **You have closed such a session for good.** It is not made again. Its jobs stay with the PM that has them.
  When you opened its conversation again from **History**, that is a new session to Switchboard, and it stays a plain one.
- **It runs on another AI than Claude.** It is a PM again, but a PM on another AI cannot start work yet. So its jobs that are
  not finished stay with the PM on Claude that has them, which goes on with them. Its finished jobs do go back.
- **The copy is not there any more, or is damaged.** Then nothing is moved. You can still right-click such a session and
  choose **Make this a PM**. It then starts with an empty board.

**You use such a session for something else now?** It is a PM again all the same. When it has no job open,
right-click it and choose **Make this a plain session**.

### If you were in the middle of something

**A job that was running.** It is picked up as after any restart: a worker session that was cut off
in the middle goes on, and the PM is told what it had not heard yet, such as a report. That is the
restart, and not the update.

**A job that went back to its PM** (only from 0.9.0). Its worker sessions go on in the same way. That PM finds a
message in its box that says how its work stands. It was not sent: read it, then send it or delete it. When nobody is at
work on such a job, it waits until you send that message, or tell the PM to go on. When the PM that had
the job was in the middle of a turn, the part of that turn that was about this job does not go on, and the message says so.

**The PM that had the jobs of the others** (only from 0.9.0). When you never sent the message about what
it inherited, that message is taken out of its box, because it is not true any more. What you typed around it stays. When you did
send it, or changed it, there is a new one behind it that says what went back to whom.

**Work that is paused** stays paused, on every board. In 0.9.0 one pause held all the jobs of a project,
so a job can be paused because another one was. Press **Resume the work** on each board where you want
to go on, or choose **Resume all** in the project's **⋯** menu.

**A session of your own that had started others** (only from 0.8.167). They are all still there, and what they were doing is in
their own conversations. A report the first session had not read yet is in its message box, behind
anything you had typed there, and was not sent. The box also names the sessions that had not
reported yet. When one of those is done, it says so in its own conversation, so look there.

### Going back

1. In the list of what changed, look up the folder with the copy. Its name begins with
   `backup-before-0.9.1`, and it is beside Switchboard's own files (on Windows in
   `%APPDATA%\switchboard`).
2. Open the file **HOW TO GO BACK** in it, and do what it says: close Switchboard, install the version you
   had, 0.8.167 or 0.9.0, and copy the contents of the folder back. The page names the right one.

You are then where you were at the moment of the update. Sessions you opened and jobs you gave
after it are not in the copy. When you update again, the same thing happens again, with a new copy.

If you install the older version without copying the folder back, it shows your sessions but saves
nothing, and [says so](07-workspace.md#when-your-workspace-cant-be-saved).

A folder that begins with `backup-before-0.9.0` is the copy from the update to 0.9.0. Keep it until you
have started this version once: it says which jobs were whose.

### If something goes wrong

- **The window says "Nothing you do now will be saved".** Switchboard could not update what it had saved, and
  changed nothing. Do not start working yet: sessions you open, jobs you give, and items, notes and
  settings you change are gone at the next start. Close Switchboard, make room on the drive or stop the
  program that holds its files (a virus scanner, for example), and start it again: it tries again. A
  folder `backup-before-0.9.1` without the page **HOW TO GO BACK** in it is a copy that was not finished. The next
  start finishes it.
- **The list says that a PM is in no project.** Its folder could not be read, for example
  because the drive is not connected, it is in no repository, or you took its project off the list. It keeps its jobs.
  Open the folder as a project: the project then has that session as a PM.
- **The list says that a saved record could not be read.** It is kept as it was, in the copy too, and not used.
- **You closed Switchboard, or it crashed, during the first start.** Start it again. It ends up the same.

---

[← Back to Contents](contents.md)
