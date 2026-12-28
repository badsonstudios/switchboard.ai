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

1. Before it changes anything, Switchboard copies what it had saved to a folder of its own. When
   another program, such as a virus scanner, has one of those files open, it can take some seconds
   until the window opens. Starting Switchboard again does no harm: there is one window, when it is done.
2. At the top of the window a list says what changed, with numbers. Your sessions are under it, and
   you can work while it is there.
3. Press **Got it** when you have read it. To read it again, choose **Help ▸ What the Update
   Changed**.

There is no list when there was nothing to change.

This page is about the update to 0.9.0, which left each project with one PM. Since 0.9.1 a project can
have [as many as you like](26-projects.md#more-than-one-pm), so a session that was made a plain
one can be made a PM again.

## What became of what

| You had | Now |
|---|---|
| One PM session in a project | It is the project's PM, with its conversation and its jobs. Its row is under the project's heading |
| A project without one | It has a PM that starts when you first write to it |
| Several PM sessions in one project | The one you used last is the PM. The others are plain sessions, with their conversations. Their jobs are on the project's board, with their worker sessions |
| A PM session in a repository that was no project | The repository is a project now, and the session is its PM |
| A job that was running | It is on its project's board, with the stages and choices it had. Whether it goes on by itself is [below](#if-you-were-in-the-middle-of-something) |
| Finished jobs | They are on the project's board, under **Finished jobs** |
| A session that another session had started | A plain session, with its conversation. It does not report to the other one any more |
| The worker sessions of a PM, and sessions you dispatched | As before |
| Any other session | A plain session, with its name, its colour and its place in the order |
| Groups of sessions | Gone. The sessions are under their project, or under **Plain sessions** when they are in none, in the order they had |
| Groups of projects | Gone from the list. Their names and projects are written in a file, `products.md`, and the list says where it is |
| Pinned sessions | Still pinned, and on screen in every project |

The next job of a project goes through the stages of its last one. You can choose others in
**Project settings… ▸ Project rules**.

## If you were in the middle of something

**A job that was running.** It is picked up as after any restart: a worker session that was cut off
in the middle goes on, and the PM is told what it had not heard yet, such as a report. That is the
restart, and not the update.

**A job of a PM session that is a plain session now.** Its worker sessions go on in the same way. When
nobody was at work on it, for example because it had no items yet, it waits until you send the message
in the PM's box. That message names each job that waits. When the old PM session was in the middle of a
turn, that turn does not go on: how far it had come is at the end of its conversation, and the message
says so.

**Two PM sessions, each with a job.** Both jobs are on the one board now. The PM finds a message
in its box that says what it inherited and from whom. It was not sent: read it, then send it or
delete it. When both jobs had an item with the same number, one of them has a new one, such as
**12.2**. If the work of one of those jobs was paused, all the work of the project is, because
there is one **Pause** for a project. The list and the message say so. Press **Resume the work** when
you are ready. A pause of yours goes before a pause for the weekly limit: the work then waits for you, also after
the limit has reset.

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

- **The window says "Nothing you do now will be saved".** Switchboard could not update what it had saved, and
  changed nothing. Do not start working yet: sessions you open, jobs you give, and items, notes and
  settings you change are gone at the next start. Close Switchboard, make room on the drive or stop the
  program that holds its files (a virus scanner, for example), and start it again: it tries again. A
  folder `backup-before-0.9.0` without the page **HOW TO GO BACK** in it is a copy that was not finished. The next
  start finishes it.
- **The list says that a PM session was left as it was.** Its folder could not be read, for example
  because the drive is not connected, or it is in no repository. Connect the drive and open the folder as a project: the project
  then has that session as its PM.
- **The list says that a saved record could not be read.** It is kept as it was, in the copy too, and not used.
- **You closed Switchboard, or it crashed, during the first start.** Start it again. It ends up the same.

---

[← Back to Contents](contents.md)
