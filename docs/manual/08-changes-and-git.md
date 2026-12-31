<p align="right"><a href="contents.md">☰ Contents</a></p>

# Changes & git

> Status: draft

## The branch line

Each card header shows where the session's folder stands in git: the branch
name (**⎇ main**) and how many commits you're ahead of the remote (**↑2**). It
updates as Claude works.

How many files have changed is the number on the **Changes** tab itself, just
to the left on the same row — **Changes 3**. (The branch line used to repeat
it; it no longer does.)

If the folder isn't a git repository, the line simply doesn't appear.

## The Changes tab

![The Changes tab listing three changed files, with the commit box above them](img/changes-tab.png)

*The Changes tab.*

![One changed file opened as a side-by-side comparison](img/changes-diff.png)

*Clicking a file shows what changed in it.*

Open the **Changes** tab on a card to see what this session has actually done to
your files. It used to be one flat list of full file paths; it is now grouped the
way every git tool groups things.

### The groups

| Group | What is in it |
|---|---|
| **Merge conflicts** | files git could not merge on its own — **always listed first**, because nothing else can be committed until these are sorted out |
| **Staged changes** | what a commit would capture right now |
| **Changes** | what has changed since you staged, or everything if you have staged nothing |
| **Untracked** | files git has never seen before |

A group only appears if it has something in it, each shows its own count, and you
can fold any of them shut by clicking the heading.

**A file can be in two groups at once.** If you staged a change and then edited
the file again, it appears under both **Staged changes** and **Changes** — with
*different* numbers in each, because those are two different sets of changes. That
is not a duplicate; it is the difference between what committing would capture and
what it would leave behind.

### The rows

Each row is: a coloured letter, the file's **name**, then its folder in grey.

| Letter | Meaning |
|---|---|
| **M** | modified |
| **A** | added |
| **D** | deleted |
| **R** | renamed |
| **C** | copied |
| **T** | type changed — a file replaced by a symlink or a folder |
| **U** | untracked |
| **!** | in conflict |

**The name comes first on purpose.** Before this, rows showed the whole path and
cut off the end when it didn't fit — which meant `…/components/FeedView.tsx` and
`…/FeedView.test.tsx` looked identical, and the only part that told them apart was
the part that got cut. Now the folder is what shortens, from the *front*, so what
you can always read is the filename.

**If the names are still cut short, make the list wider.** Drag the list's
right-hand edge — the thin line between the list and the diff. The pointer
turns into a left-right arrow when you are on it. The width you leave it at is
used by every session's Changes tab and is remembered when you restart.
Double-click the edge to put it back. From the keyboard, Tab to the edge and
use the left and right arrow keys; Home puts it back.

Click a row to see that file before and after. Hover it — or Tab to it — and
buttons appear over the right-hand end of the row, covering the line counts: **⧉** to open the diff in its own panel, **↗** to
open the file itself in the reader, and **⏱** to see that one file's history.

**⏱** switches the card to the **History** tab and filters it to the commits
that touched that file, with a chip at the top naming it. That is its own
section of the [History](22-history.md) page, including how to get back.

### The numbers

Each row shows how many lines were added and removed, and the bar at the top adds
them up along with a file count.

Some things genuinely have no line count, and switchboard shows nothing rather
than a zero:

- **An untracked file.** Git doesn't compare a file it has never seen, so there is
  nothing to count. `+0 −0` would read as "this new file is empty".
