<p align="right"><a href="contents.md">☰ Contents</a></p>

# Worktrees

> Status: draft

A **worktree** is a branch of a repository, checked out in a folder of its own. Two sessions that
each have one can work at the same time without changing files under each other. A project's
[PM](26-projects.md#the-projects-pm) makes one for every item it hands out, and removes it when the item is
done, so for that work there is nothing to do here. This page is for looking at them, and for
making and finishing your own.

You need a [project](26-projects.md) first.

## Where you see them

- **All of a project's worktrees:** **⋯** on the project ▸ **Manage worktrees…**.
- **The one an item is worked on in:** open the project's [board](26-projects.md#the-board) and press
  **Details** on the item's row.

The Sessions list itself shows none. Only while one is being made, or when making it went wrong, is
there a line for it under the project.

![The Manage worktrees window of a project: the main folder and two more, each with its menu](img/worktrees-window.png)

Each one is named after its branch, with its folder under it. One with no branch (git calls it
"detached") is named by its folder first, such as **orch-docs · detached at 702da43**. Beside and under the
name:

| You see | It means |
|---|---|
| **↑2 ↓3** | Two commits that aren't on main yet, and three on main that this one doesn't have |
| **+120 −8** | The lines it changes, counting what isn't committed yet |
| **no PR**, **PR open**, **PR merged** … | [How its pull request stands](#how-its-pull-request-stands) |
| **The main folder** | The repo's own folder, not one that was added |
| **Made outside Switchboard** | Somebody made it with git, not with Switchboard |
| **Works here: Fix the login** | The session at work in it. Point at the words for all their names |
| **Made by *session*, 4 min ago** | Nobody is in it. That session made it. Click the name to go there |
| **No session in it. Last used 3 days ago.** | Nobody is known to have made it, and this is when anything last changed in it |
| **No sessions here yet** | Switchboard knows neither |

The numbers of a project are refreshed when a session in it finishes a turn, after you
do something with one of its worktrees, and when you switch back to the app. Switch back
within about ten seconds of the last refresh, and the next one comes at the end of those
ten seconds instead of at once. With many worktrees the numbers can take a few seconds to
fill in: Switchboard reads only a few at a time, so that it doesn't slow your computer
down.

**⋯** on a worktree (or a right-click) has what you can do with it:

- **New session in this worktree** starts one in its folder.
- **Open folder in editor** uses the editor chosen in **Settings ▸ General ▸ Editor**.
- **Hide this worktree** takes it out of the window. Bring back what you hid with **Show 1 hidden
  worktree**, at the foot of the window. The main folder can't be hidden.
- **Update from main**, **Push & open pull request…**, **Merge into main locally** and **Remove
  worktree…** are for [finishing it](#finishing-a-worktree).

## Making a new worktree

1. Choose **New worktree…** in the project's **⋯** menu, or press `Ctrl+Shift+N` (also in the
   command palette, as **New worktree…**). The shortcut uses the project you last
   clicked in the Sessions list (the project itself, or a session of
   it), or that of the session you last worked in, whichever was later. You worked in a
   session when you went to it, or clicked or typed in it or on its tab, also in a window of
   its own. When nothing says which of your projects you mean, a **Project** box says **Pick a
   project**, and you can't go on before you have.
2. Under **What's it for?**, say what the work is. That becomes the session's
   name, and suggests a branch name.
3. Check the **Branch** and **Start from**:
   - A new branch name makes a new branch, starting from **Start from**. That
     is the project's own starting branch if you set one (see
     [Where new worktrees start from](#where-new-worktrees-start-from)), otherwise the repo's main branch on
     its remote, such as `origin/main`. You can type or pick a different one for
     this worktree only.
   - The name of a branch that already exists checks that branch out as it is.
   - A branch that is already checked out in another worktree can't be used
     (git allows one folder per branch).
4. Click **Create & start** (or press `Ctrl+Enter`).

The dialog closes straight away. The new worktree appears under the
project in the Sessions list with a progress bar while it is built, and its session starts in it
when it is ready. When it starts from a branch on the remote (such as
`origin/develop`), Switchboard first fetches that one branch, so the worktree
begins at its latest commit rather than at whatever was last downloaded. You can keep working in other sessions meanwhile. If
something goes wrong, its line says what, and nothing else is affected:

- **Couldn't create it** — git refused (its own words are shown). Nothing was
  left behind. Click **Dismiss**.
- **Setup failed** — the worktree is there, but the setup command
  (**[Then run](#what-a-new-worktree-gets)**)
  failed. Choose **Start session anyway**, **Keep, no session**, or **Discard
  worktree** (which removes the folder and the brand-new branch).
- A line like **Not copied** or **Not shared** means one copy or share step was
  skipped; the rest went ahead.
- **Couldn't fetch** *branch* means the latest copy of the starting branch could
  not be downloaded (you're offline, or the remote didn't answer within 30
  seconds). The worktree is still made, from the copy of that branch already on
  your computer, so it may be behind. Hover the line for git's own words.

### Notes on a new worktree

A line that begins **Not copied**, **Not shared** or **Couldn't fetch** is a
note: the worktree was made, and one step was skipped. Once its session has
started, the note is behind a small **notes** button on the project's heading, also when
the project is folded. It says which branches it is about.

Point at the button to read the notes. Or click it, or reach it with `Tab` and
press `Enter`: they open with a **Dismiss** button. `Escape` closes them and
keeps them. **Dismiss** clears all of them.

To stop a **Not copied** note for good, put the file in the main folder, or take
it off the [copy list](#what-a-new-worktree-gets).

Switchboard keeps the notes of the eight worktrees it started last, until you
dismiss them, remove the worktree, or close Switchboard.

## What a new worktree gets

You set this for each project: **⋯** ▸ **Project settings…**, part **Worktrees**. It is saved
in the app, not in the repo.

A new worktree has only the files git tracks; these three steps
fill in the rest:

1. **Copy into each new worktree** — small files each worktree should have its
   own copy of, such as `.env`. One per line, written relative to the repo.
2. **Share between worktrees (link, don't copy)** — big folders git ignores,
   such as `node_modules`, linked from the main folder instead of copied. Only
   folders git ignores can be shared; anything else is refused and the dialog
   says so. It's off by default because a branch that changes its dependencies
   would change them for every worktree sharing the folder.
3. **Then run** — a command run in the new folder before the session starts,
   such as `npm ci`. The new-worktree dialog has a box to skip it for a quick
   look.

### Where new worktrees start from

**New worktrees start from** is the branch each new worktree's branch is made
from. Leave it empty and Switchboard picks the repo's main branch on its remote
(`origin/main`, or whatever the remote calls its default), then a local `main`
or `master`, then the branch your main folder is on. The box shows that default
in grey.

Set it when your day-to-day branch isn't the remote's default, such as a
`develop` branch:

- Write the branch name, such as `develop`. If the remote has that branch,
  Switchboard uses the remote's copy (`origin/develop`) and fetches it before
  each new worktree, so you start from the latest. A branch that exists only on
  your computer is used as it is. A tag works too.
- The new-worktree dialog fills it in for you; you can still pick another branch
  for one worktree.
- **Update from**, the numbers beside each worktree, and the branch a pull
  request goes into all follow it too, so a `develop` project updates from
  `develop` and opens pull requests into `develop`.
- A branch on another remote works too: write it in full, such as
  `upstream/develop`. New worktrees and **Update from** fetch it from that
  remote, and pull requests go into `develop`. Which GitHub repository a pull
  request opens on is the one `gh` is set to use (`gh repo set-default`), as
  it is when you run `gh pr create` yourself.
- In a clone made with `--single-branch`, Switchboard still fetches the latest
  copy of the starting branch. A branch that kind of clone has never downloaded
  isn't listed, though, so the setting uses the default until you fetch that
  branch once yourself (for example
  `git fetch origin develop:refs/remotes/origin/develop`).
- If the branch is deleted later, nothing breaks: the new-worktree dialog says
  it can't find it and uses the default instead, until you change the setting.
  Right after the app starts, before the numbers beside the worktrees appear,
  the **⋯** menu can still say **Update from** the deleted branch for a moment.
  Clicking it then updates from the default, and the message afterwards names
  the branch it really used.

**A PM in a worktree is the exception.** What it hands out starts from the PM's own branch, and
that is also the branch those worktrees are compared with, updated from and send their pull
requests to. See [A PM on a branch of its own](26-projects.md#a-pm-on-a-branch-of-its-own).

### Where worktrees go

New worktrees go in one folder **outside** the repo, so they never show up as
new files in your main folder. By default that is `switchboard-worktrees` in
your home folder, with one folder per repo inside it, and one per branch inside
that (for example `switchboard-worktrees\MyRepo\feat-login`). If you pick the
folder that holds the repo itself (say `C:\Projects` for `C:\Projects\MyRepo`),
worktrees go in `C:\Projects\MyRepo.worktrees` so they stay out of the repo.
Change it for
every project in **Settings ▸ General ▸ Worktree folder**, or for one project in
its settings.

## When a folder is already in use

If you start an ordinary session (with **+ session**, `Ctrl+N`, or by dropping a
folder on the window) in a folder another running session is already using,
Switchboard asks first: two sessions in one folder can switch branches or
overwrite files under each other. You see which session is there, its branch and
how many files it has changed, and choose:

- **New worktree…** — opens the new-worktree dialog for that repo (opening it as
  a project if it isn't one yet). Nothing is made until you click **Create &
  start**.
- **Share folder** — start the session there anyway. Fine for questions and
  reading.

Tick **Don't ask again** to remember your answer, or set it in **Settings ▸
General ▸ When a folder is already in use** (Ask / Always share the folder /
Always offer a new worktree). **New session in this worktree** and
**Duplicate** never ask: those already say "here".

## Finishing a worktree

A worktree's **⋯** menu carries the end of its life. It is the same menu in the Worktrees
window and in an item's **Details**. "Main" below means the
project's starting branch: `main` unless you set
[where new worktrees start from](#where-new-worktrees-start-from), and the menu
uses that branch's name.

### How its pull request stands

Beside the branch, one small grey word says where its pull
request stands, so you can see which worktrees are still in progress, waiting on
review or done without opening GitHub:

- **no PR**: nobody has opened a pull request for this branch yet.
- **PR draft**, **PR open**: a pull request is open (as a draft, or ready for
  review).
- **PR merged**: its work is in. This worktree is probably ready to
  [clean up](#clean-up-finished-worktrees).
- **PR closed**: it was closed without merging.

A dot after the word (**PR open •**) means the branch has commits you haven't
pushed yet, so the pull request doesn't have them. Hover the word for the pull
request's number and how many commits aren't pushed. **Click it** to open
the pull request in your browser. An item on a [board](26-projects.md#the-board) says the same
of its own pull request, and the open ones are listed at the top of the Sessions list, in
[Awaiting PRs](09-notifications.md#awaiting-prs-the-pull-requests-that-wait-on-you).

Some things to know:

- This needs the GitHub CLI (`gh`), installed and signed in, the same one
  **Push & open pull request…** uses. Without it the word simply isn't shown:
  no error and no prompt. Run `gh auth login` in a terminal if you want it.
- Switchboard asks GitHub once per project when the app starts, when you switch
  back to it, and after you use a worktree's **⋯** menu to update, open a pull
  request, merge or remove. It doesn't keep checking in the background, so a pull request
  merged on GitHub shows up the next time you come back to the app (it asks at
  most once a minute, so give it a minute if you just merged).
- When Switchboard can't be sure, it shows nothing rather than a wrong word. For
  example, a new branch that reuses the name of an old, merged one gets no word
  until it has a pull request of its own.
- The main folder has no such word: it's on the branch pull requests go into.
  A repo with no remote has none at all.
- It only ever reads. Nothing about it pushes, opens or changes anything on
  GitHub; it only opens the page.

### Update from main

**Update from main** (it shows how many commits behind you are) brings main's
new commits into the worktree's branch. When main is a branch on a remote,
Switchboard first fetches the latest copy of that one branch from that remote,
then **merges** main in. It merges rather than rebases so a branch
you have already pushed, or opened a pull request for, never needs a force-push.

- **Changes that aren't committed** stop it before anything happens, and the
  dialog lists the files. Commit them (or ask the session to), then try again.
  Nothing is stashed for you.
- **A file of yours that main would write over** stops it too, before anything happens: a file
  that Git ignores here, such as a local settings file, or one you changed and told Git not to
  look at. The dialog lists them. Move or rename them, then try again. The rules are the ones under
  [Merge into main locally](#merge-into-main-locally), also for a Git older than 2.38.
- **If both sides changed the same lines,** git stops half-way and Switchboard
  leaves the folder exactly like that, so nothing is lost. The dialog lists the
  files and offers three ways on:
  - **Ask *session* to resolve** sends the worktree's session a message naming
    the files and asking it to resolve them, run the tests and commit the merge.
  - **Abort the update** puts the worktree back exactly as it was.
  - **I'll do it myself** just closes the dialog. The merge stays in progress
    until you finish it (resolve, then commit) or run `git merge --abort`.

There is one case in which a conflict is not left for you: when main brings a file that
you already have here with the same text and that Git ignores. If you gave up on that merge later, Git
would delete your file. So nothing is changed, and the dialog lists the files. Delete or move them (the
update brings the same text), then update again.

Switchboard never resolves a conflict for you.

### Push & open pull request…

A pull request is how a worktree's work gets into main. **Push & open pull
request…** pushes the branch and opens a pull request into main with the GitHub
CLI (`gh`). The title starts as what you said the worktree was for (or its
session's name), and the description lists the worktree's sessions and what each
is working on. Edit both, and tick **Open as a draft** if it isn't ready for
review. GitHub opens in your browser when it's done.

- If a pull request is already open for that branch, the dialog says so and
  offers **Push new commits and open it** instead of making a second one.
- If `gh` isn't installed or isn't signed in, the dialog says which (run
  `gh auth login` in a terminal), and nothing is pushed.

### Merge into main locally

Only for a repo with **no remote** (nowhere to push a pull request to): **Merge
into main locally** merges the branch into main in the main folder, after you
confirm. The main folder has to be on main with nothing uncommitted. If the two
branches conflict, nothing is merged and the main folder is left as it was;
update the worktree from main, resolve it there, then try again.

**Files that Git ignores are safe.** If the branch brings a file where you have one that Git
ignores, such as a local settings file, Git would write over yours without a word. Switchboard
looks first, merges nothing, and lists the files (the first 50, and how many more there are).
Move or rename yours, then merge again. A file with the same text as the one that comes (up to
32 MB) is no reason to stop. It also stops when the branch changes a file that you changed too and
told Git not to look at (`git update-index --assume-unchanged` or `--skip-worktree`). With a Git older
than 2.38 it stops more often than it has to: also for a file that only main removed or changed since the
branch was made.

If a merge fails, Git can reset files you told it not to look at. Switchboard copies those first,
into `switchboard-kept` in the repository's `.git` folder, and puts them back. The copies are gone afterwards. If one can't be
put back, because another program has the file open, the message says where the copy is.
Look there too if Switchboard or the computer stopped in the middle of a merge.

If main renamed a folder and the branch added a file to it under the old name, the merge goes
through and the file stays under the old name. A box lists such files, but not when
main split the folder over two or more others. Move them if they belong in the new folder.

Work of a [PM on a branch of its own](26-projects.md#a-pm-on-a-branch-of-its-own) is merged into that
branch, in the folder that has it checked out. The same check is made there.

### Remove worktree…

**Remove worktree…** asks once and tells you what you would lose:

- **Files changed but not committed** are listed, and the button becomes
  **Remove anyway**. Those changes are lost if you go ahead.
- If the branch has **commits that aren't on main** and no merged pull request,
  it says so and **Keep the branch** is ticked: the folder goes, the commits
  stay, and you can check the branch out again later. Untick it to delete the
  branch too. A branch whose pull request was merged starts unticked.
- **Open sessions in the worktree are closed first.** Their conversations stay
  in History (Claude Code keeps them, and Switchboard never deletes them).
- **Linked folders such as `node_modules` are unlinked before anything is
  deleted,** so the real folder in your main folder is never touched. The same
  goes for links you made yourself. If Git then refuses to remove the worktree,
  every link is put back as it was. If one can't be, because something else is in
  its place by then, the message says which one and where the link is now (a
  folder beside the worktree, with `.links-` in its name, where the links are
  numbered). If Switchboard can't look into a folder of the worktree to see
  if there is a link in it, or can't take a link out, it deletes nothing and says
  why. Links made in WSL are taken out the same way.
- **Links that are committed in the repository** don't get in the way. A worktree
  with nothing changed in it is removed like any other. If you changed one of
  those links, it counts as a changed file and is listed like the others. This
  needs Git 2.36 or newer; with an older one, the worktree stays and the message
  says that Git is too old.
- **A changed file that Git was told not to look at** (`git update-index
  --assume-unchanged` or `--skip-worktree`) counts as a changed file too, although
  `git status` doesn't show it.
- **Sometimes only the folder is left,** because a program still has it open. Git
  no longer has the worktree then, so it is off the list. The message says what
  is still in the folder, and where the links that were in it are. If you asked
  for the branch to be deleted too, it was not. Once nothing uses the folder,
  delete it yourself.
- **A big worktree gets the time it needs.** There is no time limit as long as
  what was in the folder is still going. Files another program makes and deletes
  there don't count. When nothing has gone for about three minutes, Switchboard
  stops Git, and the message says what state the worktree is in.
- **A removal can stop half way:** Git was stopped, the computer went down, or a
  file could not be deleted. Part of the folder is still there then, and the
  worktree stays in the window with a line that says so. While a worktree is being
  removed, its line says that instead, and its menu offers nothing that has to
  wait for it. Choose **Remove
  worktree…** again. It lists what is still in the folder and names what Git
  doesn't have, or has differently, because that could be yours: changed and new
  files, new folders as a whole, and submodules with work in them. If there are
  many, it names the first ones and says how many more there are. Files that your
  `.gitignore` leaves out are not named there. **Delete the rest** then deletes
  what you were shown, links aside as always, and the worktree is gone. If a file
  or a link is new or has changed since you were shown the list, nothing is deleted
  and you are asked again. If something changes later, while the rest is already
  being deleted, Switchboard stops there and keeps that file. What was deleted
  before it is gone.
  Switchboard does this only when Git still has the record of that worktree at
  that place. Any other folder without a checkout in it is left alone, and the
  message says so.
- **A worktree on no branch** may have commits that nothing else has. The dialog
  says how many no branch, tag or remote has: they may be lost with it.
- **A worktree that is locked in Git** (`git worktree lock`) is never removed,
  not even with **Remove anyway**. The message says that it is locked, with the
  reason if one was given. No session is closed and nothing in it is touched. To
  remove it, run `git worktree unlock` with the worktree's folder first.

If a different checkout has appeared at that folder since, Switchboard refuses
and removes nothing. The main folder can't be removed.

A worktree you delete outside the app (in a terminal or Explorer) drops off the
list the next time it's read: when you come back to the Switchboard window, or
when any session in that project finishes a turn. So a worktree a session
removes or makes itself (with `git worktree remove` or `git worktree add`)
shows there as soon as that session stops, without you clicking away.

Whenever Switchboard removes a worktree (**Discard worktree**, or **Remove
worktree…** above), it unlinks shared folders first, so the real `node_modules`
in your main folder is never touched. If the worktree can't be removed after all,
the links are put back. If a discard stops half way, the project says so in the Sessions list and names
what is left: choose **Discard worktree** once more to delete the rest.

### Closing the last session in a worktree

When you close a session with its **✕** (on its tab, on its row in the Sessions
list, with a middle-click on the tab, or from a popped-out window) and it is the
**last session working in that worktree**, the usual "Close?" question has one
more line: **Also remove the worktree *folder* (branch *branch*)**. Tick it to
close the session and remove the worktree in one go, instead of going to its
**⋯** ▸ **Remove worktree…** afterwards.

- **The box starts unticked** the first time, because removing deletes a
  folder. After that it starts the way you last left it.
- **Under the box** you see what removing would mean, the same facts **Remove
  worktree…** shows: commits that aren't on main, and whether the branch is
  kept. It is kept unless everything on it is already on main; to delete a
  branch whose pull request was merged, use **Remove worktree…**, which lets
  you choose.
- **If anything would be lost, the box can't be ticked** and says why: files
  changed but not committed, or a folder Switchboard couldn't check. You can
  still close the session; commit first, or use **Remove worktree…**, which
  lets you remove anyway.
- **Ticked, Close and remove** ends the session first, then removes the
  worktree exactly as **Remove worktree…** does, and says when it's done.
- **Cancel** closes nothing and removes nothing.

You get the plain "Close?" question, with nothing about the worktree, when the
session is in the main folder, in a folder that isn't part of a project, or in
a worktree another session is still working in. A worktree Claude Code moved the
AI into by itself (see below) isn't offered either: that one is Claude Code's.

### Closing many sessions at once: Close all, Close others

**Close all sessions** (in the command palette) and **Close other tabs in this
group** (on a tab's right-click menu, in the main window or a popped-out one)
close several sessions with one question. When that would leave one or more
worktrees with **no session at all**, the question lists them, one line each:
**Also remove the worktree *folder* (branch *branch*)**.

- **Every box starts unticked**, every time. A close-everything action never
  removes a folder unless you tick it for that folder. (The single close's
  remembered choice doesn't carry over here.)
- **Tick the ones you want gone.** The button then says **Close and remove 1
  worktree** (or 2, 3, …). The sessions close first, then each ticked worktree
  is removed exactly as **Remove worktree…** removes it, one after another.
  **The branch is always kept**; delete it afterwards if you want to.
- **Under each line** you see commits on the branch that aren't on main.
- **A worktree that would lose something is greyed out** with the reason:
  files changed but not committed, or a folder Switchboard couldn't check. It
  can't be ticked and is never removed. The sessions still close.
- **Only worktrees really left empty are listed.** The tab you keep with
  **Close other tabs**, a pinned session **Close all** keeps, or any other
  session still working in a worktree keeps that worktree off the list. The
  main folder and folders that aren't part of a project are never listed.
- **If a ticked worktree still can't be removed** (something changed since you
  were asked, or a session there didn't stop in time), one message at the end
  lists each one and why. The others are still removed.
- **Nothing ticked** closes the sessions exactly as before. **Cancel** closes
  nothing and removes nothing. With a long list, the list scrolls and the
  buttons stay where they are.

When no worktree would be left empty, you get the same plain question these
commands always asked.

### Clean up finished worktrees…

When several pieces of work have finished, their worktrees pile up. **Clean up finished worktrees…** on the project's **⋯** menu
removes them in one go.

It lists every worktree of the project except the main folder. A worktree
counts as **finished** when all three are true:

- no session is open in it,
- nothing in it is uncommitted,
- its work is already in main: its pull request was merged, or it has no
  commit that main lacks.

Finished worktrees are at the top with their box ticked. Untick any you want
to keep. The others are greyed, each with the reason it was left alone ("2
files are not committed", "A session is open in it", "3 commits are not on
main"), so you can see why. Each row also says when the worktree was last
worked in.

**Remove N worktrees** then removes the ticked ones, one after another, the
same way **Remove worktree…** removes one: shared folders are unlinked first
and conversations stay in History. **Also delete the branches of the
worktrees removed** is ticked to begin with; untick it to keep the branches.
When it is done you are told once what went, and what did not go and why.

Good to know:

- Nothing is forced, and nothing happens until you press the button. Every
  worktree is checked again at the moment it is removed. One that gained an
  uncommitted file or a new commit since the list was read is refused and
  stays, with its branch.
- If a session is opened in a ticked worktree after you press the button,
  that worktree is left alone and the session is not closed.
- A worktree a [PM works in](26-projects.md#a-pm-on-a-branch-of-its-own) is not offered either,
  also when that PM has not started.
- A worktree locked in git (`git worktree lock`) is never offered.
- A worktree that has main itself checked out can be removed, but main is
  never deleted.
- A worktree with no branch (git calls it "detached") counts as finished when
  the commit it stands on is already in main.
- When git or GitHub can't say whether the work is merged, the worktree is
  not offered. Use **Remove worktree…** on it if you are sure.
- A brand-new worktree with no commits yet also has nothing main lacks, so it
  is listed as finished. Untick it if you are about to work in it.

## When the AI moves a session into a worktree

Claude Code can decide by itself to move a conversation into a git worktree
(when you ask it to work in one, or your project instructions say so), and to
move back out again. Switchboard follows it:

- **The Session view** gets one quiet line: "Moved to worktree *name*
  (*folder*)", or "Back in *name* (*folder*)" when it leaves.
- **The card's header** says **in *name*** before the branch, so you can tell at
  a glance where each session is really working. Hover it for the full folder.
- **Changes, History and diffs** show the worktree the AI is working in, not the
  folder the session started in.
- **In the project's Manage worktrees window,** that worktree now says the session works there. A
  worktree the AI just made appears by itself.
- **After a restart,** the session reopens in the worktree it was last in.

Switchboard only watches: it never creates, enters or leaves a worktree for the
AI. If it can't tell where the AI went, the views simply stay where they were.
The grey line is shown while the session runs; after a restart the AI's own
**EnterWorktree** step in the conversation still shows where it moved.

## Picking up a removed worktree's conversation

Removing a worktree never deletes its conversations. Open a session's History
(**All projects**): the worktree's conversations are marked **folder removed**.
Pick one and choose **Reopen in** *the project's main folder* (or **Choose a
folder…**); a new card carries the conversation on there, and keeps doing so
after a restart.

This also works when the AI had moved the session into the worktree by itself
and you removed the worktree before it moved back: History lists that
conversation under the worktree it was last in (marked **folder removed**),
not under the folder it started in.

## When two sessions want the same port or database

Worktrees keep each piece of work in its own folder, but they still share your
computer's ports and any local database their settings point at. Copying `.env`
into a new worktree (a common choice, see [What a new worktree gets](#what-a-new-worktree-gets)) means the new
worktree starts out using exactly the same port and database as the first one.

Switchboard watches for this while sessions run, and adds one marked line to
the Session view of the session that ran into it, naming the other session and
suggesting a fix. It notices:

- **A port that is already in use** ("address already in use", or a dev server
  saying "Port 3000 is in use"), when another running session uses that port.
- **Two servers started on one port**, for example two sessions both running
  `PORT=3000 npm run dev`.
- **Two worktrees with the same settings:** their `.env`, `.env.local`,
  `.env.development` or `.env.development.local` set the same `PORT` (or
  another `…_PORT` for a web server), or point `DATABASE_URL` (and similar
  settings) at the same database on your own computer.

The usual fix is to give the new worktree its own `PORT`, or its own database
name in `DATABASE_URL`, in its `.env`. Each clash is mentioned once; it can be
mentioned again after one of the two sessions closes.

Good to know:

- **It only warns.** Nothing is stopped, blocked or edited.
- Two sessions in the **same folder** are not warned about their shared `.env`:
  sharing that folder was your choice. Settings are only compared between
  folders of the **same repository** (a project and its worktrees), because
  unrelated projects often use the same default port.
- A command that only looks at text (such as `cat`, `grep` or `echo`) doesn't
  count as starting a server, and a server started more than half an hour ago
  is no longer assumed to be running.
- A port used by a program **outside** Switchboard is not reported, and
  databases on another computer are left alone (sharing one is usually on
  purpose).
- Settings are read when a session starts and when the AI moves it to another
  folder, so an `.env` you edit later is read at the next start.

## Good to know

- **"Made by" lasts while the session that made the worktree is in your list**
  and Switchboard is running. Close that session, or restart Switchboard, and
  it says how long since the worktree was last used instead. A worktree a
  session makes itself with git is only noticed for Claude Code sessions. One a
  session asks Switchboard to build for a new session names the session that
  asked, unless the build fails or you discard it. Then that request names
  nobody, even if a worktree on that branch is made later some other way.
- **Worktrees are read fresh** when the app starts and whenever you switch back
  to it, so one you add or remove in a terminal shows up then.
- **They stand in the order git lists them:** the main folder first.

## If something goes wrong

- **"Can't read this repo's worktrees right now"** — git couldn't answer (the repo moved, or git
  isn't installed). It tries again when you switch back to the app.
- **A worktree is missing from the window.** It may be hidden: look for **Show 1 hidden
  worktree** at the foot. If not, git doesn't list it: run `git worktree list` in the repo.
- **"Removing it stopped half way"** — choose **Remove worktree…** again. See
  [Remove worktree…](#remove-worktree).
- **An item's Details say "Its worktree is gone".** It was removed, as a rule because the item was
  done. Its branch is still there.

---

[← The Sessions list](34-sessions-list.md) · [Projects](26-projects.md)

[← Back to Contents](contents.md)
