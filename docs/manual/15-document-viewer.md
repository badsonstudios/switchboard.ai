<p align="right"><a href="contents.md">☰ Contents</a></p>

# Reading files in the app

> Status: draft

Your agent writes Markdown all day — progress notes, plans, findings, hand-off
summaries, review reports. The document viewer lets you *read* those files
inside switchboard.ai, properly rendered, instead of alt-tabbing to an editor
and squinting at a wall of `**`, `|` and backticks.

It opens any other text file too, coloured for its language,
[spreadsheet-style files as a table](#tables-csv-and-tsv),
[JSON as a tree](#json-and-json-lines), and
[web pages](#web-pages-html), [pictures and PDFs](#pictures) as themselves. You can also
[change a text file and save it](#editing-a-file).

## Opening a file

![The Explorer on the left with README.md picked, and the file shown rendered on the right](img/document-viewer.png)

*A file opened from the Explorer.*

The quickest way in is the **File** menu at the top left — **File › Open File…**
— or **Ctrl+O** from anywhere in the app. The browser starts in the folder of
the session you're looking at, and after that wherever you last browsed to, so
opening a second file from the same place is one click rather than a journey.

The file appears in a document tab **beside** the session you were in: in that
part of the workspace, but never inside the session's own tab strip. Open
another and it joins the first as a second tab.

Three more ways in:

1. **The Explorer**: click a file in the
   [list of the session's files](21-files.md#opening-and-arranging-files). That
   page also covers dragging a file's tab beside, above or below a session.
2. **The command list** — press `Ctrl+Shift+P` (`Cmd+Shift+P` on a Mac), type
   "open file", and pick **Open file…**. The same dialog as the File menu.
3. **The Changes tab** — each row in the file list on the left has a small **↗**
   at its right-hand end. Click it to open that file in the viewer. (Clicking
   the row itself still shows the diff, which is a different question: the diff
   shows what changed, the viewer shows what the file says now.)

Files inside a folder you already have a session open in can be opened
directly. Anything else has to come through **Open file…** — that dialog is how
you tell switchboard.ai it may read a file, and it will not go looking anywhere
you have not pointed it. One exception: the instruction files a session
loaded (your own `CLAUDE.md`, auto-memory) can be opened from the
[context meter's list](03-session-view.md#which-instruction-files-the-session-loaded),
because Claude Code itself named them. That opens exactly those files and
nothing next to them.

The viewer opens **beside** your sessions, in its own part of the workspace —
never as a tab on top of a session card. Reading a file never costs you sight of
the agent that wrote it.

## Every file gets its own tab

Open a second file and it opens **in its own tab**, next to the first. The
document you were reading stays exactly where it was. Open six files and you
have six tabs, all still there.

- **Nothing closes on its own.** A document panel goes away when *you* close it
  — nothing in the app ever decides that for you.
- **The tab's ✕ closes the one you point at.** Its tooltip says **Close
  document**, because that is all it does — no session ends, nothing is asked,
  the tab simply goes. **Middle-clicking the tab** (pressing the mouse wheel on
  it) does the same. (To clear them all out at once, see below.)
- **Opening a file that is already open just brings it to the front** — and if
  it is out in its own window, that window comes forward instead. (One
  exception: if you have followed a *link* inside a document, that panel is
  still filed under the file you originally opened, so asking for the linked
  file by name opens it in a tab of its own.)
- **Each tab keeps your place.** Read halfway down one document, click another
  tab, come back — you are still halfway down, not back at the title.
- **Nothing is remembered between runs.** A viewer is a way of looking at a file, not a thing
  you own — close it and there is nothing left behind.

Earlier versions worked the other way round: there was one "replaceable" viewer
that the next file you opened took over, and a **📌** to keep a document out of
its way. That is gone, pin and all. If you like a tidy tab strip, close the ones
you're done with — the app will not make that decision for you.

## Clearing them all out

Read your way through a morning and you can easily have a dozen documents open.
Rather than clicking a dozen **✕**s, press `Ctrl+Shift+P` (`Cmd+Shift+P` on a
Mac) and pick **Close all documents (keeps popped-out ones)**.

- It closes **every document tab at once**, and asks nothing first. There is
  nothing to lose: the viewer never edits a file, so closing one costs you only
  the two clicks it takes to open it again.
- It **only** touches documents. Your sessions, their **Changes** tabs and
  everything else in the workspace are left exactly as they were.
- **A document you have popped out into its own window is left alone.** Putting
  a file on your second monitor is you saying "keep this one where I can see
  it", and a command you ran in the main window has no business closing a window
  over there. Close that one with its own window **✕** when you're done with it.
- If there is nothing for it to close — no documents at all, or only ones you
  have popped out — the command greys out and says so, rather than pretending
  to do something and then not doing it.

There is no keyboard shortcut for it on purpose: closing everything at once
isn't something you should be able to do by mistyping a chord.

## Reading on a second monitor

The **⤢** in the document's header moves it into **its own window**, which you
can drag to another monitor and leave there. It is the same window trick a
session card does.

- The same **⤢** in that window puts the document back into the main window.
- So does simply closing the window — nothing is lost either way.
- A document out on its own monitor stays on what it is showing. Opening more
  files in the main window never touches it — and neither does **Close all
  documents**, which leaves popped-out windows alone.
- Opening a file while a *session* is popped out — or while a *document* window
  is the one you last clicked — still puts the new document in the main window's
  document area. Files do not land in windows by accident.
- And the other way round: starting a **new session** never lands it on top of
  the document you are reading. It opens beside it.

## Where a document came from

Open a file from the Explorer, a session's **Changes** tab or a path in its
conversation, and the file wears that session's colour: a stripe along the top
of its tab and a line down the left edge. The row above the text starts with a
small **↳ name** chip naming the session.

That is a label, not a leash. The document is not part of the session:

- it never appears in the sessions list on the left;
- it is never one of the sessions waiting for you in the attention queue;
- **Close all sessions** does not close it;
- and it stays open after the session it came from is closed. The chip then
  says **session closed**, and the colour turns grey. If that was the only
  session working in the file's folder, the document also stops updating, and
  says so: see
  [When a document stops following its file](#when-a-document-stops-following-its-file).

Files opened from **Open file…** have no chip at all — they came from you, not
from a session.

## The row above the text, and the row below it

**Above** is the path: the session, then the folders inside its project, then
the file. In source code it goes one further and names the function, class or
heading your cursor is in. That works for C#, Java, Python, PowerShell,
TypeScript, JavaScript, Go, Rust, shell scripts and Markdown; other languages
show the path only. Rest the pointer on the file name for the full path.

**Below** is a strip about the file itself:

| What it shows | What it means |
|---|---|
| **Ln 12, Col 4** | Where your cursor is. Click it to jump to a line. |
| **Spaces: 4** or **Tab size: 4** | How the file is indented |
| **UTF-8** | How its characters are stored. See [older encodings](#files-saved-in-an-older-text-encoding). |
| **LF** or **CRLF** | How its lines end: the Unix way or the Windows way. **Mixed line endings** means both. |
| **Read-only** | You can't type here. Rest the pointer on it [to see why](#editing-a-file). |
| **⚠ ledger-core is editing this file** | A session is writing it now, so typing [waits until that is done](#while-the-ai-is-editing-it). |
| **C#**, **Python**… | The language the file is coloured as. Click it to [choose another](#choosing-the-language). |

In a narrow pane, **Read-only** and the indentation step aside to make room.

## Colours, folding and the small map

About 80 languages are coloured, including C#, Python, PowerShell, SQL, YAML and
JSON. The app goes by the file's name first, and for a script with no
extension by its first line (`#!/usr/bin/env python3`). Anything it doesn't
recognise is shown as plain text, and you can
[choose the language yourself](#choosing-the-language).

- **Fold a block** with the small arrow that appears beside the line numbers.
- **The small map** down the right is the whole file in miniature. Click it to
  jump.
- **Go to a line** by clicking **Ln, Col** under the text.
- **A very large file** shows its first 2 MB, with a line above the text saying
  so. **Open externally** has the rest.

## Choosing the language

If a file is coloured wrongly, or not at all, click the language at the right-hand
end of the row below the text. A file whose extension the app doesn't know says
**Choose a language** there.

1. A list opens with every language, and the one in use ticked.
2. Type part of a name, or an extension you know it by (`cs`, `ps1`), and press
   **Enter**, or click one. The file is recoloured straight away. Nothing else
   changes: not the text, not your place in it, not anything unsaved.
3. To have it every time, tick **Use Python for all .xyz files** under the list.
4. Press **Escape** or click elsewhere to close the list.

**What "all .xyz files" covers.** It goes by the last part of the name, in
capitals or not: for `page.blade.php` the box says **.php**. A file with no
extension, such as `Makefile` or `.gitignore`, offers **all files named** that
instead. Files of that type that are already open change at once, except one you
chose a language for by itself.

**To undo it,** open the list again and clear the box, or go to **Settings ▸
General ▸ Languages by file type**, where you can also change the language.

**Without the box,** your choice is for that one file and lasts until you quit
switchboard.ai, even if you close the file and open it again.

The language only decides colours. A CSV still opens as a table and a Markdown
file still opens rendered; your choice colours their **Source**. The Changes tab
keeps its own colours.

## Rendered, source, or both

Markdown files open **rendered**. [CSV and TSV files](#tables-csv-and-tsv) open
as a **table**, [JSON files](#json-and-json-lines) as a **tree**,
[web pages](#web-pages-html) as a **preview**, and other text files as **source**.

The `Rendered | Source | Split` buttons at the top of the panel switch between
them, and each view remembers where you had scrolled to, so flipping back and
forth doesn't lose your place. **Split** shows both at once, side by side, or
one above the other in a narrow pane. The two halves scroll separately. For a
file that isn't Markdown, **Rendered** and **Split** are greyed out — there is
nothing to render. (Some files have a pair of buttons of their own instead:
**Table** and **Source**, **Tree** and **Source**, or, for an SVG drawing,
**Image** and **Source**. A web page has **Preview**, **Source** and **Split**.)

What you get in the rendered view:

- **Tables**, which scroll sideways on their own if they're wide, instead of
  making the whole page scroll.
- **Task lists** — `- [ ]` and `- [x]` become ☐ and ☑ marks. They are not
  clickable, and never were; see the note further down about why they are
  characters rather than real checkboxes.
- **Code blocks** with the language named and a **Copy** button, for when the
  agent has just handed you a command. It copies exactly the code, with no line
  break after the last line, so a pasted command does not run by itself.
- **An outline** down the left of long documents. Click a heading to jump. You
  can turn it off — see below.
- **Front matter** (the `---` block some files start with) folded into a small
  chip you can expand, rather than dumped at the top as a line of noise.
- **Links that work.** A link to another file in a folder you have a session
  open in opens *in the viewer* — use the `‹` and `›` buttons to go back and
  forward, like a browser. A web link opens in your normal browser, and so
  does a web address written on its own in code type, like
  `` `http://localhost:3000` `` (a command such as `` `curl http://…` ``, or
  anything inside a code block, stays plain code).

  One catch: a file you opened with **Open file…** grants access to *that file
  only*. Links out of it to its neighbours are refused, because you told
  switchboard.ai it could read one file, not a folder. Pick the neighbour the
  same way, or open a session in that folder.

  The manual is the one exception, because it is switchboard.ai's own folder
  rather than one of yours — see the next section.

## The manual opens here too

**Help ▸ User manual** opens the manual's [Contents](contents.md) page in a
document tab like any other file. (It is in the command list as well:
`Ctrl+Shift+P`, type *manual*.)

- **The links between pages work.** Contents lists every page; every page has
  a **☰ Contents** link at its top right and another at the bottom to bring you
  back; and `‹` and `›` step back and forward one page at a time.
- **The pictures are of made-up projects.** They were taken of the real app,
  with arrows and numbered labels drawn on top; the sessions, files and
  conversations in them are invented.
- **It is the copy that came with your version.** The pages are installed
  alongside the app, so what you read describes the build you are running, and
  it works with no network connection.
- **It is read-only.** **Open externally** and
  **Reveal in folder** work on a manual page as they do on any file.
- **Asking for it twice doesn't open it twice.** If the manual is already open,
  its tab comes to the front.

### Turning the outline off

Next to `Rendered | Source | Split` there is an **Outline** button. It is switched on,
and pressing it takes the outline away and gives its width back to the
document — useful on a long file you are reading rather than navigating, or in
a narrow pane where every pixel of prose counts. Press it again to bring the
outline back.

- **The app remembers.** Your choice sticks across every document you open and
  survives closing switchboard.ai. It is **one setting for the whole app**, not
  one per file: turn the outline off on one document and it is off on the next
  one too.
- **It is in the command list too.** Press `Ctrl+Shift+P` and type "outline":
  **Show or hide the document outline** does the same thing as the button. It
  is greyed there, with the reason, when no open document has an outline.
- **The button greys out when there is nothing to hide.** A document with fewer
  than three headings never had an outline, and neither does the **Source** or
  **Split** view or a file the viewer can only name rather than show. The button stays
  there, greyed, so you can see *why* rather than wonder where it went.
- **A narrow pane still decides for itself.** Below about 420 pixels wide the
  viewer drops the outline on its own — a third of a pane that size is
  headings sitting on top of the thing they point at. The button disappears
  along with it, because there is nothing left for it to do. Widen the pane and
  both come back.

### How wide the text runs

The rendered text **fills the width of the pane**, with a little space at each
side so it never touches the edges. Make the pane or the window wider and the
text widens with it; make it narrower and the text rewraps, with no sideways
scrolling. Wide tables, pictures and code blocks use the extra room too. A code
line that still doesn't fit scrolls sideways inside its own box, not the whole
page. This works the same in a document you have popped out into its own window.

If you would rather read in a narrower column, press **Readable width** in the
header, next to **Outline**. It holds lines to about 78 characters, the width
books and newspapers use, however wide the window is. Press it again to fill
the pane.

- **The app remembers.** Like the outline switch, it is one setting for every
  document, and it survives closing switchboard.ai.
- **It is greyed in the Source view**, which has no rendered text to measure.
- **It disappears in a narrow pane** (under about 600 pixels), where the text
  is already about 78 characters wide or less and the button would do almost
  nothing. Your choice still applies there; widen the pane and the button comes
  back.
- **It is in the command list too.** Press `Ctrl+Shift+P` and type "readable":
  **Turn the document's readable width on or off** does the same thing as the
  button, in a pane of any width. It is greyed there, with the reason, when no
  open document is showing its rendered view.

### In a narrow pane: the "…" button

When the pane is too narrow for the whole header, some of its buttons move into
a **…** button near the right-hand end (just before **⤢**), instead of being
pushed off the edge.

1. **Open externally** and **Reveal in folder** go first.
2. If that is still not enough, **Rendered**, **Source**, **Split**,
   **Outline** and **Readable width** go too.

Click **…** to get them back as a menu. It works from the keyboard as well:
Tab to **…**, press Enter, use the arrow keys, press Enter to choose. Escape
closes the menu, and after choosing, the keyboard focus goes back to **…**.
Back, Forward and **⤢** always stay on the header. Widen the pane and the
buttons come back out of the menu.

Outline and Readable width only appear in the menu at the widths where their
buttons would have been on the header (see above). In the row underneath, the
folders give way first and a very long file name is cut short with **…**; hover
it to see the whole path.

## It follows the file

This is the reason the viewer exists rather than a Markdown preview you could
get anywhere: **an open document updates itself.**

Leave `PROGRESS.md` open in the viewer while an agent rewrites it and you watch
it change — no reopening, no refresh button. Three things worth knowing:

- **You keep your place.** The document re-renders where you were scrolled to,
  not back at the top. You can read the middle of a file that is being rewritten
  around you.
- **A burst of writes is one update.** An agent saving a file usually writes it
  several times in a second. The viewer waits for the writing to settle rather
  than flickering through every intermediate version. A file being written
  continuously updates about once a second; one that is written and left alone
  updates immediately.
- **You don't watch it being rewritten.** Some programs empty a file and then fill
  it, or write it in pieces. The version you were reading stays until the writing
  pauses, or for ten seconds if it doesn't. The exception is text added at the end,
  such as a log, which appears as it is written.
- **If the file is deleted**, a strip appears at the top saying so, and the last
  version switchboard.ai read stays on screen. You are not thrown back to an
  error page and you do not lose what you were reading. If the file comes back —
  a `git checkout`, a rename that lands — the strip disappears and the document
  updates again.

It works in **Source** view as well, and there you keep your scroll position and
your cursor.

## Finding text

Press `Ctrl+F` (`Cmd+F` on a Mac) with a document tab in front of you. This is
the same find bar the rest of switchboard uses — see
[Finding things](16-find.md) — so it looks and behaves exactly as it does over a
session: type, and matches light up; `Enter` goes to the next one,
`Shift+Enter` the previous; the count reads "3 of 12"; `Esc` closes it and the
highlights go with it. The ▸ button opens a list of every match, if you'd rather
pick one than step through them.

The search only ever looks at the document in front of you — never at another
document, and never at a session. It searches the whole file, including code
blocks, and copying a code block while the bar is open still copies the plain
code, highlights and all left behind.

In **Split** view it searches the rendered half.

In a **table** it searches the cells, and in a **tree** the names and values,
including the ones inside parts you have closed: it opens them to show you the
match.

In **Source** view, `Ctrl+F` hands you to the editor's own find box instead: a fuller one, with
regular expressions and match marks down the scrollbar. Our bar steps out of the
way rather than putting a second, worse find on top of a good one.

It works the same in a popped-out document window. Press `Ctrl+F` there and the
bar opens in *that* window, over the document you're reading.

## Files saved in an older text encoding

Most text files today are UTF-8. Those open exactly as you'd expect, and the
strip under the text just says **UTF-8**. Older files are different. A file saved by an old
Windows editor, or a C project from before UTF-8 was the norm, may be in a
regional "code page" instead: Windows-1252 for Western European text (the one
with the curly quotes), Windows-1251 for Cyrillic, Shift_JIS for Japanese, and
so on. Read as UTF-8, those show up as rows of **�** symbols.

When a file isn't valid UTF-8, switchboard.ai works out which encoding it most
likely is and shows it that way. The strip under the text names it with a small
arrow, for example **Windows-1252 ▾**, so you know it was a guess.

**If the guess is wrong** (the text still looks garbled, or accented letters are
the wrong ones), click the name. A menu lists the encodings switchboard.ai can
read, each with the language or region it's for, and a tick beside the one in
use. Pick another and the document is shown again in that encoding, in place.
The menu works from the keyboard too: Tab to the name, press Enter, use the
arrow keys, press Enter to choose, or Escape to close.

Good to know:

- **Your file is never changed.** This only changes how the viewer reads the
  file. Nothing is converted or saved, and the viewer has no way to save a
  file at all.
- **A file that is UTF-8 apart from a few stray bytes** stays UTF-8, with the
  stray bytes shown as �. The strip then shows **UTF-8 ▾**, with the arrow, so
  you can pick another encoding if that is wrong.
- **Your choice sticks to that file** while switchboard.ai is open. It stays
  when the file updates, when you pop the document out into its own window, and
  when you close the tab and open the file again. It is forgotten when you quit.
- **If an agent rewrites the file as UTF-8**, the arrow goes away and the file
  reads as UTF-8 again. Your earlier choice no longer applies to it.
- **The Changes tab agrees.** A diff of one of these files reads both the old
  and the new version in the same encoding, so unchanged lines don't show up as
  changed. If a change converted the file to UTF-8, the diff shows that. The
  diff makes its own guess: picking an encoding in the viewer doesn't change it.
- **Encodings it can read:** UTF-8, Windows-1252 (Western European),
  Windows-1250 (Central European), Windows-1251 and KOI8-R (Cyrillic),
  Windows-1253 (Greek), Windows-1254 (Turkish), Windows-1255 (Hebrew),
  Windows-1256 (Arabic), Windows-1257 (Baltic), Windows-1258 (Vietnamese),
  Windows-874 (Thai), Shift_JIS and EUC-JP (Japanese), GBK (Simplified
  Chinese), Big5 (Traditional Chinese) and EUC-KR (Korean).
- **Some guesses are harder than others.** Cyrillic, Greek, Japanese, Chinese
  and Korean are usually recognised straight away. Encodings that share most of
  their letters can be mistaken for each other. Czech in Windows-1250, for
  example, can look like valid Windows-1252. That is what the menu is for.

## Editing a file

Click in the text and type. A **dot** appears on the file's tab while it has
changes you haven't saved, and **`Ctrl+S`** saves them. Undo, redo, and find
and replace (`Ctrl+H`) work as they do in other editors. A Markdown file is
edited in **Source**, or in the left half of **Split**, where the other half
changes as you type. CSV and JSON files are edited in **Source** as well, and
their **Table** or **Tree** shows what you have typed, saved or not. An SVG is
edited in **Source** too; its **Image** shows the file as you last saved it.
Other pictures and PDFs can't be edited.

**Closing a tab with unsaved changes asks first**: **Save**, **Don't save** or
**Cancel**. So does following a link to another file in the same tab, and so
does quitting, which asks once about every unsaved file. All of it works the
same in a [window of its own](#reading-on-a-second-monitor); closing that window
puts the file back in the main one with your changes still in it.

**A file stays the way it was found.** Its encoding, its line endings (even a
mixture) and whether it ends with a new line are kept, and only what you typed
changes. To change them, click the encoding or the line endings in the row below
the text; it happens when you next save.

**switchboard won't save when that would lose something.** It leaves the file on
disk alone, keeps your text on screen, and says why:

- **The file changed on disk since you opened it.** You are asked
  [which version to keep](#when-you-and-the-ai-edit-the-same-file).
- **You typed a character the file's encoding doesn't have**, such as an emoji in
  an old Windows file. It tells you which character and which line, and offers
  **Save as UTF-8**, which has them all.
- **Another program is holding the file**, or the file is marked read-only.
- **A session is editing it at that moment.** Save again
  [when that is done](#while-the-ai-is-editing-it).

**On Windows, permissions set by hand on one file are lost when you save it.**
The saved file gets its folder's permissions instead. If you have shut other
people out of a single file in its Properties, and not out of its folder, edit it
in another program.

**Some files stay read-only.** Rest the pointer on **Read-only** in the row below
the text to see which of these it is:

- it isn't inside the folder of a session you have open;
- it's too large, so only the start of it is on screen;
- part of it can't be read as text, and saving would damage that part;
- it's marked read-only on disk.

## When you and the AI edit the same file

switchboard helps at three moments: while a session is writing the file, when it
has changed a file you have unsaved changes in, and after you save a file a session
has read.

### While the AI is editing it

The row below the text says **⚠ ledger-core is editing this file**, and typing is
held until that one edit is done, usually well under a second. Anything you had
typed stays as it was. If you press a key or `Ctrl+S` meanwhile, a line above the
text says why nothing happened. Nothing is typed or saved for you later, so do it
again when the warning has gone.

- **An edit waiting for your approval doesn't hold the file.** It could wait for
  hours. The warning comes when you allow it.
- **It always lets go**: when the edit finishes or fails, when you stop the session,
  and when the session ends. If an edit is never reported as finished, the file is
  let go after 30 seconds.
- **Only file edits are seen coming.** A command that happens to change the file
  isn't, and neither are edits by AIs other than Claude Code. For those you still
  get the bar below.

### When it changed a file you have unsaved changes in

If you have nothing unsaved, the file simply updates, as described in
[It follows the file](#it-follows-the-file).

If you do, your text is left alone and a bar appears above it:

> ledger-core changed this file while you were editing.

It names the session when switchboard knows which one it was. A session can also
change a file by running a command, and other programs can change it too; then the
bar says only that the file changed on disk. It has three buttons:

- **Compare and merge** shows the two versions together, so you can keep some of
  each. See [below](#compare-and-merge).
- **Keep mine** keeps your text. The file on disk isn't touched until you next
  save, and that save replaces what the session wrote. If the file changes again
  before you save, you are asked again: your answer covers only the version you
  were told about.
- **Take theirs** shows the version on disk instead of your text. **Undo**
  (`Ctrl+Z`) brings yours back. If the file has changed again since, press it
  once more for each change. From a table, a tree or a web page, press **Source** first.

You don't have to choose straight away. You can go on typing with the bar there,
and until you choose, saving won't replace the file.

**Undo can bring the question up too.** If the file updated by itself and you then
undo back to before that, your text no longer has the session's change in it. The
bar says so, and saving waits for your answer.

**If the file is deleted or moved while you have unsaved changes**, your text
stays on screen and a line above it says so. Press **Save it back** in that line to
make the file again, where it was, with your text in it. If there is another file
of that name by then, or the folder is gone too, nothing is written and you're told.
If the file comes back by itself, you get the bar. The same goes for a file that
turns into something that can't be edited here.

**If you rename the file in the [Explorer](21-files.md#making-renaming-and-deleting-files)**,
its tab follows: your text, your undo and your place stay.

### Compare and merge

The version on disk is on the left, with the session's name over it when it is
known. **Yours is on the right.** That side is the file you are editing: you can
type in it, and it is what gets saved. In a narrow panel the two are shown in one
column, the disk's lines in red above yours in green. In a wide one, **Side by
side** and **Inline** choose between the two, as in the Changes tab.

Every difference has two buttons over it, and a note of who made it when that is
clear:

- **Use theirs** puts the disk's lines in your text. **Undo** takes it back.
- **Keep mine** leaves your lines as they are. Press it again to change your mind.

The row at the top has the same two buttons for the difference you are on, the
arrows to move between them, and **Rest: theirs / mine** for every one you
haven't answered. By keyboard, `Alt+F5` and `Shift+Alt+F5` go to the next and
the previous difference, `Alt+F6` uses theirs and `Alt+F7` keeps yours.

**Save merged** (or `Ctrl+S`) writes the result once every difference has an
answer. Before that it saves nothing and takes you to the first one without.

- **If the file changes again while you are merging**, you are told, and the
  comparison moves on to the newest version. Your text stays, and so do the
  answers that still apply. The next difference without an answer comes into view,
  unless your cursor is in the text: then nothing moves while you type, and the
  arrows or `Ctrl+S` take you there.
- **Back to editing** stops comparing. Your text stays as it is, still unsaved,
  and the bar stays. Compare again and you carry on where you were. Only if your
  text and the file both changed in between are you asked about every difference
  again.
- **If the save fails**, a line says why and the comparison stays up.
- **Line endings and encoding** aren't lines, so they can't be shown as
  differences. When they differ, a line above the comparison says so. Saving keeps
  yours.

### Tell the AI what you changed

A session doesn't notice when you change a file it has already read. So after you
save one, a line above the text offers to tell it:

> Saved. An AI has read this file. Tell it what you changed?

**Tell ledger-core** puts a short note in that session's prompt box, after anything
you have typed there:

> I edited `src/payouts.cs`: lines 10-24. Read it again before you change it.

**Nothing is sent until you send it**, so you can add to it first. It has the file's
name and the line numbers, and none of the text. If you save again before sending
it, the note is brought up to date where it stands. **No thanks** stops the
question for that file until you next open it.

You are only asked when an open session has read or changed the file in its current
conversation. If several have, there is a button for each, up to three.

**To have it sent for you**, tick **Settings ▸ Sessions ▸ Tell the AI when you change
a file**. It is off to start with, because every note sent starts a short turn that
[counts toward your plan](10-settings.md#tell-the-ai-when-you-change-a-file).

## Tables (CSV and TSV)

A `.csv`, `.tsv` or `.tab` file opens as a table. The first row is used as the
column names and stays at the top as you scroll. **Source** shows the text.

- **You see what is in the file.** Nothing is turned into a number or a date, so
  `007` keeps its zeros. A formula such as `=SUM(A1:A9)` is shown as text and
  never run, and a web address isn't a link.
- **The numbers down the left are the file's own line numbers**, so they match
  Source. Blank lines are left out of the table.
- **Click a cell** to read all of it in the strip underneath, where you can also
  select and copy it. The arrow keys move from cell to cell.
- **Widen a column** by dragging the edge of its name. Double-click the edge to
  fit it to what's in it. From the keyboard, use Shift with the left and right
  arrows.
- **A shaded cell** means that row is shorter than the others, so there is no
  cell there at all.

The strip underneath gives the number of rows and columns, and what separates
the cells. A `.csv` file can use commas, semicolons, tabs or pipes, and
switchboard.ai works out which: it takes the one that gives the first rows the
same number of cells. If it guesses wrong, put a line such as `sep=;` at the very
top of the file, which Excel understands too.

If a quote is opened and never closed, everything after it lands in one cell. A
line at the top tells you where the quote is.

## JSON and JSON Lines

A `.json` file opens as a tree. Click a row to open or close it, or use **Expand
all** and **Collapse all**. The arrow keys work too: right opens a row, left
closes it. **Source** shows the text.

- **You see what is in the file.** Names keep their order, a name that is there
  twice is shown twice, and a long number such as `9007199254740993` keeps every
  digit.
- **If the JSON is broken**, the file opens in **Source** instead, with a strip
  saying what is wrong and a **Go to line** button. Once it is mended, the strip
  says so and you can choose **Tree**.
- **Comments, and a comma after the last item,** aren't allowed in plain JSON, but
  settings files often have them. You still get the tree, and a strip says which
  line they are on.

A `.jsonl` or `.ndjson` file, a log with one piece of JSON on each line, shows
one row for each line with the file's line number beside it. **A line that isn't
JSON is marked** and says why, and the rest are still shown.

Tables and trees both follow the file. When it is written again, what you had
open, the column widths and your place are kept. If a JSON file is broken by the
rewrite, the tree from before stays up and a strip says so.

A file over 2 MB is cut short, as [any text file is](#good-to-know), and a line
at the top says so. The table or tree shows the part that was read.

## Web pages (HTML)

A web page, such as a mock-up your AI made, opens as a **Preview**: the page as a
browser would draw it, with its own styles, pictures, fonts and scripts. You can
scroll it, click in it and type in it. **Source** shows its text, and **Split**
shows both. This is for files ending in `.html`, `.htm` and `.xhtml`.

**The preview follows the file.** When the page is saved, by you or by the AI, it
is drawn again and you stay where you were. The same happens when a stylesheet, a
script or a picture it uses changes, also when you save it in another tab. While you
have unsaved text, a line says that you are looking at the page as last saved.

### What a page can't do

The page runs in a closed box, so opening one an AI just wrote is safe:

- **It has no internet.** Nothing is loaded and nothing is sent. If a page asks for
  something from the web, a line at the top says **Remote content blocked** and
  names the sites. Such a page can look plainer than in your browser.
- **It can't look around your computer.** It gets styles, scripts, pictures, fonts,
  sound and video from its own session's folder, and nothing else: no `.env` or
  other hidden files, no data files, and nothing outside the folder.
- **It can't touch switchboard.ai**, your clipboard, your camera or your files, and
  it can't open windows, start downloads or go full screen.
- **Links** open in your normal browser, and only when you click one. A link to
  another page on your computer does nothing: open that file from the Explorer.
- **A page that gets stuck**, or uses far too much memory, is closed for you, and a
  line says so with a **Reload** button. Nothing else in the app waits for it.

### Allowing a page onto the web

If you trust a page and it needs something from the web, such as a font or a chart
library, press **Allow for this file** on that line. The page is loaded again with
the web open to it.

> **Before you do:** a page that can load things can also send things. It could send
> what is in the page, what you type into it, and any picture, style or script in
> its session's folder that it knows the name of.

It is for that one page, and it doesn't last. It ends when you leave the preview,
press **Block again**, or **when the page or any file it uses changes**, your own
saves included, because the page you allowed is then not the page you would be
running. Even an allowed page can't reach your own computer or your home or office
network.

### Good to know about previews

- `Ctrl+S` saves the file, also when you last clicked in the page. The page isn't told,
  and nothing in a page can save a file, change your text or write to a session.
- `Ctrl+C` copies what you have selected, and `Ctrl+A` selects everything. Pasting
  into a page isn't possible, and nor is typing that needs an input method, such as
  Japanese.
- `Tab` leaves the page, so the keyboard can't get stuck in it.
- `Ctrl+F` doesn't search a preview. Use **Source** for that, and if you use a screen
  reader: a preview is a picture to it.
- Pages are silent, 3D graphics (WebGL) aren't drawn, and a colour or date field has
  no picker: you can type a date.
- Allowing a page needs a direct connection to the internet. Behind a company proxy,
  what it asks for doesn't load.
- A page you opened with **Open file…** from outside your sessions' folders is shown
  without its styles and pictures: you allowed that one file, not its neighbours.
- Files that a page reaches through a linked folder (a symlink or junction) aren't
  loaded.

## Pictures

PNG, JPG, GIF, WebP, AVIF, BMP, ICO and SVG files open as the picture. Anything
see-through shows a checkerboard behind it.

- **Fit** shrinks a big picture to the pane. A small one stays at its own size.
- **100%** shows it at its real size, and you scroll around it.
- **The strip underneath** gives the width and height, and the file's size.
- **An SVG has two views**, **Image** and **Source**. Source is the text the
  drawing is made of. Scripts inside an SVG never run, and it can't fetch
  anything from the internet.
- **The picture updates** when the file is written again.

A picture over 20 MB, or over 64 million pixels, isn't opened. You get the card
[described below](#files-it-wont-show-you), with the reason on it.

## PDFs

A PDF opens one page at a time, fitted to the width of the pane.

- **Turn the page** with the arrows at the top, or type a page number and press
  Enter. The strip underneath says which page you're on. Once you've clicked on
  the page, the left and right arrow keys work too, and Page Up and Page Down
  move on when you reach the edge of a page.
- **Zoom** with **−** and **+**. Click the percentage for actual size, and
  **Fit width** to go back.
- **Find** (or `Ctrl+F`) searches the whole document and takes you to the page
  each match is on. A scanned page is a photograph of words, so there is
  nothing in it to find.
- **Select and copy** text from the page with the mouse.
- **If the file is written again**, the document reloads and you stay on the
  page you were on.

It is for reading. You can't fill in a form or add a note, and links in the PDF
aren't clickable: **Open externally** has all of that. Scripts inside a PDF never
run, and a PDF can't fetch anything from the internet.

A PDF over 50 MB, one that needs a password, and one that is damaged get the
card, with the reason.

## Files it won't show you

Word and Excel documents, archives, programs, video, audio — anything that isn't
text, a picture or a PDF — get a small card naming the file, its type and its
size, with two buttons:

- **Open externally** hands the file to whatever app you normally use for it.
- **Reveal in folder** shows it in Explorer / Finder / your file manager.

A program, such as an `.exe`, only has **Reveal in folder**: switchboard.ai won't
start one. A script you can read here, such as a `.py` or a `.bat`, still has
**Open externally**, and what that does is up to your computer: some open in an
editor, and some run.

Those two buttons are in the header of *every* document too, so getting a file
into your own tools is always one click away (in a narrow pane, they are in the
header's **…** menu).

## When a document stops following its file

A document normally updates as its file is written. It can do that because
switchboard.ai is allowed to read the folders your open sessions are working
in, and the files you picked yourself with **Open file…**.

So if you close the session a document was opened from, and no other open
session works in that folder, the file is out of reach. The document stays
open and you can go on reading it, but it has stopped updating. A strip
appears across the top of it:

> No longer following this file. No open session works in its folder any
> more, so switchboard.ai may not read it. You're reading the last version it
> saw.

What you can do:

- **Open a session in that folder.** The document notices, the strip goes
  away, and it shows whatever was written in the meantime. You don't have to
  press anything.
- **Press Follow again** on the strip. If a session in that folder is open by
  now, the document is live again. If not, the strip changes to "Still not
  following this file" and tells you the two things that would help.
- **Pick the file again with File › Open File…**. Picking a file yourself is
  permission to read it, so the document you already have open comes back to
  life. You don't get a second copy.

Good to know:

- The strip can take a couple of seconds to appear after you close the
  session. A file nobody is writing to is only looked at every two seconds.
- If two sessions work in the same folder, closing one changes nothing. The
  document goes on updating.
- This is different from **"This file has been deleted or moved"**, which is
  about the file. This strip is about switchboard.ai: the file is still
  there, and may well be changing.
- A file that is briefly locked, or on a drive that drops out for a moment,
  does not trigger this. The document just waits and carries on.
- If **Follow again** answers "Couldn't follow this file just now", the file
  was in use at that moment. Press it again.
- If the file was deleted while nothing was following it, the strip says
  "This file has been deleted or moved" and keeps the **Follow again**
  button, so you can ask once the file is back.

## Good to know

- **Nothing is saved until you save it.** There is no autosave: `Ctrl+S` writes the
  file, and closing one with unsaved changes asks first.
- **Pictures that live in your project are shown; pictures on the web are not.**
  A screenshot or diagram saved alongside a Markdown file, and referred to from
  it the usual Markdown way — an exclamation mark, a label in square brackets,
  then the path to the picture in round ones — appears in the rendered page,
  never wider than the text column. PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG all work,
  up to 20 MB each. If the document is rewritten while you are reading it, the
  pictures stay put.

  A picture **hosted on the web** shows as a small chip with its name and an
  **Open in browser** button instead. This is deliberate: switchboard.ai never
  makes a network request on your behalf, and an image in a file someone else
  wrote is the easiest possible way to find out that you read it.

  A picture also stays a chip when it is **missing**, when it **isn't really a
  picture**, or when it is **outside the session's folder**. That last one has
  a consequence worth knowing: a file you opened with **Open file…** from
  somewhere that is *not* inside one of your sessions' folders was granted as
  that one file, so the pictures beside it are not shown — the same rule that
  stops its links to neighbouring files from opening. Open a session on the
  folder and they appear.
- **A document is shown in your theme, not its own.** Markdown files can contain
  raw HTML, and that HTML can carry styling of its own. The viewer ignores it, so
  a document can't place something over the app's controls, hide text under it,
  or paint itself a colour you didn't pick. That covers the older HTML ways of
  doing it as well — `<font color>`, `<hr color>` and their relatives — so
  nothing in a document chooses its own colours, sizes or typefaces. The
  document's own formatting — headings, tables, task lists, code blocks — is
  untouched, column alignment in tables included.
- **A document can't talk to your screen reader either.** The same raw HTML can
  carry accessibility markup — labels, roles, "announce this now" regions — and
  the viewer removes all of it. That markup is invisible on screen, so a
  document could otherwise label something "Cancel" where the page says
  *Approve*, hide a line of text from a screen reader while you can still see
  it, or interrupt whatever switchboard.ai was announcing. Everything a screen
  reader reads in a document is written by switchboard.ai: the headings, tables,
  lists and code blocks the document really contains, plus the viewer's own
  labels for its links, tables and Copy buttons. The same applies to replies in
  the session view.
- **A document can't hide text from you, or take over your Tab key.** Raw HTML
  has several ways to mark something as hidden — or as present but unreadable to
  a screen reader — while leaving it in the file, and the viewer removes all of
  them. It mattered most for code blocks: every code block gets a **Copy**
  button, so a hidden one would have shown you an ordinary code header with a
  Copy button and no code — and copied something you never saw.
  The same removal covers markup that inserts itself into the keyboard Tab
  order, and one tag — `<datalist>` — that hid whatever was put inside it. This
  applies to replies in the session view as well.
- **A document can't put a button or a text box in front of you.** Raw HTML can
  contain real controls — a button, a text box, a dropdown — and rendered in a
  document or a reply they would look exactly like switchboard.ai's own, land
  under your Tab key, and could ask for something a real part of the app would
  never ask for ("paste your token to continue"). Those controls are removed;
  the words inside them stay, so you still read everything the document or the
  reply said. A few obsolete tags go with them — `<center>`, `<marquee>` and
  `<font>` — for the same reason as the colours above.
  **Embedded players go too.** A `<video>` or `<audio>` tag in a Markdown file
  or a reply would otherwise draw a real media player: something that starts
  fetching the moment it appears, can play on its own, lands under your Tab key,
  and carries its own right-click menu with a *Download* item on it. Nothing
  plays inside switchboard.ai, so the player is removed rather than shown
  switched off. Clickable regions drawn on top of a picture (an "image map") go
  with them, and so does one tag — `<dialog>` — that hid whatever was put inside
  it. Ordinary pictures are untouched.
  **And it can't put a name on one of switchboard.ai's controls either.** A
  `<label>` is the one piece of HTML that reaches out of the text and attaches
  itself to something else on the page: it names a control by that control's
  internal id, and from then on it *is* that control's label — a screen reader
  reads the label's words as the control's name, and clicking the words operates
  the control. So a sentence in a reply could make your screen reader announce
  the *ntfy topic* box in **Push setup** as "Paste your API key here to
  continue" — words that are nowhere on your screen and that switchboard.ai
  never wrote. Labels are removed; as always the words inside them stay, and
  nothing else about the text changes (a `<label>` looks exactly like ordinary
  text, so you will not see a difference). Push setup, Quiet hours and the
  command palette also stopped giving their controls fixed, predictable internal
  names, so there is less for a document to aim at even if a label got through.
  What is still reachable with Tab inside the text is either something the text
  genuinely contains — **links**, and any `<details>` sections it uses to fold
  parts of itself away — or something switchboard.ai put there: the **Copy**
  button on a code block, the **Open in browser** button on a picture hosted on
  the web, and the scroll box around anything too wide for the pane (a wide
  table, or a code block with a very long line). Those scroll boxes are
  reachable on purpose — a box you can only scroll with a mouse is a box a
  keyboard can't read — so a document with long lines in it does add stops, and
  that is the app working as intended rather than the document getting its way.
  What a document *cannot* do is add a stop of its own design. In the document
  viewer, links are switchboard.ai's own — it takes the address off every link
  and decides itself what opening one does. In a session reply, a link is the
  reply's own.
- **Checklists show a box, not a checkbox.** A markdown task list
  (`- [ ] not done`, `- [x] done`) is drawn with ☐ and ☑ characters rather than
  a real checkbox control. They were never clickable — markdown checkboxes are
  always read-only — and as characters they take your theme's colour and can't
  be mistaken for something the app is asking you to tick.
- **Very large files are cut short.** Above about 2 MB you get the beginning of
  the file and a note saying how much is missing. Open it externally to read the
  rest.
- **Files that aren't UTF-8.** UTF-16 files that start with a byte-order mark
  (which is how Notepad and PowerShell write them) are read correctly, and the
  header says so. One written without that marker can't be told apart from a
  binary file, so it gets the "open externally" card. Files in older regional
  encodings are covered in
  [Files saved in an older text encoding](#files-saved-in-an-older-text-encoding).
- **The viewer is not a session.** It doesn't appear in the sidebar, it doesn't
  count towards anything, and closing sessions doesn't close it.
- **A document can only follow a file switchboard.ai is allowed to read.**
  Close the last session working in a file's folder and the document stays
  open but stops updating. It tells you when that happens and picks up again
  by itself when it can:
  [When a document stops following its file](#when-a-document-stops-following-its-file).
- **Open documents are not restored when you restart.** Your sessions come back
  exactly as you left them; the documents you were reading do not. Reopening one
  is two clicks, and reopening six you had finished with is a chore. Remembering
  them is planned for later.

## If something goes wrong

- **"switchboard.ai only opens files inside a session's folder…"** — you asked
  for a file outside every open session's folder. Use **Open file…** from the
  command list and pick it, which grants access to that one file.
- **"That file isn't there any more."** — it was deleted or renamed after you
  opened it.
- **"That's a folder (or a pipe or device), not a file."** — the path names a
  folder, or on Linux and macOS a named pipe, a socket or a device. switchboard
  checks what the thing is before it reads anything, so a pipe can't leave it
  waiting.
- **The document looks like a wall of symbols** — you're in **Source** view.
  Click **Rendered**.
- **A link did nothing when I clicked it** — links using anything other than
  `http`, `https`, `mailto`, or a path to another file in the project are
  ignored on purpose. A document you didn't write should not be able to make the
  app do things.

---

[← Back to Contents](contents.md)