- **A binary file** — an image, a PDF. The row says **binary** instead.
- **A file that can't be read right now** — another program has it locked, or
  you aren't allowed to read it (see [A file that can't be read](#a-file-that-cant-be-read-says-so)).
  That one file has no numbers until it can be read again; every other row
  keeps its own.

A file whose name has a double quote, a backslash or a tab in it (possible on
Linux and macOS, not on Windows) gets its numbers like any other.

When anything is uncounted, the top bar says **(some uncounted)** rather than
implying a total it can't know.

### The top line

The header shows the branch (**⑂ main**), and arrows if your branch tracks one on
a remote: **↑3** for commits you haven't pushed, **↓1** for commits you haven't
pulled. Neither appears if you're level with the remote — or if your branch doesn't
track one at all.

**⟲** re-reads the project. Nothing watches your folder in the background, so if
you've changed files outside the app, that's the button.

### Filtering

Type in the box to narrow the list. It matches the whole path, so `lib/` finds
everything in a `lib` folder, not just a file called `lib`.

**It remembers where you were.** Leave the Changes tab for the conversation and
come back, and it reopens on the same file, at the same line —
you do not have to find your place again. If that file has stopped being a
change while you were away, because you committed or discarded it, the tab
opens clean instead of showing you a blank comparison. This lasts for as long
as the app is running; a restart starts fresh.

When there's nothing to show you'll see **Working tree clean**, or **Not a git
repository** if that's the situation.

### A flat list, or a folder tree

Beside the filter box are two small buttons: **☰** for a flat list and **⊟** for a
folder tree. The flat list is the default, and the choice is remembered for the
whole app, not just the one session. It is the same choice the History tab uses
for an opened commit's files (see the History page, "A flat list, or grouped by
folder"): change it in either place and both follow.

The tree groups the changed files by folder, and it **collapses folders that have
only one thing in them** — so you get one row reading
`src/renderer/src/components` rather than four nested rows that each contain
nothing but the next. Click a folder to fold it; the number on the right tells you
how many changed files are inside, so a folded folder never hides how much
changed.

A few things worth knowing:

- **In tree mode the rows stop repeating the folder**, because the folder is the
  row above them. In the flat list the folder is shown after each name, which is
  the point of that mode.
- **The rows are otherwise identical** — same letter, same numbers, same buttons
  when you hover.
- **The filter still works**, and the tree is built from what survives it: you
  will not see a folder whose only changed file the filter has hidden.
- **Which folders you have folded is forgotten when you leave the tab.** The
  flat-or-tree choice is remembered; the folding is not.

**Why flat is the default**, when a tree might look tidier: this tab is mostly
answering "what did the agent just change?", and a flat list answers that at a
glance where a tree asks you to expand things first. The tree earns its keep on a
big change set, which is exactly when you'll want to reach for it.

### Submodules: the changes inside them

Some projects include other git repositories inside them, called **submodules**.
git itself only reports a submodule as a single entry, not the files inside it,
so a session that edits files in a submodule used to leave you one row with an
empty diff.

Now a submodule with changes is a row with a **▸** and a small **submodule**
tag. Click it to open it:

- **The files changed inside it** are listed underneath, with their letters and
  `+/−` numbers like any other row. Click one to see its diff. The "before" side
  comes from the submodule's own last commit, so the diff is right.
- **"Pointer moved: abc1234 → def5678"** appears when somebody committed inside
  the submodule. Your project records which commit of the submodule it uses, and
  this line says that commit is no longer the one checked out.
- **"Not checked out here, so its files cannot be shown"** appears for a
  submodule whose files were never fetched into this folder. There is nothing
  inside it to list.
- **"Could not read this submodule: …"** appears if reading it failed or took
  longer than five seconds. The rest of the list is not affected.
- **A submodule in a merge conflict** is listed under **Merge conflicts** with a
  **!** and the tag **submodule · conflict**. The conflict is about which commit
  of the submodule your project should record: the two sides of the merge
  recorded different ones. Open the row and the first line says which: "In a
  merge conflict: ours records abc1234, theirs records def5678." switchboard
  doesn't choose for you; pick one with git, then stage the submodule.

A few things worth knowing:

- **It is read-only.** You can read every change inside a submodule here, but
  you can't stage, discard or commit inside it from this tab. Those buttons
  would act on your main project rather than on the submodule. To work inside
  a submodule, open a session in its folder. On the submodule's own row, ＋ and
  − still stage and unstage the **pointer** (which commit your project uses).
  Discard and ⊞ are not offered there, because they would not touch the files
  inside.
- **A submodule inside a submodule** is listed as one quiet line and not opened.
  Open a session in the outer submodule's folder to see inside it.
- **Nothing is read until you open the row**, and nothing changes at all in a
  project without submodules.
- **The all-changes panel (⧉, below) does not include files inside
  submodules.** The submodule appears there as a single entry, the same as
  before. Read the files inside a submodule here in the Changes tab.
- **The same safety rules apply inside a submodule.** Nothing in the
  submodule's own settings can make switchboard run a program while it reads
  the submodule. See "When the tab says it couldn't read your project's git",
  below.

## Staging, unstaging and discarding

Hover a row and you get up to five buttons. Three of them just show you things
(⧉, ↗, ⏱); the other two **change your repository**:

| Button | What it does |
|---|---|
| **＋** | **Stage** this file — tell git you want this change in the next commit |
| **−** | **Unstage** it — take it back out |
| **↶** | **Discard** the change — throw it away |

**Which buttons a row gets depends on which group it's in**, and that's
deliberate:

- A row under **Staged changes** only gets **−**. A ＋ would be a button for
  something already done, and a ↶ there would throw away a change you'd
  deliberately kept.
- A row under **Changes** or **Untracked** gets **↶** and **＋**.
- A row under **Merge conflicts** gets **neither**. "Discard this conflict" could
  mean three different things (keep yours, keep theirs, abandon the merge) and git
  has a separate command for each — so switchboard doesn't guess. Resolve it, or
  use git directly.

The same buttons appear on each **group heading**, and there they act on
everything in that group. One exception: **discarding a group leaves its
submodules alone.** The confirmation says so by name ("The submodule libs/core
is left alone"), and the count it gives is only the files that will be
discarded. A group with nothing but submodules in it has no ↶ at all.

### Discard asks first, and it means it

**Discarding is the only thing switchboard does that can destroy work nothing else
has a copy of.** A modified file that's already been committed can always be
brought back; a brand-new file you discard is simply gone — not in git's history,
not in its index, not recoverable with a git command.

So discard always asks, and **the question names what's at stake**: one file by
name, or a count for a group. If you say no, nothing happens at all.

### If it doesn't work, it says so

Git can refuse for all sorts of reasons — another program holding the repository's
index, a file permission, a hook. When that happens you get a line at the top of
the list **in git's own words**, because that's the message that tells you what to
do about it. The list refreshes either way, so what you see is always what's
really there.

### Staging part of a file

Sometimes one file holds two unrelated changes and you only want to commit one.
Hover a row under **Changes** and press **⊞**.

A list appears at the bottom of the pane, one line per *part* of the file — each
saying where it starts and how much it changes (*"From line 42 — +6 −2"*). Press
**＋** beside a part to stage just that part.

Afterwards the file appears under **both** *Staged changes* and *Changes*: the
part you picked is ready to commit, and the rest isn't.

A few things worth knowing:

- **Nothing on disk is touched.** Staging a part only changes what git has
  recorded as ready — your file is exactly as you left it. That's why this has no
  confirmation step, unlike discarding.
- **The list refreshes after every ＋**, because staging one part moves the
  others.
- **⊞ only appears on unstaged, already-tracked files.** A brand-new file has no
  "parts" — git has never seen it — and a staged row's remaining change is on the
  other side of the list.
- **If git won't apply something, you'll see git's own words.** It also leaves
  everything exactly as it was — a refused patch changes nothing.

### Staging individual lines

When a part holds more than you want, you can pick single lines from it.

1. In the parts list, press **▸** beside a part. It opens to show that part's
   lines: removed lines on a red tint, added lines on a green tint, and the
   unchanged lines around them in grey.
2. Tick the lines you want. You can tick lines in **several parts** of the same
   file.
3. A **Stage N lines** button appears at the top of the list once something is
   ticked. Press it.

Only the ticked lines are staged. The rest of the file stays under **Changes**,
and the file on disk is not touched, the same as with whole parts.

It all works from the keyboard: **Tab** moves between the ▸ buttons, the tick
boxes and the stage button, **Space** ticks a line, and **Enter** presses a
button.

How a picked line is placed:

- **A removed line you tick** is removed. A removed line you leave unticked stays.
- **An added line you tick** goes where git shows it. When a block replaces lines
  (*"−one −two +ONE +TWO"*), git pairs them up in order: the first added line
  takes the place of the first removed line, the second of the second, and so on.
  So ticking *−one* and *+ONE* stages *ONE, two*. Ticking *−two* and *+TWO*
  stages *one, TWO*.
- If you tick an added line but keep the removed line it pairs with, the added
  line goes straight after it.

**One case is refused.** If the file's last line has no line break at its end,
nothing can be added after that line unless you also pick the change to it. You
get a message saying so, nothing is staged, and your ticks are kept so you can
add the missing line and try again. (Git would accept the change, but it would
join the two lines into one.)

A line marked *(no line break at the end of the line above)* is one git shows
because the line just before it has no line break at its end. Often that is the
only difference between a removed line and the added line that replaces it.

Your ticks are cleared after every stage, because staging moves the lines that
are left. Pressing a part's own **＋** stages the whole part and clears your ticks
too.

**If the file changed while you were ticking**, for example because the AI or a
terminal staged part of it, nothing is staged. You get a message, the list
refreshes, and you pick again. Switchboard checks this because a line is staged
by its line number, and those numbers move when the file changes.

**What isn't here yet:** unstaging individual lines. The parts list only shows
changes that aren't staged yet. To take lines back out, unstage the whole file
with **−** and pick again.

## Committing

Above the filter box there's a message box and a **Commit** button.

Type a message and press **Commit** — or **Ctrl+Enter** (**Cmd+Enter** on a Mac)
without leaving the box. Plain **Enter** makes a new line, because commit messages
often have more than one.

**The button tells you what it will capture** — *"Commit 3 staged files"* — and
that count is of everything you've staged, **not** of what the filter is showing.
`git commit` takes the whole staged set, so a count that followed the filter would
promise three files and commit thirty.

**The button is off until it can work, and it says why**: either you haven't
written a message, or you haven't staged anything. Those are two different
problems with two different fixes, so they get two different explanations.

**If the commit doesn't happen, you keep your message.** A rejected commit — a
hook said no, nothing was staged — never costs you the words you wrote.

### Your project's hooks run

If your project has a `pre-commit` hook — a formatter, a linter, a test run —
**it runs**, exactly as it would if you'd typed `git commit` yourself. If it
fails, the commit doesn't happen and **you see the hook's own output**, because
that's the message that tells you what to fix.

This is deliberate, and it's different from everything else switchboard does with
git. When switchboard *reads* your project — which it does constantly, without
being asked — it refuses to let the project run any program at all. A commit is
different: you pressed a button, and a commit that silently skipped your own
checks wouldn't really be a commit.

### The ⋯ options

Three things sit behind the **⋯** beside the Commit button. They're options on the
one commit, never a second button that also commits:

- **Amend the last commit** — replaces it instead of adding a new one. ⚠️ **This
  rewrites history**: if you've already pushed that commit, your next push will
  need to be forced. Because of that, when amend is on the button *changes its
  words* and a note appears under it, so you can't forget. Amend also works with
  nothing staged — fixing a message you just wrote is the main reason to use it.
- **Add a Signed-off-by line** — appends the trailer some projects require.
- **Skip this project's commit hooks** — the escape hatch for when a hook is
  wrong and you know it.

## Fetching, pulling, pushing

The branch line at the top has had **↑ 3 ↓ 1** style counts for a while with
nothing to do about them. Now it has buttons:

| Button | What it does |
|---|---|
| **⟳** | **Fetch** — ask the remote what's new. Changes nothing of yours. |
| **↓** | **Pull** — bring those commits down. Only appears when there are some. |
| **↑** | **Push** — send your commits up. Only appears when you have some. |

**↓ and ↑ are absent, not greyed, when there's nothing to do.** The counts beside
them tell you whether there is.

**They disable themselves while they're working.** These are the only things
switchboard does that talk to another machine, so they can take a few seconds — and
a button that didn't show it was busy would get pressed twice, which for a push
means pushing twice.

### Pull either works completely or does nothing

**Pull only fast-forwards.** If your branch and the remote have both moved,
switchboard won't try to merge them — it says so and changes nothing.

That's deliberate. A normal `git pull` either merges or rebases, and both can stop
half-way with a conflict. A one-click button that left you in the middle of a merge,
with no screen in switchboard for finishing it, would be worse than a button that
declines. So: it tells you, and you deal with it where you normally would.

**It also stops for a file of yours that it would write over.** If the pull brings a file where you
have one that Git ignores, such as a local settings file, Git itself would write over yours without a
word. Switchboard looks first, changes nothing, and lists the files in a box (the first 50, and how many more
there are). Move or rename yours, then pull again. A file with the same text as the one that comes (up
to 32 MB) is no reason to stop. It also stops when the pull changes a file that you changed too and told Git not to
look at (`git update-index --assume-unchanged` or `--skip-worktree`), and when it puts a file in the place of a
submodule that has work of yours in it.

This holds for the whole repository, also when your session is in a subfolder of it: a pull brings files
everywhere. The names in the box start at the repository's top folder, as they do in the list of changes, and
the box says which folder that is.

### Publishing a new branch

A branch you've never pushed has no "upstream", and git refuses to guess which
remote you meant. When that happens you'll see the message and an extra **↑**
appears — *"Publish this branch to the remote"*. That's a **second, deliberate
press**: switchboard won't publish a branch because you pressed Push once.

### Making a branch

On the **History** tab, every commit row has a **⑂** — *"New branch from here"*.
It asks for a name and starts the branch at that commit, which is what the commit
graph is for. Your folder then holds that commit's files, so the same check is made as for
a pull: if one of them would replace a file that Git ignores, no branch is made and a box lists the files.

Names are checked before git sees them: letters, digits, `.` `_` `/` `-`, and not
starting with a dash.

### Your credentials work as they always do

switchboard stops git from asking for a password **on a terminal** — there isn't
one, so it would just hang for ever. It doesn't touch how you're actually
authenticated: Windows Credential Manager, the macOS keychain, a `gh` helper, an
SSH key — all exactly as they are outside switchboard.

**What switchboard deliberately won't do:** **force-push**. A force-push can
destroy commits on the remote that exist nowhere else — possibly somebody else's —
and there's no confirmation box that makes that safe. That one stays in your
terminal.

## Side by side, or inline

Above the diff there's a pair of buttons: **Side by side** shows the old file
and the new one in two columns; **Inline** stacks the changes in a single
column, with removed lines above the ones that replaced them.

Side by side is the default. Your choice applies to every Changes tab — this
session's and every other one's, including any in a popped-out window — and
it's remembered, so the app comes back the way you left it. You can also
change it from the command palette (**Ctrl+K** / **⌘K**) with *Toggle
side-by-side / inline diff*.

One exception, and only for genuinely tiny panes: squeeze the Changes tab below
about 400 pixels and two columns would hold roughly 18 characters each, which
isn't a diff. Below that width it's drawn inline whatever you chose, and the
tab tells you so — *Too narrow for two columns*. The button stays selected;
**the quickest fix is the ⧉ button described below** — or widen the card, hide
the Sessions list with **Ctrl+B**, or pop the session out into its own window,
and the second column comes back on its own.

## Giving a diff its own space — ⧉

A card's tabs are one-at-a-time: while you're reading a diff in the Changes tab
you can't see the conversation that produced it. The **⧉** button, beside the
side-by-side / inline pair, fixes that. Click it with a file selected and that
file's diff opens as **its own panel** next to your sessions — so the diff and
the conversation are on screen together, and the diff gets the width it wants.
When you're done with it, click the **✕** on its tab, or **middle-click the
tab** (press the mouse wheel on it), as in a browser. It closes at once:
a diff is not a session, so there is nothing to confirm.

Inside that panel there's a **⧉** of its own, which moves it to **a separate
window** — another monitor, if you have one. The same button then reads **⇤** to
put it back.

Things worth knowing:

- **The Changes tab still works exactly as it did.** ⧉ is an extra route, not a
  replacement: clicking a file still shows its diff in place. If you never press
  ⧉, nothing about the tab has changed.
- **Asking twice doesn't open twice.** Press ⧉ again for the same file and
  switchboard brings the panel you already have to the front — and raises its
  window if it's in one.
- **The panel shows the file's full path** along the top, because a tab is only
  wide enough for the name and `index.ts` is the commonest name there is.
- **It's one file, fixed.** A panel shows the comparison it was opened on for as
  long as it's open; clicking a different file in the Changes tab opens a new
  panel rather than re-pointing the one you were reading.
- **A diff panel never opens as a tab inside a session**, and a new session never
  opens on top of one.
- **Closing the app closes them.** Diff panels aren't restored on the next launch
  — the same as the file reader. Your sessions and layout come back; the diffs
  you were reading don't.
- **`Ctrl+F` works in a diff panel**, exactly as it does in the Changes tab: it
  opens the diff editor's own find box, with regular expressions and match
  marks down the scrollbar. It works in a popped-out diff window too, and opens
  the box in that window. See [Finding something](16-find.md).

### Moving through a diff panel — ↑ ↓

A diff panel's toolbar has **↑** and **↓** buttons and a counter beside them.

- **↓** jumps to the next change and scrolls it into view; **↑** goes back. The
  same keys as VS Code work too: **Alt+F5** for the next change, **Shift+Alt+F5**
  for the previous one (hover a button to be reminded). They work whether the
  cursor is in the diff or you last clicked the toolbar, and in a popped-out
  diff window as well.
- **The counter** tells you how big the diff is before you start: *7 changes*.
  Once you're on one it reads *3 of 7*. When the two sides are the same it says
  *no changes* and the arrows are greyed.
- **It wraps round.** **↓** on the last change takes you back to the first, and
  **↑** on the first takes you to the last — the counter shows where you landed.
- It works the same in **Side by side** and **Inline**.

### Ignore whitespace, Collapse unchanged, Word wrap, Hide comment-only changes

Four switches sit beside the arrows. Each one remembers how you left it — for
every diff panel, and after a restart — the same way Side by side / Inline does.

- **Ignore whitespace** (on to begin with) hides changes that are only spaces
  or indentation at the start or end of a line, so a reformat doesn't bury the
  real edits. Turn it off to see every changed character; the counter updates
  either way. A file whose *only* change is indentation reads *no changes* while
  it's on.
- **Collapse unchanged** folds long stretches of unchanged lines down to a bar
  saying how many lines are hidden. Click the bar to open it. Most useful on big
  files where the changes are far apart.
- **Word wrap** wraps long lines — Markdown, JSON, long strings — instead of
  making you scroll sideways.
- **Hide comment-only changes** (off to begin with) folds away the changes that
  only touch comments, so the lines that change what the code *does* come
  first. Agents often reword comments while making a small change; this puts
  those edits out of the way until you want them. See below.

These switches belong to the diff panel. The diff inside the Changes tab itself
looks the way it always has. The everything-in-one-scroll panel has its own
**Hide comment-only changes** button, which is the same switch: turn it on or
off in either place and it's on or off in both.

### Hide comment-only changes

With **Hide comment-only changes** on:

- **A change is hidden only if every line of it is a comment or blank.** One
  line of code in it, even next to a comment, and the whole change shows. A
  change that only adds or removes blank lines isn't hidden either: it isn't a
  comment change.
- **Each hidden change leaves a one-line marker** where it was:
  *"Comment-only change hidden (3 lines) — click to show"*. Click it and that
  change opens, as a normal change, until you close the panel or turn the
  switch off and on again.
- **Nothing hidden goes uncounted.** The counter counts the changes you can
  see and adds how many are hidden: *1 change · 2 hidden*, or *3 comment-only
  changes hidden* when that's all the file has. **↑** and **↓** step through
  the changes you can see.
- **What counts as a comment** comes from the same colouring the diff uses (see
  [Syntax colouring](#syntax-colouring)). In a file switchboard doesn't colour,
  such as a `.log` or a `.txt`, nothing is ever hidden. Python docstrings (the
  `"""text"""` kind) are coloured as strings, not comments, so they show; `#`
  comments are hidden.
- **Very long files** (over 20,000 lines) aren't checked, and show everything.
- **Switching code on or off is never hidden.** If an edit adds or removes the
  `/*` and `*/` around some code, the code between them changes meaning even
  though only comment lines changed. switchboard notices, and hides nothing in
  that file.

While the switch is on, a file whose **whole** change is comments gets a small
**comments only** tag next to its name, in the Changes tab's list and on its
heading in the everything-in-one-scroll panel, so you can leave it for last.
The Changes tab looks at up to 50 files each time it reads your project. It
skips new files nobody has committed yet, and files with both staged and
unstaged changes (the tag would be about both together, and could mislead you
about the staged part). The tag counts indentation as a change even when
**Ignore whitespace** is on, because in some languages, such as Python,
indentation changes what the code does. It's worked out afresh every time, so
a file you've since changed properly never keeps an old tag.

Hiding a change in the diff never affects staging: the parts list under the
Changes tab still lists every part and every line, and you can tick and stage
them as usual.

### Open the file — ↗

**↗** opens the file in the [document viewer](15-document-viewer.md), at the line
you're looking at: the line your cursor is on if you clicked into the diff or
used the arrows, otherwise the top line on screen. The viewer opens in **Source**
view so the line can be shown — for a Markdown file, click **Rendered** to switch
back. It's there for a diff of your working files; a diff of an old commit
doesn't have it, because today's file no longer lines up with what you're
reading.

### In a narrow panel — …

When the panel gets too narrow for everything, the toolbar doesn't squash or
wrap onto a second line. First the four switches and **↗** move into a **…**
menu; narrower still, **Side by side** / **Inline** join them. The path
shortens from the front, and the arrows, the counter and the pop-out button
always stay on the toolbar.

### Huge files and binary files get one line, not a diff

Agents sometimes write files nobody would read line by line: a log, a database
dump, a downloaded model, a video. Click one of those in the Changes tab and,
instead of a diff, you get one line:

- *"412 MB, too large to show here"* — for any file bigger than **5 MB**.
- *"Binary file (148 KB), not shown here"* — for a file that isn't text, such
  as a picture or a program. This is the same test git uses: a file counts as
  binary if there's a zero byte in its first 8 KB.
- *"The earlier version is 9.0 MB, too large to show here"* — when the file is
  small now but the last committed version was huge.

switchboard checks the size **before** it opens the file, so clicking a huge
file never makes the app hang, in that session or any other. The line still
tells you that the file changed and how big it is.

**Open externally** next to the line opens the file in the app your computer
uses for that type of file. A program, like an `.exe` or a script, is never
started: you get its folder, with the file selected. The button only appears
when there's a file on your disk to open. It's missing for a deleted file, and
in a diff of an old commit.

### A file that can't be read says so

Sometimes a changed file is there but switchboard isn't allowed to read it:
another program has it open and locked so that nothing else can read it, or
your account doesn't have permission to read it. Click
one of those in the Changes tab and you get one line instead of a diff:

- *"This file could not be read, so it is not shown here. Another program may
  have it locked, or you may not have permission to open it"*

The same line appears in the everything-in-one-scroll panel (⧉) and in a
file's own diff panel.

Close the program that's holding it (or fix the permission), then press
**Try again** at the end of the line: switchboard reads the file again and the
diff comes back. If it still can't be read, the line simply stays. In the
Changes tab, clicking the file again or pressing **⟲** at the top of the list
does the same.

Two things this deliberately doesn't do:

- **Nothing reloads on its own when the lock goes away.** switchboard doesn't
  watch your project folder, so it can't know the moment another program lets
  go. You press **Try again**.
- **Clicking a file that is already showing a diff does nothing**, so it never
  jumps you back to the top. If that file has changed since, click another
  file and come back to it.

There's no **Open externally** button on this line, because the file is either
already open in the program holding it or closed to every program.

What you'll **never** see is a locked file drawn as deleted, with every line
struck out. Only a file that's really gone from your disk shows as deleted.

On Linux and macOS there's one more case: if a named pipe, a socket or a device
sits where a file used to be, the line says *"Not a regular file (a pipe,
socket or device), not shown here"*. switchboard checks what the thing is
before it reads anything, so it can't get stuck waiting on a pipe.

## Everything in one scroll — ⧉

Beside the flat-or-tree buttons there's a **⧉**. It opens a panel containing
**every changed file, stacked in one scroll** — each with its own heading that
sticks to the top as you pass it, so you always know which file you're in.

This is the surface for reading what an agent just did. Instead of clicking
seventeen files one at a time, you scroll from top to bottom.

Like a single diff, it's a panel rather than a tab, so you can read it **beside
the conversation** rather than instead of it.

### Large files start folded, and say why

Opening a comparison is real work for the app — about as much per file as the
Changes tab does for the one file you clicked. So the panel decides, before it
opens, how much to show immediately:

- It opens files until it has shown **about 400 changed lines**, or **ten
  files**, whichever comes first.
- Everything else starts **folded**, with one line saying why — *"folded to keep
  this panel quick to open"*.
- A single file bigger than that whole allowance says something different:
  *"4,312 changed lines — too large to open with everything else"*. That's a
  different fact and it gets a different sentence.
- **A folded file never costs you the information that it changed.** Its
  heading, its status letter and its line counts are all still there.
- A file over 5 MB, a binary file, or one that can't be read shows the same
  one line it gets in the Changes tab (see [Huge files and binary files](#huge-files-and-binary-files-get-one-line-not-a-diff)
  and [A file that can't be read](#a-file-that-cant-be-read-says-so)), in place
  of its diff.

Click any heading to open or fold that file. The **⊟** button in the toolbar
folds everything at once, and becomes **⊞** to open it all again.

**Your folding sticks.** If you fold a huge file away and the panel notices the
project changed underneath it, that file stays folded — it won't spring back
open.

### Lockfiles and generated files start folded too

Some files change in bulk and are almost never read line by line. After an
agent installs a package, the lockfile alone can be thousands of lines, enough
to fill the first screen and push the code you actually need to read below it.
So two kinds of file start folded, whatever their size:

- **Lockfiles** — `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`,
  `Cargo.lock`, `poetry.lock`, `go.sum` and their cousins from other package
  managers. They say *"Lockfile, folded"*.
- **Files your project marks generated** in its `.gitattributes`, with
  `linguist-generated` (the same marker GitHub folds by) or with `-diff`. They
  say *"Marked generated in .gitattributes, folded"*.

These files **don't use up the allowance** above: the 400 lines and ten files
go to the real edits. Everything else works as for any folded file — the
heading, status letter and line counts stay visible, one click opens it, a
file you open stays open, and **⊟ / ⊞** fold and open them along with
everything else.

If switchboard can't ask git about `.gitattributes` for some reason, lockfiles
are still folded by name and nothing else changes. To turn the whole thing off,
untick **Settings ▸ General ▸ Fold lockfiles and generated files** (see
[Settings](10-settings.md#fold-lockfiles-and-generated-files)).

### The rest of the toolbar

- **Side by side / Inline** works as it does in the Changes tab, for every file at once.
- **Hide comment-only changes** works as it does in a diff panel (see
  [Hide comment-only changes](#hide-comment-only-changes)), for every open file.
- **⧉** on a single file's heading opens just that file in its own panel — handy
  when you want to keep one file in view while scrolling the rest.
- **⧉** at the far right moves the whole panel into its own window.

In a narrow panel (or a narrow popped-out window) this toolbar folds the way a
diff panel's does (see [In a narrow panel](#in-a-narrow-panel--)): first
**Hide comment-only changes** moves into a **…** menu, then **Side by side** /
**Inline** join it. The line saying what is being compared shortens first. The
title, the totals, **⊟ / ⊞** and **⧉** stay on the toolbar; only in a very
narrow panel do the title and totals shorten too, so nothing is ever pushed out
of the panel.

### Finding something in every file at once

Press **`Ctrl+F`** with the panel in front of you and one find bar opens over
it — one box for the whole stack, not one per file. It searches **every file in
the panel, folded ones included**: added lines, removed lines and the
unchanged lines around them.

- The count says how many matches there are and how many files they're in —
  **`3 of 17, in 5 files`**.
- **`Enter`** and **`Shift+Enter`** step through the matches down the stack,
  from one file into the next.
- **A match in a folded file opens that file** and scrolls its heading into
  view, so you can see where you've landed. It stays open afterwards, like a
  file you opened yourself.
- The match you're on is highlighted strongly, and the other matches in each
  open file get a quieter highlight.
- **`Esc`** closes the bar and takes every highlight with it.

`Ctrl+F` typed while you're clicked into one of the files opens the same bar
for the whole panel. It works in a popped-out panel too, in that window. See
[Finding something](16-find.md#everything-in-one-scroll) for the details.

**What isn't here yet:** the **＋ Stage** buttons the design sketches for each
file. They need the ability to change your repository, which switchboard doesn't
have yet, so they're left out rather than drawn and dead.

## Syntax colouring

Code in the diff is coloured for its language, worked out from the file's name
— `.ts`, `.py`, `.rs`, `.go`, `.md`, `Dockerfile` and around a hundred other
names and extensions between them. Colours follow the app's light or dark
setting, and switch with it.

A file switchboard doesn't recognise is shown as plain text rather than
coloured wrongly, so an unfamiliar extension costs you colour, never accuracy.
For the same reason a few extensions it *could* guess at are left plain
deliberately — `.m` is Objective-C about as often as it's MATLAB, so it stays
uncoloured rather than being coloured wrong half the time.

A few languages borrow a near neighbour's rules, the two you'll notice being
**JSON** (coloured as JavaScript, which agrees with it on everything JSON has)
and **TOML** (coloured as INI).

This is colouring only — no squiggly error underlines, no hovers, no
autocomplete. The Changes tab is for reading what happened, not for editing,
and warnings about half-finished work in progress would be noise.

The app's four themes collapse to two here: **daylight** gives the diff its
light colours and the other three give it dark ones. A palette tuned to
**high-contrast** specifically is a later change.

## See also

The **History** tab beside this one shows the project's commits — what landed,
when, and which branches and tags point where. See [History](22-history.md).

## Good to know

- switchboard **shows** you changes — it doesn't commit, push, stage, or revert
  anything. Git is yours to drive, wherever you normally do it.
- The diff reflects what's on disk right now, including changes you made
  yourself outside the app.
- **switchboard ignores instructions a project leaves for it to run a program.**
  A git repository can be set up to run a command of its choosing whenever
  anything reads its files — normally to speed up very large projects, or to
  handle big binary files — and it can leave scripts in a hidden folder that git
  runs for the same reason. switchboard reads your projects constantly to draw
  this tab, so it declines all of that: a session that can edit files shouldn't
  be able to get the app to run something for it. Handlers you installed
  yourself, **Git Large File Storage** being the common one, keep working
  exactly as before — only ones written into the project folder itself are
  skipped, and this covers a project's sub-projects too.

  The one setup this can't help: if you turned on Large File Storage **for a
  single project only** (`git lfs install --local`) and never installed it for
  your account, switchboard won't be able to read that project's changes — the
  tab tells you so, and quotes what git said. Running `git lfs install` once,
  without `--local`, fixes it for good.

## When the tab says it couldn't read your project's git

Most of the time the Changes tab has three things to say: your changed files,
**Working tree clean**, or **Not a git repository** for a folder that simply
isn't under version control. A fourth message means something went wrong:

> switchboard couldn't read this project's git — *…*

The part after the dash is the reason, and usually it's git's own words. Some
you might see:

- **git could not be started** — git isn't installed, or isn't somewhere the app
  can find it.
- **that folder no longer exists** — the session's project folder has been
  moved, deleted, or is on a drive that isn't connected.
- **detected dubious ownership…** — git refuses to touch a repository owned by a
  different user account, which on Windows usually means the folder was created
  by an installer, a different login, or an elevated command prompt. Tell git the
  folder is fine with `git config --global --add safe.directory <the folder>`.
- **git could not enumerate this repository's own configuration** — the project's
  git settings can't be read at all, which usually means a damaged checkout.
- **this git is too old…** — git needs to be version 2.31 or newer for the
  safety rule described above. Upgrading git fixes it.
- **switchboard could not check whether this git applies its safety overrides**
  — that check didn't finish in time, usually a very slow or network drive.
  This one often clears by itself; switch away from the tab and back.

The point of this message is that it is *not* **Not a git repository**. Until
now every one of these failures said that instead, which is a confident claim
about your project that happened to be false — and one that reads as "switchboard
has lost my work" when the real problem is a disconnected drive.

Nothing else in the app changes when this happens: the session keeps running,
and the git line on the session's card simply goes quiet rather than showing you
a branch and a change count it couldn't actually check.

---

[← Back to Contents](contents.md)
