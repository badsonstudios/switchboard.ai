<p align="right"><a href="contents.md">☰ Contents</a></p>

# The Sessions list

> Status: draft

The column on the left shows everything that is going on: what waits for you, each of your
projects with the work running in it, and the sessions you started yourself.

![The Sessions list: what needs you, a project with its running work, and the plain sessions](img/list-look-boxed.png)

## From top to bottom

1. **Needs you**: every question and every approval that waits for you, from all projects.
   You can answer right there. See
   [Needs you](09-notifications.md#needs-you-everything-that-waits-in-one-place). Under it,
   **Awaiting PRs** has the open pull requests. With nothing waiting, neither is there.
   Click the **Awaiting PRs** heading to fold that block to one line, and again to open it: see
   [Folding Awaiting PRs](#folding-awaiting-prs).
2. **Projects**: one row for each [project](26-projects.md) you opened, with its running work
   under it.
3. **Plain sessions**: every session you started yourself, whichever folder it is in. Without
   any projects this heading is not there, and the list is just your sessions.

## A project's row

A project's row **is its [PM](26-projects.md#the-projects-pm)**, the session you hand whole
jobs to. **Click it** to open the PM's conversation, with its board on the **Board** tab. A
click never starts a PM that you closed: it is shown closed, with a **Resume** button, also
after a restart. One that has not started waits for your first message. A PM that was running
when you closed Switchboard comes back like your other sessions: by itself, or when you click
it. That goes for one whose card you had hidden or collapsed too.

**With [several PMs](26-projects.md#more-than-one-pm)** the project's row stands for all of them, and
each PM has a row of its own under it, with its own work under that. Click a PM's row for its
conversation and its board. A click on the project's row shows the project's cards. **With no PM**
the row says so, and has a **+ PM…** button.

Beside the project's name are the icon of its AI, a **＋** for a new worktree, and **⋯** (or a
right-click) for everything else: the project's settings, the PM's own entries such as **Show
the board**, **Pause the work** and **Close session**, moving it up and down, and its
[worktrees](35-worktrees.md#where-you-see-them).

Under the name, a few words say how it stands:

| You see | It means |
|---|---|
| **1 needs you** | One thing in this project needs you: a session that waits for an answer, crashed, goes round in circles or has a review for you, or an item the PM says you have to look at. Your own sessions in its folders count too |
| **3 working** | Three items are being worked on or checked, and none of those needs you |
| **paused** | The work is paused or stopped. Nothing new is started |
| **PM replied** | The PM finished what it was doing and waits for you to read it. Click the words to take them away |
| **working** | Only the PM itself is busy |
| **calm** | There is work, and right now nobody is working on it |
| **idle** | There is no work |

The words are the same when the project is folded, so nothing under it can need you without
the row saying so. Point at them to read the jobs behind them.

## The work under a project

Click the small arrow at the start of the row to see what is running, and again to fold it
away. Each line is one item of a job: its number, its title and its stage.

- **Click a line** to open the session that works on it.
- **An item that has no session yet**, or whose session was closed after it reported, is there
  too. Clicking it shows the board, and starts nothing. (Close a worker session *before* it
  reported and its item is [cancelled](26-projects.md#if-you-close-a-worker-session-yourself),
  so its line goes.)
- **A finished item leaves the list.** It is on the board, with everything else that is done.
  Its sessions leave the list with it, and are not counted in it any more. One that is still
  busy, that needs you or that you pinned stays until that is over. Something it left running
  in the background keeps it busy, and one that crashed needs you.
- **A review** is one step further in, under the item it checks.

The branch, the pull request and the worktree of an item are on the
[board](26-projects.md#its-branch-its-pull-request-and-its-worktree), not in the list. Only while a
worktree is being made, or when making one went wrong, does the project have a line for it. When it
was made with something left out, there is a small **notes** button on the project's row: see
[Notes on a new worktree](35-worktrees.md#notes-on-a-new-worktree).

## A session that was started for another

It stands one step in, under the one it was started for. That is the only rule:

- a session you [sent work to](20-dispatch.md) is under the session you sent it from,
- a review a PM asked for is under the item it checks.

Good to know:

- **Fold them away** with the small arrow on the row above. If one of them then needs you, the
  row above says so: **1 session under it needs you**.
- **Nothing gets lost.** Close the session above and the ones under it move up one level.
- Moving a session takes what is under it along.

## Helpers

Claude can split up its work inside one session, and start *helpers* for the parts. The row of
the session then says how many there are and how they are doing: **3 helpers: 2 working ·
1 done**. Click that line for a line of its own for each helper: what it is for, how it is
doing and for how long. Click a helper to read its messages. See
[Watching a session's helpers](26-projects.md#watching-a-sessions-helpers).

## Folding Awaiting PRs

With several open pull requests, **Awaiting PRs** takes room from the list below it. Click its
heading and only that line is left. It still says how many there are: **Awaiting PRs · 4**.
Click it again to see them.

- It stays folded until you open it, also after a restart. A new pull request only makes the
  number go up.
- When the last one is merged or closed the block goes, as always. The next time it is there, it
  is folded or open as you left it.
- **Collapse everything** and **Expand everything**, in the list's **⋯** menu, are about the list
  under it and leave it as it is.
- **Needs you** can't be folded: an approval in it can have a countdown.

## Putting things in order

- **A project:** drag its row up or down, or choose **Move project up** or **Move project
  down** in its **⋯** menu.
- **A plain session:** drag it, or press `Ctrl+Alt+↑` and `Ctrl+Alt+↓` while you are in it. See
  [Putting sessions in the order you want](02-sessions.md#putting-sessions-in-the-order-you-want).

The lines under a project keep the order of its board. Your order, and what you folded, are
still there after a restart.

## What is on screen now

A small window mark shows what the main window is showing: it is on the row of the project, and
on your plain sessions in that project's folders. See
[A workspace for each project](07-workspace.md#a-workspace-for-each-project).

## With the keyboard

- `Ctrl+1` to `Ctrl+9` go to the first nine sessions of what is on screen, from top to bottom.
  In a project that is its PM first, then its work, then your plain sessions. With several PMs
  each one is followed by its own work. Pinned sessions
  come before all of them. A folded project's sessions count too, so the numbers don't change
  when you fold something.
- `Tab` goes through the rows, their arrows and their menus. `Enter` opens a row or folds it.
- A screen reader hears the list as a tree: how a project stands, and what is under what.

## Three looks

**Settings ▸ Appearance ▸ Sessions list look** has **Boxed**, **Tree lines** and **Status
column**. The list has the same things in the same order in all three. See
[Three looks for the list](02-sessions.md#three-looks-for-the-list).

You can also have your sessions
[across the top](07-workspace.md#listing-sessions-across-the-top-instead) of the window.

## If something goes wrong

- **A session of a project is not under the project.** You started it yourself, so it is with
  the **plain sessions**, further down. Only the PM's work is under a project.
- **An item is gone.** It is done, or it was ended another way. Open the project's board to see
  how it ended.
- **I can't find a project's worktrees.** Choose **Manage worktrees…** in the project's **⋯** menu, or
  press **Details** on an item's row of the board. See [Worktrees](35-worktrees.md).
- **My groups are gone.** Up to version 0.8.167 the list also had groups of sessions, which you made
  or which made themselves, and groups of projects. Your sessions are all still there, under
  **Plain sessions**, in the order they had, and those in a project's folder first. The groups are in the copy that the update
  made: see [What the update changed](36-what-changed.md).
- **A PM has a row of its own, outside every project.** You took its project out of the list, or
  the [update](36-what-changed.md) found no repository for it. It still works, with its board and its worker sessions. Open its folder as
  a project to put it back in its place.

---

[← Back to Contents](contents.md)
