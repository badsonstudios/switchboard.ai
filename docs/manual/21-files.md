<p align="right"><a href="contents.md">☰ Contents</a></p>

# The Explorer

> Status: draft

Every session works in a folder. The **Explorer** shows you what's in it, in a
column on the left, while the session stays on screen beside it.

It used to be a **Files** tab on each session's card. That tab is gone: this is
the same list, somewhere you can keep it open while you watch the AI work.

## The activity bar

Down the far left of the window is a thin strip of icons. Each one is something
the left column can show:

- **Sessions**: the list of your sessions.
- **Explorer**: the files of the session you're working in.
- **Search**: not built yet, so it's greyed out.

Click an icon to switch the column to it. **Click the icon that's lit to close
the column** and give the space to your sessions; click any icon to bring it
back. switchboard remembers what the column was showing when you restart it.

From the keyboard, `Ctrl+Shift+E` opens and closes the Explorer, and `Ctrl+B`
does the same for the Sessions list. Like most shortcuts, they wait while you're
typing in a prompt box.

If you list your sessions [across the top](07-workspace.md#listing-sessions-across-the-top-instead),
the **Sessions** icon shows and hides that strip, and the Explorer opens down
the left underneath it. You can have both at once.

## Whose files you're looking at

**The Explorer follows the session you're working in.** Click another session
and the list changes to that session's folder. The row under the title says
which session it is, with its colour and its git branch; rest the pointer on it
for the folder's full path.

Each folder remembers which of its subfolders you had open, so going back and
forth between two sessions doesn't close anything. (That lasts until you quit.)

**To look in another session's folder without switching to it**, click that row
and pick the session. The list stays there until you press **Follow**, or until
you move to a different session, which is when it goes back to following you.

If a session's AI moves into a git worktree to work, the Explorer moves with it,
like the Changes tab does.

If the session has no folder, the Explorer says so. There's nothing to browse.

## What the icons mean

![The Explorer with a folder opened, a small coloured symbol in front of each file, and a letter at the right-hand edge of each changed file and folder](img/files-tab.png)

**A folder** has an arrow and a folder picture. Both change when you open it.
The folder follows your [theme](10-settings.md#themes): a thin outline on the
dark themes, filled yellow on the light one. There's no setting for it.

**A file** has a small coloured symbol for its type, so you can find a kind of
file by its colour before you read its name:

| Symbol | Files |
|---|---|
| `C#` | C# |
| `py` | Python |
| `>_` | PowerShell |
| `<>` | HTML |
| `#` | CSS, SCSS and Less |
| `{}` | JSON, including `.jsonc` and `.jsonl` |
| `M` | Markdown |
| `PDF` | PDF |
| `csv` | CSV and TSV |
| `img` | Pictures: PNG, JPEG, GIF, SVG and the like |
| `git` | Git's own files, such as `.gitignore` |
| `•` | Everything else |

The same symbol is on the file's tab once you open it, and beside each result in
[Go to file](#go-to-file).

The blue **M** in front of a name is Markdown. The **M** at the far right is
git's, and means modified.

The yellow here is only a folder or a JSON file. Everywhere else in the app,
yellow still means a session needs you.

## Git badges

A file that git has something to say about carries a letter on the right of its
row: **M** modified, **A** added, **D** deleted, **R** renamed, **U** untracked,
**!** in conflict — the same letters the [Changes](08-changes-and-git.md) tab
uses.

**A folder gets a badge too, for what is inside it**, drawn dimmer and meaning
"something under here changed". Without that, a change three folders deep would
be invisible until you had expanded your way down to it — and this tree starts
collapsed. A folder shows the most important thing beneath it: a conflict beats a
deletion, which beats a modification, which beats an addition.

**The Explorer and the Changes tab cannot disagree.** The badges here and the
rows in the Changes tab come from one reading of your project, not two — so a
file is never modified in one and clean in the other.

They refresh along with the file list, for the same reason: nothing watches your
folder in the background. A folder that is not a git repository simply has no
badges.

## Getting around

The list shows the session's folder, one level at a time:

- **Click a folder** to open it. Click it again to close it. Nothing is read
  until you ask for it, so opening a huge project is instant.
- **Click a file** to open it beside your session. See
  [Opening and arranging files](#opening-and-arranging-files) below.
- **The keyboard works too.** Tab into the list, then use ↑ and ↓ to move, → to
  open a folder, ← to close it, and Enter to open a file.

Drag the column's right edge to make it wider. The Sessions list and the
Explorer share one width, so switching between them never moves your sessions.

## Opening and arranging files

A file you click opens as an **editor panel**: a tab of its own, beside the
session, so you can read it and watch the AI at the same time. For now you can
read files here but not change them.

- **Every file gets its own tab.** Click a file that's already open and its tab
  comes to the front instead of opening twice.
- **The stripe along the top of a tab is the colour of the session the file came
  from.** Open files from two sessions and you can tell whose is whose. The
  stripe goes grey once that session is closed.
- **To close a file**, click the ✕ on its tab, or middle-click the tab.

**To put a file somewhere else, drag its tab.** Drop it on:

- the **left, right, top or bottom edge** of a session (or of another file) to
  put it on that side;
- the **middle** to stack the two as tabs in one place;
- or press **⤢** in the file's header to move it into a window of its own, for
  a second monitor.

A shaded box shows where it will land before you let go. The session keeps
running, and you can type to it as usual with the file next to it.

Around the text you'll find:

- **Above it**, the path: the session's name, the folders, the file, and the
  function or heading your cursor is in. If the session has been closed, it says
  **session closed** here. The file stays open.
- **Below it**, where your cursor is, how the file is indented, its text
  encoding, its line endings, and which language it's coloured as.

[Reading files in the app](15-document-viewer.md) covers the rest: colouring,
Markdown, finding text, and what happens when a file changes while it's open.

## Go to file

When you know roughly what a file is called, you don't have to find it in the
list. Press **`Ctrl+P`** (`⌘P` on a Mac), type a few letters of its name, and
press **Enter**.

- **The letters don't have to be next to each other.** `pyhand` finds
  `PayoutHandler.cs`. The letters that matched are in bold. You can type part of
  a folder too: `pay/hand`.
- **Files you opened lately come first.** Before you type anything, they're at
  the top of the list, and they stay ahead of other files whose names match,
  unless you type another file's whole name. switchboard forgets them when you
  quit.
- **Add a line number to land on it.** `handler:120` opens the file at line 120,
  and `handler:120:5` at the fifth character of it. You can paste a path from an
  error message, line number and all.
- **`Ctrl+Enter` opens the file to the side**, next to the files you already have
  open instead of among them. (`Ctrl`+click does the same.) If the file is
  already open, its tab moves there.
- **↑ and ↓** move through the list. **Esc**, or `Ctrl+P` again, closes it and
  puts you back where you were.

**Which folder it searches.** `Ctrl+P` searches the folder of the session you're
in; the box tells you whose. The **Go to file…** box at the top of the Explorer
does the same for the folder the Explorer is showing, which can be another
session's.

**What it leaves out.** If the folder is a git project, anything your
`.gitignore` covers is left out, and so is `node_modules`. If it isn't, only
`node_modules` and a few well-known caches are. Shortcuts (symlinks and Windows
junctions) aren't listed. In an enormous folder it stops at 50,000 files or after
10 seconds, and says so at the bottom.

**It's never out of date for long.** Each time you open it you see the last list
straight away while the folder is read again behind it, so a file Claude made a
moment ago turns up by itself.

It works while you're typing a prompt or reading a file. Two places are
different:

- **In a terminal**, `Ctrl+P` belongs to the program running there. Press
  `Ctrl+Shift+P` and choose **Go to file**.
- **In a session's own pop-out window**, it searches that session's folder, but
  the box and the file open in the main window, which comes to the front and
  stays there.

## What refreshes, and when

This is worth knowing, because it's the thing that surprises people:

**The list does not update by itself while you're looking at it.** If Claude
creates a file while the Explorer is open, it won't appear on its own.

Two things do refresh it:

1. **The Refresh button**, the round arrow at the top right. Re-reads the folder
   and every subfolder you've got open, the git badges with them, and the list
   **Go to file** searches.
2. **Opening the Explorer, or moving to a session in a different folder.** Both
   read the folder fresh.

So if you leave the Explorer open on one session and watch it work, press
Refresh when you want to see what's new.

## Things you'll see in the list

| What it says | What it means |
|---|---|
| **Reading…** | The folder is being read. Usually gone before you notice. |
| **Nothing in this folder** | The folder is genuinely empty. |
| **Only the first 500 entries are shown** | The folder has more files than the app will list at once. This is on purpose: some folders (`node_modules`, build output, log directories) hold tens of thousands of files, and reading all of them to show you a screenful would make the app stutter. |
| **link** beside a name | A shortcut — a symlink or a Windows junction. The app doesn't follow shortcuts, so this one can't be opened or opened into from here. |
| A message about a folder it wouldn't read | Something's changed since the list was made: the folder's gone, or it's outside the session's folder. The reason is spelled out on the row. |

A couple of deliberate omissions:

- **`.git` isn't listed.** It's thousands of machine-written files and none of
  them are your project. The git story lives in
  [Changes & git](08-changes-and-git.md) instead.
- **Hidden files *are* listed.** `.claude`, `.github`, `.env.example` and friends
  all show up, because in an agent's project folder those are often the most
  interesting files there.

## What it won't do

For now the Explorer is for looking and opening. It won't rename, delete, move,
or create anything, and you can't drag a file out of it. Use your own file
manager or ask Claude.

Two things at the top are there but greyed out, because they aren't built yet:
**New file** and **New folder**.

## What it can't reach

The list is confined to the session's own folder. You can't browse up out of it,
and typing a path somewhere else won't get you there — the app checks every
request against the folder the session was opened in, and checks it against
where a path *really* leads rather than how it's spelled. That's also why
shortcuts aren't followed: a shortcut inside your project can point anywhere on
the machine, and the app would rather show you it exists than open it.

---

[← Back to Contents](contents.md)
