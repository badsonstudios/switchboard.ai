<p align="right"><a href="contents.md">☰ Contents</a></p>

# What changed in 0.9.0

> Status: current

If you used version 0.8.167 yesterday, this page says what became of what you had. Every
project now has one [PM](26-projects.md#the-projects-pm), and the sessions you start yourself
are plain sessions. Switchboard changed its own records to fit that, once, the first time you
started the new version.

**No session was closed, no message was sent, and none of your files, branches or worktrees was
touched.**

## The first start

1. Before it changes anything, Switchboard copies what it had saved to a folder of its own.
2. At the top of the window a list says what changed, with numbers. Your sessions are under it, and
   you can work while it is there.
3. Press **Got it** when you have read it. To read it again, choose **Help ▸ What the Update
   Changed**.

There is no list when there was nothing to change.

## What became of what

| You had | Now |
|---|---|
| One PM session in a project | It is the project's PM, with its conversation and its jobs. Its row is the project's row |
| A project without one | It has a PM that starts when you first write to it |
| Several PM sessions in one project | The one you used last is the PM. The others are plain sessions, with their conversations. Their jobs are on the project's board, with their worker sessions |
| A PM session in a repository that was no project | The repository is a project now, and the session is its PM |
| A job that was running | It carries on, with the stages and choices it had |
| Finished jobs | They are on the project's board, under **Finished jobs** |
| A session that another session had started | A plain session, with its conversation. It does not report to the other one any more |
| The worker sessions of a PM, and sessions you dispatched | As before |
| Any other session | A plain session, with its name, its colour and its place in the order |
| Groups of sessions | Gone. The sessions are under **Plain sessions**, in the order they had |
| Groups of projects | Gone from the list. Their names and projects are written in a file, `products.md`, and the list says where it is |
| Pinned sessions | Still pinned, and on screen in every project |

The next job of a project goes through the stages of its last one. You can choose others in
**Project settings… ▸ Project rules**.

## If you were in the middle of something

**A job that was running.** It carries on as after any restart: a worker session that was cut off
in the middle goes on, and the PM is told what it had not heard yet, such as a report. That is the
restart, and not the update.

**Two PM sessions, each with a job.** Both jobs are on the one board now. The PM finds a message
in its box that says what it inherited and from whom. It was not sent: read it, then send it or
delete it. When both jobs had an item with the same number, one of them has a new one, such as
**12.2**. If the work of one of those jobs was paused, all the work of the project is, because
there is one **Pause** for a project. Press **Resume the work** when you are ready.

**An ordinary session that had started others.** They are all still there, and what they were doing is in
their own conversations. A report the first session had not read yet is in its message box, behind
anything you had typed there, and was not sent. The box also names the sessions that had not
reported yet. When one of those is done, it says so in its own conversation, so look there. If you want
somebody to look after the rest of that work, give it to the project's PM.

## Going back to 0.8.167

1. In the list of what changed, look up the folder with the copy. Its name begins with
   `backup-before-0.9.0`, and it is beside Switchboard's own files (on Windows in
   `%APPDATA%\switchboard`).
2. Open the file **HOW TO GO BACK** in it, and do what it says: close Switchboard, install 0.8.167,
   and copy the contents of the folder back.

You are then where you were at the moment of the update. Sessions you opened and jobs you gave
after it are not in the copy. When you update again, the same thing happens again, with a new copy.

If you install 0.8.167 without copying the folder back, it shows your sessions but saves
nothing, and [says so](07-workspace.md#when-your-workspace-cant-be-saved).

## If something goes wrong

- **The window says that Switchboard could not update this workspace.** Then it changed nothing. Mostly the
  drive is full, so that the copy could not be made. Your sessions work, but what you change is not
  saved this time. Make some room, close Switchboard and start it again: it tries again.
- **The list says that a PM session was left as it was.** Its folder could not be read, for example
  because the drive is not connected, or it is in no repository. Connect the drive and open the folder as a project: the project
  then has that session as its PM.
- **The list says that a saved record could not be read.** It is kept as it was, in the copy too, and not used.
- **You closed Switchboard, or it crashed, during the first start.** Start it again. It ends up the same.

---

[← Back to Contents](contents.md)
