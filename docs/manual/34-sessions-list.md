<p align="right"><a href="contents.md">☰ Contents</a></p>

# The Sessions list

> Status: draft

The column on the left shows everything that is going on: what waits for you, each of your
projects with its PMs, their running work and your own sessions, and the sessions that are in
no project.

![The Sessions list: what needs you, a project with its PMs, their running work and your own sessions, and the plain sessions](img/list-look-boxed.png)

## From top to bottom

1. **Needs you**: every question and every approval that waits for you, from all projects.
   You can answer right there. See
   [Needs you](09-notifications.md#needs-you-everything-that-waits-in-one-place). Under it,
   **Awaiting PRs** has the open pull requests. With nothing waiting, neither is there.
   Click the **Awaiting PRs** heading to fold that block to one line, and again to open it: see
   [Folding Awaiting PRs](#folding-awaiting-prs).
2. **Projects**: a heading for each [project](26-projects.md) you opened. Under it are its
   [PMs](26-projects.md#the-projects-pm), each with its running work, and then
   [your own sessions](#your-own-sessions-in-a-project) in that project.
3. **Plain sessions**: the sessions you started yourself that are in no project. Without any
   projects this heading is not there, and the list is just your sessions. Click the heading to
   fold them to one line, and again to open them: see
   [Folding the plain sessions](#folding-the-plain-sessions).

## A project's heading

**Click it** to fold the project to that one line, and again to open it. It opens no session.
To see the project's sessions as you left them, click one of them, or choose **Show project** in
its menu.

- **+ PM** adds [another PM](26-projects.md#more-than-one-pm) to the project. A project with no PM
  says so under its heading.
- **⋯** (or a right-click) has everything else: **Show project**, a new worktree, the project's
  settings, its [worktrees](35-worktrees.md#where-you-see-them), renaming, moving it up and
  down, and with several PMs **Pause all**, **Stop all** and **Resume all**.
- **The coloured dot** changes the project's colour. **Double-click the name** to rename it.

At the end of the heading, a few words say how the project stands, with all its PMs added up:

| You see | It means |
|---|---|
| **1 needs you** | One session in this project asks for your approval or asks you a question. Your own sessions in its folders count too |
| **1 crashed** | A session ended by itself |
| **1 stuck** | Something broke on an item, such as its finish command |
| **1 keeps failing** | A session runs into the same error again and again |
| **2 waiting for you** | Two things are your move: an item its PM left for you, such as a pull request to merge or work you put on hold, or a review that has come back |
| **3 working** | Three items are being worked on or checked, and none of those calls you |
| **paused** | The work is paused or stopped. Nothing new is started |
| **1 PM paused** | One of its PMs is paused, and others are not |
| **PM replied** | The project is folded, and a PM in it finished what it was doing and waits for you to read it |
| **working** | Only a PM itself is busy |
| **calm** | There is work, and right now nobody is working on it |
| **idle** | There is no work |

**Point at a count that calls you** to read which ones it means and why. **Click it** to go to the first one:
an item opens on its PM's board, a session opens itself. With the keyboard, press `Tab` from the heading: the
same list opens under it, and `Enter` goes there.

A folded project says the same, so nothing in it can call you without the heading saying so.
Point at the other words to read the jobs behind them, for each PM by its name.

## A PM's row

Each PM has a row of its own, with a small **PM** badge in front. **Click it** to open the PM's
conversation, with its board on the **Board** tab.

From left to right the row has the badge, the PM's name, the branch it is on, how it stands in
words, and the icon of its AI, with a ring that turns while the PM is busy.

- **In a narrow list the branch gives way first**, then the end of the name. In the narrowest
  lists the words stand under the name. Point at the row to read name and branch in full, with
  the PM's jobs.
- **not started**: nobody has written to this PM yet. It waits for your first message, and a
  click does not start it.
- **paused**: this PM starts nothing new. The other PMs go on.
- **Fold a PM's work** with the small arrow in front. Its row then says what is under it, such as
  **1 needs you · 1 waiting for you · 3 working**. You can point at those counts and click them, as on the heading.
- **Right-click the row** for the PM's own menu: **Show the board**, **Pause the work**, **Close
  session**, **Remove this PM** and more.
- **The ✕** at the end of the row, there while you point at it, asks what you mean: **Close for now**,
  or **Remove this PM**. Only the second one takes the row out of the list. See
  [Closing or removing a PM](26-projects.md#closing-or-removing-a-pm).

A click never starts a PM that you closed: its card says that it is closed, with the button **Open
this PM again**, also after a restart. A PM that was running when you closed Switchboard comes back like your other
sessions: by itself, or when you click it. That goes for one whose card you had hidden or
collapsed too.

## The work under a PM

Under each PM, one step in, is what is running for it. Each line is one item of a job: its
number, its title and its stage.

- **Click a line** to open the session that works on it.
- **An item that has no session yet**, or whose session was closed after it reported, is there
  too. Clicking it shows the board, and starts nothing. (Close a worker session *before* it
  reported and its item is [cancelled](26-projects.md#if-you-close-a-worker-session-yourself),
  so its line goes.)
- **An item that waits for you, or is stuck, says so** in the place of its stage. Point at the line to
  read why. Clicking the line shows it on the board when it has no session. See
  [When an item needs you](26-projects.md#when-an-item-needs-you).
- **A finished item leaves the list.** It is on the board, with everything else that is done.
  Its sessions leave the list with it, and are not counted in it any more. One that is still
  busy, that needs you or that you pinned stays until that is over. Something it left running
  in the background keeps it busy, and one that crashed stays too.
- **A review** is one step further in, under the item it checks.

The branch, the pull request and the worktree of an item are on the
[board](26-projects.md#its-branch-its-pull-request-and-its-worktree), not in the list. Only while a
worktree is being made, or when making one went wrong, does the project have a line for it. When it
was made with something left out, there is a small **notes** button on the project's heading: see
[Notes on a new worktree](35-worktrees.md#notes-on-a-new-worktree).

## Your own sessions in a project

A session you start yourself in one of a project's folders stands under that project, after its
PMs. No PM manages it: it works as any session does, and it is not on a board.

Take the project out of the list, and its own sessions are with the **Plain sessions** at the
bottom. Open it again, and they are back under it.

## A session that was started for another

It stands one step in, under the one it was started for. That is the only rule:

- a session you [sent work to](20-dispatch.md) is under the session you sent it from,
- a review a PM asked for is under the item it checks.

Good to know:

- **Fold them away** with the small arrow on the row above. If one of them then calls you, the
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

## Folding the plain sessions

Click the **Plain sessions** heading and only that line is left, with how many there are:
**Plain sessions · 6**. Click it again to see them.

- When one of them calls you, the folded heading says so in the words a folded project uses, such
  as **1 needs you** or **1 waiting for you**. Click those words to go to that session and open
  the section. A question or an approval is in **Needs you** as well, as always.
- It stays folded until you open it, also after a restart. A session you start meanwhile only makes
  the number go up.
- **Collapse everything** and **Expand everything**, in the list's **⋯** menu, include it.
- Folding only tidies the list. The sessions keep running, and their cards stay where they are.

## Putting things in order

- **A project:** drag its heading up or down, or choose **Move project up** or **Move project
  down** in its **⋯** menu.
- **A PM, or a session of your own:** drag its row, or press `Ctrl+Alt+↑` and `Ctrl+Alt+↓` while
  you are in it. A PM moves among the PMs of its project and takes its work along. Your own
  sessions move among those of the same project, and plain sessions among the plain ones. See
  [Putting sessions in the order you want](02-sessions.md#putting-sessions-in-the-order-you-want).

A line shows where the row will land. No line means that it can't go there. The lines under a PM
keep the order of its board. Your order, and what you folded, are still there after a restart.

## What is on screen now

A small window mark shows what the main window is showing: it is on the heading of the project,
or on your plain sessions when the sessions in no project are on screen (on their heading, while
it is folded). See
[A workspace for each project](07-workspace.md#a-workspace-for-each-project).

## With the keyboard

- `Ctrl+1` to `Ctrl+9` go to the first nine sessions of what is on screen, from top to bottom.
  In a project that is its first PM, that PM's work, the next PM with its work, and then your
  own sessions. Pinned sessions come before all of them. What you folded counts too, so the
  numbers don't change when you fold something.
- `Tab` goes through the rows, their arrows and their menus. `Enter` on a project, or on
  **Plain sessions**, folds it or opens it, and `Enter` on a PM or a session goes to it.
- A screen reader hears the list as a tree: how a project stands, and what is under what.

## Three looks

**Settings ▸ Appearance ▸ Sessions list look** has **Boxed**, **Tree lines** and **Status
column**. The list has the same things in the same order in all three. See
[Three looks for the list](02-sessions.md#three-looks-for-the-list).

You can also have your sessions
[across the top](07-workspace.md#listing-sessions-across-the-top-instead) of the window.

## If something goes wrong

- **A session is not under its project.** Its folder is in another repository, or in none.
  Right-click it and choose **Copy folder path** to see which folder it is in.
- **A click on a project only folds it.** That is how it works since version 0.9.1. Click one of
  its PMs or sessions, or choose **Show project** in its **⋯** menu.
- **I can't see a PM's branch.** The list is too narrow for it, or the PM is on no branch. Point
  at the row: the branch is there when it has one.
- **An item is gone.** It is done, or it was ended another way. Open the PM's board to see
  how it ended.
- **I can't find a project's worktrees.** Choose **Manage worktrees…** in the project's **⋯** menu, or
  press **Details** on an item's row of the board. See [Worktrees](35-worktrees.md).
- **My groups are gone.** Up to version 0.8.167 the list also had groups of sessions, which you made
  or which made themselves, and groups of projects. Your sessions are all still there, in the
  order they had: under their project, or under **Plain sessions** when they are in none. The
  groups are in the copy that the update made: see [What the update changed](36-what-changed.md).
- **A PM has a row of its own, outside every project.** You took its project out of the list, or
  the [update](36-what-changed.md) found no repository for it. It still works, with its board and its worker sessions. Open its folder as
  a project to put it back in its place.

---

[← Back to Contents](contents.md)
