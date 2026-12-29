<p align="right"><a href="contents.md">☰ Contents</a></p>

# The session view

> Status: draft

Each card has four tabs: **Session**, **Changes**, **History** and **Review
map**. Session is the one you'll live in. The files in the session's folder are
in [the Explorer](21-files.md), down the left of the window.

## Which session is open

When several sessions are docked together, each one has a tab along the top
with its name on it. **The open tab is shaded in that session's own colour**
(the same colour as the stripe down the edge of its card), and so is the bar right under it, the **card
header**. The two read as one piece. The open tab also has a **blue bar along
its top**, and its name is bold. The other tabs have no shading and lighter
text.

**The open tab looks the same whatever the session is doing.** A session that
is waiting for you does not change the colour of its tab. It says so in a
word after its name instead, such as **waiting for you**, **approval** or
**question**. So if two sessions are both waiting, you can still tell at a
glance which one is open: it is the shaded one with the blue bar, and both
tabs say **waiting for you**. (Before version 0.8.147 the tab said just
**waiting**.)

If you've split the window into side-by-side groups, each group's open tab is
shaded, because that's what the group is showing. Only the group you're
working in has the blue bar, bold tab text, and a blue frame around it. The
open tabs in the other groups have a grey bar.

The card header says **whose window this is**. From left to right it shows:

- the icon of the AI it is on, in a ring that shows what it is doing;
- the session's **name**, in bold. A very long name is cut short with an `…`
  so the buttons stay put. Hover over it to see the whole name;
- its **task label** after a dot, or **+ task label** if it doesn't have one
  yet (click it to type one);
- its status, and the card's buttons, over on the right.

A popped-out window shows the same header.

Double-click an empty part of the header to maximize the session. Double-click
again to put the layout back. A double-click inside a window or list that opens
from the header, such as **History**, never does this.

## The Session tab

![A session after one turn: the tabs across the top, the steps Claude took, its answer, and the prompt box](img/session-view.png)

*One finished turn, read top to bottom.*

This is the conversation, rendered to be read rather than scrolled past:

- **Your prompts** have a colour of their own: an indigo box with a thicker
  edge on its left, under an indigo rule with **PROMPT** on it. No other
  part of the conversation uses that colour, so you can scroll a long session
  and spot each of your prompts without reading a word of it. (It is never one
  of the colours that mean a session needs you.)
- **A prompt longer than one line is folded to its first line**, with
  **click to expand** at the end. "Longer than one line" means it has a line
  break in it, or more than about a hundred characters. Click that line to read the whole prompt, and
  click it again (**click to collapse**) to fold it back, the same way a
  command box opens and closes. A short prompt is simply shown in full.
- **Claude's replies** are formatted text, with no marker in the left margin —
  they're the answer, not something that happened, so they sit clean.
- **Anything Claude *did*** — running a command, editing a file, reading
  something, updating its checklist — is a **bordered box** with a small dot in
  the margin beside it. The boxes are what you scan for when you want to know
  what a session has been up to.
- **File edits** show the filename, a `+3 / -1 lines` summary, and the changed
  lines in red and green.
- **Commands** show what was run and why, with **IN** and **OUT** sections you
  can expand separately.
- **A burst of looking around is one box.** When Claude reads files and
  searches the project several times in a row — three or more **Read**,
  **Grep** or **Glob** calls with nothing else between them — you get a single
  box instead of a screenful: **Explored the code**, how many searches and how
  many files read, and the most recent one. Click it (or press Enter on it) to
  see every call, each drawn exactly as it would have been on its own; click
  again to fold them away. While Claude is still looking, the counts go up in
  place.

  A helper being sent out always gets its own box. So does a single Read, or
  two. And a sentence from Claude in the middle of a burst splits it into two
  boxes with the sentence between them.
- **A run of commands is one box too.** Three or more commands in a row, with
  nothing else between them, become **Ran**, how many commands, and what the
  most recent one was for. Click it (or press Enter on it) to see each one,
  with its **IN** and **OUT**, exactly as before.

  **A command that failed is never folded away.** It keeps its own box, in
  full, with **failed** in red on its title line, in the place where it
  happened. Twelve commands with one failure in the middle are *Ran 5
  commands*, the failed one, *Ran 6 commands*. You never have to open anything
  to find out that something went wrong. (A command counts as failed when
  Claude Code itself reports it so: it exited with an error, it was blocked,
  or nobody approved it.)

- **Calls to a connected tool server are one box per server.** Three or more
  calls in a row to the same server (Atlassian, GitHub, anything you have
  connected) become one box: the server's name, how many calls, and then
  **every tool that was called, with how many times**, for example
  *Atlassian · 20 calls · createJiraIssue, searchJiraIssuesUsingJql ×5,
  getJiraIssue ×14*. The tools called least come first, so the one call that
  was different from the rest is the first thing you read. If the list is too
  long for the box, hover it to see all of it.

  That list is there because a tool like these can change something, and
  switchboard cannot tell which ones do. It does not guess from the name.
  Calls to two different servers are never put in one box.
- **A burst on the web is one box.** Three or more searches and page fetches
  in a row become **Searched the web**, how many searches and how many pages,
  and then what was searched for and which sites were read.
- **Several changes to one file are one box.** Three or more edits in a row
  to the same file become **Edited** and the file's name, with how many
  changes; hover the name for the whole path. Open it and every change is
  there with its before and after, exactly as it was. Edits to *different*
  files are not put together: each file's changes fold only if there are
  three or more of them in a row.

  **These three wait for the call to finish.** A change, a fetch or a tool
  call that is waiting for your approval, or still running, stays a box of
  its own under the folded one, and joins it once it is done. One that
  **failed**, or that you **denied**, never joins: it keeps its own box, with
  **failed** in red and the reason under it, in the place where it happened.
  (Looking around is the one exception, as before: a Read of a file that is
  not there is part of looking around, and stays inside *Explored the code*.)

  When a box lists more than eight different tools, searches or sites, it
  names eight and says how many more; hover the list for all of them.

  The different kinds are never mixed in one box.

  `Ctrl+F` still finds text inside a folded burst: stepping to a match there
  opens the box.

  Opening one of these boxes stops the conversation following its newest
  message, so the box stays where you clicked it while you read. **Jump to
  latest** takes you back, and shutting the box at the bottom of the
  conversation carries on following by itself.
- **A whole reply can fold under its prompt.** Hover one of your earlier
  prompts and two small buttons appear at its lower right corner: **Fold
  reply** and **Fold all earlier replies**. (Your latest prompt only offers
  the second: see below.)

  **Fold reply** folds everything Claude did in answer to that prompt (its
  text, every command, every edit, a helper's work) into one line under the
  prompt, such as *Reply · 14 steps, 3 files changed*. A *step* is one thing
  Claude did: a command, a file it read, an edit. Click the line (or press
  Enter on it) to unfold the reply again.

  **Fold all earlier replies** leaves just your prompts and the latest answer,
  so you can scan a long session by what you asked. On a folded line, hover
  for **Unfold all** to put everything back.

  Nothing is hidden for good:

  - **Something that failed shows on the folded line**, as *1 failed* in red,
    the same rule that keeps a failed command out of a folded burst.
  - **The latest reply never folds.** It is the one still happening: the
    answer Claude is writing, and anything waiting on you, such as an
    approval or a question, is always in it. So nothing waiting on you can
    end up inside a folded reply. Once you send your next prompt, it becomes
    an earlier reply and can be folded like the rest.
  - `Ctrl+F` still finds text inside a folded reply: stepping to a match there
    unfolds it.

  Folds are kept per session, and are still there after you quit and reopen
  switchboard. Nothing folds unless you ask, and a conversation with a single
  prompt looks exactly as it always has. From the keyboard, the two buttons are stops when you walk
  the conversation with the arrow keys, and they show while you are on them.
- **Thinking** collapses to "Thought for 4s" — expand if you care.
- **Checklists** from Claude's own task tracking render as `[x]` / `[~]` / `[ ]`.
- **Local commands** — `/usage`, `/cost`, `/context` and the like, which Claude
  Code answers itself — print their output here too.
- **A slash command you ran** collapses to a single line showing the command and
  what you gave it — `/next-item 818` rather than just `/next-item`. Click it to
  see the whole thing. If what you gave it was long (a whole briefing pasted in,
  say), the line is shortened with an `…`; the full text is inside.

The view stays pinned to the newest message, including when you switch back to
a session you'd left. Scroll up freely; it won't yank you back.

**Only scrolling unsticks it.** Clicking inside the conversation — expanding a tool
box, pressing a **Copy** button, clicking to put the keyboard focus there — leaves the
view following, even while Claude is writing flat out. That used to be the one case
where a busy session quietly stopped keeping up: a click while output was pouring in
could be mistaken for scrolling away. The same goes for scrolling *down*, and for
pressing a key like `Shift` or `Ctrl+C` — none of them can take you away from the
newest message, so none of them stops the view following it, however long the
conversation has grown.

If a conversation ever does stop following and you didn't scroll up, that's a
bug worth reporting: **Help ▸ Report a problem…** sends the app's log, and the
log records what the view thought you did.

That holds across the things that move a card around, too: quitting and
reopening switchboard, clicking a session in the Sessions list, and dragging cards
into a different arrangement all leave each conversation showing its latest
message rather than its first. The one thing that doesn't put you at the
bottom is scrolling up yourself — which is the point, and which the button
below undoes.

**When you've scrolled away, a `↓ Jump to latest` button appears** just above
the prompt box. Scrolling up — with the wheel, or by walking the conversation
with the arrow keys — deliberately unsticks the view so that new output can't
drag you off what you're reading, and that button is how you stick it back on:
one click and the view is at the newest message and following again. It only
shows while there's somewhere to go, so a conversation short enough to fit never
has one. Scrolling all the way back down by hand does exactly the same thing.

From the keyboard it's one `Tab` from the conversation (press `Esc` first if
you're walking the boxes) and one `Shift+Tab` from the prompt box — see
[Reading the conversation with the keyboard](06-keyboard.md#reading-the-conversation-with-the-keyboard).

**Coming back to a session that kept working: "New since you last looked".**
When a session writes more while you're looking at something else — another
session, another tab of its card, another program — coming back to it draws a
thin line marked **New since you last looked** at the point where you stopped
reading. The view still opens on the newest message, so a question at the end
is the first thing you see; next to `↓ Jump to latest` (in the same strip
above the prompt box) a **`↑ Where I left off`** button takes you back up to
the line, with the last thing you'd read just above it, so you can read
what happened in between from the top.

- **"Looking at it"** means its card is the one in front (or it's popped out
  into its own window) and the switchboard window has the focus. A session on
  screen while you're typing in another one, or while you're in another
  program, counts as away.
- **Nothing new, nothing drawn.** If the session didn't write anything while
  you were away — or only wrote things the current Quiet/Normal setting hides
  — there's no line and no button.
- **The line goes away** once you scroll on past it or send your next message.
  Leave again without reading it and it stays at the *older* point, so nothing
  you missed gets skipped.
- **If you'd scrolled up** to read something older before you left, the view
  puts you back there and the line may be *below* you; the button then reads
  `↓ Where I left off` and takes you down to it.
- **Inside a folded reply:** if the first new thing is inside a reply you've
  folded (or a folded run of tool calls), the line sits right above that fold's
  row; nothing is unfolded for you.
- It's kept in memory only: after you quit and reopen switchboard there are
  no lines until you've looked at a session and come back to it.
- **Don't want it?** Settings ▸ Appearance ▸ **Mark where I left off** turns it
  off; the view then behaves exactly as it did before the feature existed.

The button is on the same keyboard path as `↓ Jump to latest`: one `Tab` from
the conversation reaches it first, and after it moves you the keyboard is back
in the conversation.

**Replies stream in a word at a time**, with a small block cursor on the end
while Claude is still writing — see [Direct mode](12-direct-mode.md).

**A reply is formatted while it arrives, not after it finishes.** Headings,
bold, bullet lists, tables and code blocks all appear as Claude writes them, so
a long answer reads like an answer the whole way down instead of showing you
raw `##` and `**` markers and then rearranging itself at the end.

Two things about that are worth knowing, because both are deliberate:

- **Some text briefly restyles itself as Claude types.** A word can appear
  plain for an instant and then turn bold once the closing `**` arrives, and a
  line that becomes a table header sits as ordinary text until the row beneath
  it shows up. That settling is unavoidable — half a sentence genuinely is
  ambiguous — and it stops as soon as the syntax is complete.
- **Code blocks get their Copy button when the reply ends**, not while it is
  still being written. The code itself appears as it arrives; only the button
  waits. That's on purpose: copying a command that is still half-written would
  put half a command on your clipboard with nothing to tell you so.

### The small picture beside each step

![Steps in a conversation, each with a small picture in the margin on its left: a page beside Read, a pencil beside Edit, a terminal beside Bash](img/tool-icons.png)

Down the left edge of the conversation, where there used to be a grey dot,
each thing Claude did has a small picture of what kind of step it was. You can
run your eye down that margin and tell them apart by shape, without reading.
The box beside it shows the tool's name and what it was used on, as before.

| Picture | What it marks |
|---|---|
| A little robot | Claude handed work to a helper (an agent) |
| A speech bubble with a question mark | Claude asked you a question |
| A page | It read a file |
| A magnifying glass | It searched (for files, or for text in them) |
| Two magnifying glasses | A burst of reading and searching, folded into one box |
| A terminal, a globe, a plug or a pencil, on a folded row | A folded run of commands, of web calls, of calls to one tool server, or of changes to one file |
| A pencil | It edited a file |
| A page with a plus | It wrote a new file |
| A notebook | It read or changed a notebook |
| A terminal window | It ran a command (see below) |
| A ticked list | It updated its to-do list |
| A globe | It fetched a web page or searched the web |
| A plug | It used a tool from a connected server (an MCP tool) |
| A plain dot | A tool switchboard doesn't have a picture for |

**A command says what it ran.** When the command starts with a program
switchboard knows, the terminal picture is replaced by that program's:

| Picture | The command starts with |
|---|---|
| A branch | `git`, `gh` |
| A hexagon | `npm`, `npx`, `node`, `pnpm`, `yarn`, `bun` |
| Two interlocked hooks | `python`, `python3`, `py`, `pip`, `pip3`, `uv` |
| A slanted terminal | `powershell`, `pwsh` (and anything run with the PowerShell tool) |
| Stacked blocks | `docker`, `podman` |

It looks only at the first word (after any `NAME=value` settings in front, and
past a leading `cd somewhere &&`), so `git add -A && npm test` is a git step
and `cd app && npm test` is an npm one. A script run by its own name counts
too: `./build.ps1` is PowerShell, `tools/x.py` is Python. Anything else keeps
the terminal.

**Your own prompts keep their dot.** Plain text from Claude has no mark in
the margin, as before.

The pictures are all one grey. The colour tells you nothing; the shape does.

### Expanding a box

**Click anywhere on a box to open or close it.** You don't have to hit the
title — the whole rectangle is the target. On a command box that shows you the
full command and its full output in one click.

Two things deliberately *don't* fold the box away:

- The small **▸ IN** / **▸ OUT** arrows inside a command box, and the diff panes
  inside an edit box. Those control just their own section, so you can open the
  output without the command, or scroll a long diff in peace.
- **Selecting text.** Dragging to highlight a file path or a line of output
  leaves the box exactly as it was, so you can copy it without it disappearing.

Checklist boxes have nothing to expand — they're already showing everything —
so clicking one does nothing.

### A question Claude asked you, afterwards

While a question is open it has its own panel above the prompt box (see [When
Claude asks you a question](04-approvals-and-autonomy.md#when-claude-asks-you-a-question)).
Once it is answered, it stays in the conversation as a box you can read back:

- **Each question as a sentence**, with its short label beside it.
- **Every answer that was offered**, with a **✓** and bold type on the ones
  you chose. If you ticked several, all of them are marked.
- **Typed instead:** and your own words, if you typed an answer rather than
  picking one.
- **Skipped**, for a question that was sent without an answer. Switchboard no longer
  sends one like that, but an older conversation or another app can have it.
- **Note:** and the note, if you left one beside an answer in another app
  that has that.
- At the top, **answered**, **answered in their own words** (you replied with
  text instead of using the choices), **not answered** (you declined, or it
  ran out of time; the reason is shown underneath) or **waiting for an
  answer**.

If an answer was very long, the record of it can be cut short. The box then
says so under the questions it could not read, rather than calling them
skipped; the title line still opens everything there is.

It looks the same when you scroll back to it later, and the same after you
quit and reopen the session.

Click the box's title line to see the request exactly as Claude sent it. That
is the same click every other box uses to show its detail; here it is only for
when the box looks wrong. Clicking or selecting text in the answers does not
fold anything.

### Going back to a prompt you sent

There are two kinds of history, and they are behind one button: **🕘** in the
card's title bar. The window it opens has two tabs.

- **Conversations** lists other conversations you have had in this folder, so
  you can reopen one.
- **Prompts** lists what *you* asked in the conversation that is open now.

Click **🕘**, then **Prompts**, and you get your prompts, newest first, each
with how long ago you sent it. Type in the box at the top to narrow the list
(every word you type has to be in the prompt, in any order). The window opens
on whichever tab you used last, and on **Conversations** the first time after
you start switchboard. With the keyboard on the tabs, **←** and **→** switch
between them.

| Do this | And this happens |
|---|---|
| Click a prompt | The window closes and the conversation jumps to where you asked it. Nothing is changed or undone: you are only looking at an earlier place |
| Click **Use again** beside it | The window closes and its text is put back in the prompt box, ready to edit or send again. If you had already typed something, that is kept, and the old prompt is added underneath |

Close it with **Escape** or a click outside the window.

If the session is not showing its conversation at the moment, the **Prompts**
tab says so instead of listing anything.

A slash command is listed the way you typed it (`/clear`). What helper agents
were told is not in the list: those were not your prompts.

On a very long conversation, switchboard only holds the most recent part in
the window. The list then says at the bottom that prompts from further back
are not shown.

**This does not rewind anything.** Going back to a prompt moves your view.
The session carries on from where it is.

### Copying code out of a session

**Code blocks in an answer have a small header with a Copy button on the
right.** Click it and the whole block is on your clipboard — exactly the text,
with no line numbers or extra spacing, and no line break after the last line.
So a command you paste into a terminal waits for you to press Enter. Blank
lines the block ends with on purpose are copied too. The button says **Copied** for a moment
so you know it worked. The language of the block, if the answer said what it
was, sits on the left of the same strip.

**Command boxes get one too, once they're open.** Open a command box and each
**IN** and **OUT** section gets its own Copy button at the right — **IN** copies
the command, **OUT** copies the whole output, including the lines below the one
the collapsed box was showing you. A closed section has no button: there is
nothing on screen yet to copy.

Copying never folds the box away, and the buttons are reachable from the
keyboard along with everything else (below). It works in a popped-out card too.

The document viewer has had the same button on its code blocks since it
shipped — it's the same affordance in both places, on purpose.

**You can drag to select anything in the conversation, and nothing else lights
up.** Text in the conversation, the prompt box, the terminal, the document and
diff viewers, dialogs and error messages selects and copies the ordinary way.
The app's own controls (tabs, buttons, the session list, the title and status
bars, menu entries, the names in Settings) don't select, so dragging across
them, or past them, leaves no blue highlight behind. The same goes for a
popped-out card.

### Pictures in a reply

When Claude saves a picture in your project and refers to it in its reply, the
picture is drawn right there in the conversation. This is what makes "mock it
up for me" work: ask for a mock-up **as an SVG file** and it appears in the
reply.

- **What is shown:** PNG, JPEG, GIF, WebP and SVG files on your machine, in the
  session's folder or in any other folder that has a session open.
- **How big:** never wider than the conversation, and never taller than 420
  pixels, so one tall screenshot cannot take over. **Click the picture** to
  open the whole thing in whatever your system uses for that kind of file.
  From the keyboard, walk the conversation with the arrow keys: a picture is
  one of the stops, and Enter opens it.
- **A picture that cannot be shown** is a small labelled chip instead, with a
  few words saying what it can be: the file is missing, too large (over
  20 MB), not really a picture, or in a folder switchboard is not allowed to
  read. You never get a broken-picture icon.
- **A picture on the web is never loaded.** Fetching one tells its server that
  you looked, and when. It is a chip with **Open in browser**, and nothing
  leaves your machine unless you click that.
- **While a reply is still arriving**, pictures are chips; they are drawn when
  the reply is finished.

#### A mock-up written as a web page

Ask for a mock-up and Claude often writes an `.html` file. When its reply
names that file, switchboard shows **a picture of the page** under the
sentence that names it, so you can see the mock-up without leaving the
session. Claude can name it either way:

- **As a link** to the file. Any local page a reply links to is drawn.
- **In code type**, the way it usually does: "The file is saved at
  `C:\Projects\app\login.html`", or just `login.html`. A page named like
  this is drawn only in **the answer to the request that wrote or edited
  it**, so a reply that mentions your project's `index.html` in passing, or
  names a page it made an hour ago, does not get a picture of it.

The step where Claude wrote the file still shows the file's code, as every
file-writing step does. The picture is under the reply.

It is a picture, not the page itself:

- **It shows the top of the page**, as a browser window 1280 pixels wide would.
  A long page is not shown to the bottom.
- **Scripts do not run.** You see what the page's HTML and CSS draw. A page
  that builds itself with script comes out empty or half-drawn.
- **Nothing is loaded from the web.** The page's own stylesheets, pictures and
  fonts are used if they sit in the same folder as the page (or a folder
  inside it). A stylesheet or font from a website, or a design kit that
  styles the page with a script from the web, is left out, and the page then
  looks plainer than it does in your browser. The page cannot make your
  computer look up a web address either.
- **It is the page as it is now.** If Claude changes the file, the picture is
  taken again the next time the reply is drawn.

To see the page with its scripts running, without leaving the app, open the file
from the [Explorer](15-document-viewer.md#web-pages-html).

**Click the picture** (or the link) to open the real page in your browser,
where scripts run and everything loads. A line under the picture says all of
this in one sentence, so you are never left guessing why it looks different.

If the page cannot be drawn, you get the link (or the name in code type) on
its own, or a small chip with **Open in browser**. A reply that names many
pages has the first two drawn; the rest stay links (or code type). For a mock-up that looks exactly right in the session,
ask for one self-contained file: "one HTML file, styles inside it, no scripts".

HTML written straight into the reply as a block of code, with no file behind
it, is shown as code. Ask for a file if you want the picture.

A link to a file on your machine has a small **▣** after it, so you can tell
it from a link to the web: it opens that file, whatever the link's words say.
Opening an HTML or SVG file in your browser opens it as a page, and a page
can run scripts. Only pictures and web pages can be opened this way; a link
to anything else on your machine does nothing.

### Pictures a tool returned, and pictures you attached

Two more kinds of picture arrive inside the conversation itself, with no file
in your project behind them:

- **A picture a tool returned.** When Claude reads a picture file, or a tool
  takes a screenshot, the step's box shows a small picture of what came back.
- **A picture you attached to a prompt.** It is shown on your prompt, under
  the line that says *1 image attached*.

Each is a thumbnail in a box of one fixed size, so nothing in the conversation
moves when it appears. **Click a thumbnail** to open the whole picture in
whatever your system uses for pictures. From the keyboard, walk the
conversation with the arrow keys: a thumbnail is one of the stops, and Enter
opens it.

A step that returned a picture always keeps a box of its own. It is never
folded into *Explored the code* or *Ran 5 commands*, because the picture is
what you would be looking for.

**These pictures are kept in memory, not on disk, and not for ever.**
switchboard.ai holds on to the most recent ones while it is running (about
64 MB of them across all your sessions). In a long session the oldest are let
go, and their thumbnails become a box that says **Not shown**. Nothing is
lost: Claude Code's own saved conversation still has every picture. After you
restart the app, a resumed session shows the pictures from the recent part of
the conversation that is replayed.

Opening a picture at full size is the one time a copy is written: a temporary
file in switchboard.ai's own data folder, which your picture viewer reads.
That folder is emptied every time the app starts and when it quits.

A picture of a kind that cannot be drawn, one bigger than about 6 MB, or one
of more than 24 million pixels is also a **Not shown** box. GIF and WebP
pictures are shown as they are when they are under 1 MB, and as that box when
they are larger. Hover the box for the reason in full.

### Files a session sends you

Claude can hand you a file: a picture of a screen it planned, a report, a
drawing. Ask for it in your own words ("send me a picture of it"), or let Claude
decide. What it sends is shown in the conversation, in a box that says **Sent you
a file**, with the line Claude wrote about it.

- **A picture is drawn there**, without a click: up to 640 pixels wide and 420
  high. **Click it** to open the whole picture in whatever your system uses for
  pictures. PNG, JPEG, GIF, WebP and SVG are drawn. An SVG opens in the
  [document viewer](15-document-viewer.md) instead, where it stays a picture and
  no script in it can run.
- **Any other file is a card** with its name and size. **Click it** to open it in
  the document viewer. A file the viewer has nothing to show of, such as a
  spreadsheet or an archive, opens in the app your system uses for it. A program
  is never run by that click: a script is shown as text, and for anything else you
  get its folder, with the file selected.
- **A very large picture is a card too**: over 20 MB, or 24 million pixels; over
  5 MB for a GIF or WebP, 2 MB for an SVG.

The box is never folded into a group of steps, and you see it at every detail
setting, also at the quietest. The one exception is a file sent by a subagent: at
the quietest setting it is hidden, with the rest of what a subagent does. From the
keyboard, walk the conversation with the arrow keys: each picture and card is a
stop, and Enter opens it.

**The file is read where it lies; no copy is kept.** It is often in a temporary
folder that your system empties now and then. So after a restart the box is still
there, and shows the file as it is *now*. A file that was deleted, moved or
renamed since says **This file is no longer there**, and nothing else is lost. Now
and then Claude names a file without its folder, and Claude Code does not say where
it was. Then the box says that instead: switchboard.ai does not guess.

These files are often outside your session's folder, where switchboard.ai
otherwise opens nothing. It opens only a file Claude really sent, that one file
and not its folder, and only for reading. A file on another computer (an address
that starts with two slashes) is not looked at.

If Claude Code refused to send a file, or it could not find it, no file is shown:
the step stays an ordinary line marked **failed**.

### Opening a link a session gives you

**Click a link in an answer and it opens in your normal web browser.** It never
opens inside switchboard.ai — the app doesn't turn into a web page, and you
don't lose the session you were reading. It works in a popped-out card too.
A middle-click (pressing the mouse wheel) opens it the same way. A right-click
opens nothing, and neither do the back and forward buttons on the side of some
mice.

Ordinary web links (`http`, `https` and `mailto` addresses) open straight away.
A link that runs a program, opens a file on your disk, or uses one of Windows'
risky built-in link types (such as `ms-msdt:` or `search-ms:`) does **nothing
at all** when clicked, and isn't painted as a link in the first place: it reads
as the plain words it always was. That's deliberate: the text of an answer is
written by whatever the session was reading, so a link in it is not
automatically something worth trusting.

**A link to another app asks first.** Agents often write links that open
another program, like `vscode://file/…` (open a file in VS Code),
`obsidian://open?…`, `jetbrains://…` or `slack://…`. The first time you click
one, switchboard.ai asks **"Open this link in another app?"** and shows you the
whole link, exactly as it will be opened (you can select it and copy it, and a
very long one scrolls inside its box). You then choose:

- **Open** opens it this once. The next link of that kind asks again.
- **Always open vscode links** (with that link's kind in the name) opens it and
  stops asking for that kind of link from now on.
- **Cancel** (or `Esc`, or clicking outside the box) does nothing.

Nothing opens without asking the first time. The kinds you chose **Always** for
are listed in **Settings ▸ General ▸ Links to other apps**, where you can remove
one to be asked again. This works in a popped-out card too, and for a link in a
plan you are asked to approve. The document viewer does not do this: a link to
another app inside a file you open there stays plain text.

**A web address written in code type is a link too.** When the AI tells you
where something is running, like `` `http://localhost:3000` ``, the address
keeps its code look but is underlined, and clicking it opens it in your normal
web browser, the same way as any other link. You can also reach it with the
`↑` and `↓` keys in the conversation and press `Enter` to open it. Only a code
span that is nothing but one `http://` or `https://` address counts:

- A command that contains an address, like `` `curl http://localhost:3000` ``,
  stays plain code.
- Anything inside a code block (the boxed kind with a **Copy** button) stays
  plain, so you can still select and copy it.
- If the code type ends in a full stop, comma or other sentence punctuation
  (`` `http://localhost:3000.` ``), it is left as plain code rather than
  guessing which address was meant. Put the punctuation outside the code type
  and it works.
- An address that could hide something (a `name@` part before the site, an
  invisible character, or letters from another alphabet in the site's name)
  is left as plain code too, so what you read is always exactly what opens.

The same works in the document viewer.

One other thing a link in an answer can't do, for the same reason: a link that
just points at a spot in a page (`#somewhere`) does nothing, because a
conversation isn't a document with places to jump to. A link to a **file** on
your computer is different, and has its own section, next.

### Opening a file the AI mentions

When the AI names a file or a folder in its answer, **you can click the name to
open it.** That works however it was written: in code type
(`` `.claude/work_files/plan.md` ``), in an ordinary sentence
(`see docs/notes.md.`), or as a link to a file. A path can start
from the session's own folder, which is how the AI usually writes them, or be a
full one like `C:\Projects\app\notes.md`.

**A line number on the end takes you to that line.** Write it the way most
tools do, `src/app.ts:42` (or `src/app.ts:42:7` with a column), or the way
Windows compilers print it in a build error, `C:\src\Program.cs(12,25)` or
`Program.cs(12)`. Clicking it opens the file in switchboard's own
[document viewer](15-document-viewer.md), with the cursor on that line (and
column, when one is given). So a build error the AI pastes, like
`Program.cs(12,25): error CS0103: …`, takes you straight to the broken line.
A few things to know:

- Only the path and its line number are the link; the `: error …` after it
  stays plain text.
- msbuild sometimes prints a range, `Program.cs(12,25,12,30)`. That opens where
  the range starts, line 12, column 25.
- This works for anything the viewer shows as text, scripts included (the
  viewer only shows them, it never runs them). A picture, a PDF, an Office file
  and the like open the usual way below, at the top.
- A name with brackets in it that is not a line number stays part of the name:
  `notes(1).txt`, or a folder called `Copy (2)`.

Without a line number, where it opens:

- **A Markdown file** (`.md`) opens in switchboard's own
  [document viewer](15-document-viewer.md), beside the session.
- **A folder** opens in File Explorer (Finder on a Mac).
- **Any other file** opens in the program your computer normally uses for it:
  a spreadsheet in Excel, a picture in your picture viewer, and so on.
- **A program or a script is never run.** Clicking a `.exe`, `.bat`, `.ps1`,
  `.cmd`, `.js`, `.msi`, a shortcut, or anything else that could run opens
  **the folder it is in**, with the file selected. There's no "run it anyway"
  button, on purpose: the AI may be repeating text from a web page or a file it
  read, and one click on that should never start a program. If you do want to
  run it, it's right there in the folder for you to double-click.

Only names that really exist are clickable, so a file the AI mentions but
hasn't written yet stays plain text (it becomes clickable a little later, once
the file is there). Only files inside the session's folder, or another place
you've opened in switchboard, can be opened this way; a path anywhere else, or
on another computer on the network, stays plain text. Paths inside a block of
code are left alone, so you can still select and copy them.

From the keyboard: walk to the name with `↑` and `↓` (see below) and press
`Enter`.

### Going to a session the AI mentions

When the AI names **another open session** in its answer, **you can click the
name to go to that session.** It's brought forward and focused, the same as
clicking it in the Sessions list, and if it lives in a popped-out window, that
window comes to the front. The name is linked when the AI writes it as
`@TradingApp`, as `"TradingApp" (session)` (the way your own mentions are sent),
or on its own in code type (`` `TradingApp` ``, spelled exactly as the session's
name). A small dot in the session's colour sits in front of the name, and
hovering it tells you the session's folder and what it's doing right now
(working, waiting for you, calm). A session that has stopped running is greyed
and says **exited**, and still takes you to its card. Only a name that matches
**exactly one** open session is linked: a name two sessions share, a session
that isn't open, the session you're reading, or a name in an ordinary sentence
stays plain text. It works in older replies too, after a restart, against the
sessions that are open now. From the keyboard, walk to it with `↑` and `↓` and
press `Enter`.

### …without the mouse

Every box, every **IN** / **OUT** section and every folded prompt can be opened
from the keyboard. `Tab` into the conversation, then `↑` and `↓` walk between
the things that open — and the Copy buttons on code — and `Enter` opens or
presses the one you're on. Full instructions:
[Reading the conversation with the keyboard](06-keyboard.md#reading-the-conversation-with-the-keyboard).

## When the Session tab has nothing in it

An empty Session tab is usually normal, so it tells you which kind of empty it
is rather than leaving you guessing:

- **"No conversation yet"** — the session is up and waiting. Claude Code
  doesn't start writing a conversation until you send your first prompt, so a
  card you've just opened sits here, however long you leave it. Nothing is
  wrong.
- **"Looking for this session's transcript…"** — you've sent something and
  switchboard is matching the conversation to this card. It normally passes in
  a moment.
- **"Couldn't find this session's transcript"** — shown in red, and the only
  one that means something is actually wrong. It tells you where it looked and
  what it found. **Your session is unaffected**, and you don't need to go
  anywhere to keep working: its replies come straight into this window
  ([Direct mode](12-direct-mode.md)) rather than being read out of that file,
  and the status on the card header tells you what it's doing. The missing file
  only costs you usage totals and picking the conversation back up next time you
  open switchboard.

  See [Troubleshooting](11-troubleshooting.md).

If you have two cards open on the *same folder*, expect the second one to spend
a little longer on "Looking for…" — switchboard waits until it can tell the two
conversations apart rather than guessing and showing you the wrong one.

## Leaving yourself a note

When you park a session to work on another one, you can stick a short note on
it saying where you left off: "Waiting on Tanner", "Need a PR review", "Need
more research". When you come back to the session, the note tells you at a
glance why you stopped.

- **To add a note,** click **📝** in the session's title bar, next to **🕘**.
  A strip of mint-green paper opens just above the prompt box, with the cursor
  in it. Type your note and press **Enter**, or click **Save** at the
  right-hand end of the row under the box.
- **Quick picks** under the box fill in a common start for you: **Waiting
  on…**, **Need a PR review**, **Need more research** and **Blocked:**. Click
  one, finish the sentence if it needs it, and press **Enter** (or click
  **Save**).
- **To change the note,** click its words, or click **📝** again. **Enter**
  or **Save** saves your change. **Esc** or **Cancel** (beside **Save**) puts
  the note back the way it was.
- **To remove the note,** click **×** at its right-hand end. It is deleted,
  not hidden. Saving the note with nothing in it deletes it too.

Each session has one note. Writing a new one replaces the old one. The note
shows who wrote it and when ("You · Today 2:18 PM").

The note is yours. It is **never sent to Claude** and is not part of the
conversation, so it costs nothing and Claude does not see it. A note you wrote
stays until you remove it: through any number of prompts, when you quit and
reopen switchboard, and when the session is resumed. (A note *Claude* wrote is
different: it goes when you send your next prompt. See
[Notes Claude writes](#notes-claude-writes).) Adding or changing a note never
sets off a notification.

Notes are capped at 200 characters and are always one line of plain text.

### Where the note sits

You choose where every session shows its note, in **Settings ▸ Appearance ▸
Session notes** (press **`Ctrl+,`**). All sessions move their notes the moment
you pick.

- **Above the prompt** (the default): a strip just above the prompt box, where
  your eyes land when you come back to type. It shows on the **Session** tab.
- **Under the title bar:** one line across the top of the session, on every
  tab. A long note is cut short with "…"; hover over it to read the whole
  note, or click it to edit.
- **Corner sticky:** a small note taped to the top-right corner of the
  conversation, slightly tilted. It covers a corner of the text, so it is kept
  small. It shows on the **Session** tab.
- **Chip in the title bar:** the note shrinks to a small mint chip beside
  **📝**. Click the chip to read the whole note in a small pop-up, where you
  can change it or delete it. **Esc**, or a click anywhere else, closes the
  pop-up. This takes no room at all, but it is the easiest to miss.

### In the sessions list

A session with a note shows a small mint square on its row in the sessions
list. Hover over the square to read the note. A screen reader reads the note
as part of the row's name.

### Notes Claude writes

Claude can leave the note too: "Blocked: need your call on the retry limit",
or "Done; ready for review". A note Claude wrote has a **blue edge** down its
left side and says **✦ Claude** instead of **You**. In the sessions list, its
mint square gets a blue ring, and hovering it reads "Note from the AI: …".

- **Let Claude write it.** When you open the note editor (**📝**), the button
  **✦ Let Claude write it** asks the session's Claude to set the note to what
  it is waiting on. It does this by sending the session one short prompt, so
  you will see that request, and Claude's reply, in the conversation. A moment
  later the note appears.
- **If Claude is busy,** switchboard asks before sending: the request waits
  until Claude finishes what it is doing. Say no and nothing is sent.
- **You can also just ask.** Type something like "leave a note on this session
  saying what you need from me", and Claude sets it.
- **There is still one note per session.** Whoever writes last wins: a note
  Claude writes replaces yours, and when you edit Claude's note, it becomes
  yours. Claude is told not to overwrite your note unless you ask it to.
- **Claude's note lasts until your next prompt.** The moment you send the
  session a prompt (press **Enter**, or click the send arrow, or type into the
  terminal of a session that runs in one), a note Claude wrote goes away,
  because it described the work you have just moved on from. A prompt sent to
  the session by another session counts too. **Your own notes stay** until you
  remove them, and so does a note of Claude's that you edited, because editing
  makes it yours. To keep what Claude wrote, click it and save it (you can
  leave the words as they are); it becomes yours and stays.
- **Sessions that report their status.** The PM of a project and its worker
  sessions, for example, often use the note to say what
  they are on, such as "Working on issue 1234". That note goes with each new
  prompt and Claude writes it again as it works. This is on purpose: what you
  see is always about the current piece of work, not the last one.

Claude can only ever write the note on its *own* session, never on another
one. What Claude writes is shown as plain text, capped at 200 characters, and
setting it never sets off a notification. The note is still never read back to
Claude.

If a session's AI cannot reach switchboard's tools, the button says so and
you can type the note yourself.

### A note for a session you left idle

When a session has sat untouched for an hour and has no note, switchboard has
Claude write one for you: one line saying where the work was left off, such as
"Login page built; waiting on you to decide whether to add tests." When you
come back to a session you parked yesterday, the card already says what it was
doing.

- **It only fills an empty card.** If the session already has a note (yours or
  Claude's) or a waiting note, nothing is written, and a note is never written
  over.
- **It is marked as automatic.** Under the note it says
  **✦ Claude · auto, after 1 h idle** instead of a time. You edit it or delete it
  with **×** like any other note; once you edit it, it is yours.
- **It goes when you pick the session back up.** Like any note Claude wrote, it
  goes away when you send the session its next prompt. Edit it first if you
  want to keep it.
- **Once per idle spell.** After a note has been written (or one was already
  there), switchboard does not write again until the session has been used and
  gone quiet again. So if you delete the note, it does not come straight back.
- **Every session in your Sessions list counts**, running or not: one that is
  suspended, not started yet, or ended but still listed gets a note too, timed
  from the last time its conversation changed. A session that is working, or
  waiting on an answer or an approval from you, is not idle.
- **The conversation is not touched.** Claude does not get a prompt in the
  session. Instead switchboard makes a short separate request on a small, fast
  model, showing it the last few prompts and replies, and keeps the one line it
  answers. That request cannot use any tools, is not saved in History, and its
  cost is counted in the usage total at the bottom of the window.
- **It is quiet.** Writing the note sets off no notification, sound or toast.
  If the request fails, there is simply no note.

It is on, at 60 minutes, until you change it under **Settings ▸ Appearance ▸
Notes for idle sessions** (press **`Ctrl+,`**): untick it to turn it off, or
type a different number of minutes. It works whether or not waiting notes are
on.

### Waiting notes: Claude says what it needs

Turn on **Settings ▸ Appearance ▸ Waiting notes ▸ The AI leaves a note when it
is waiting on you** (press **`Ctrl+,`**). From then on, when Claude stops
because it needs something from you (an answer, a decision, a review, an
approval), it leaves a short **yellow** note on the session saying what it needs
and, briefly, what is done. For example: "Need your call: keep the v1 API or
break it? Tests pass." When you come back to a parked session, you can see at a
glance what Claude needs from you.

- **It is a separate note from your sticky note.** A session can show both: the
  yellow waiting note and your mint sticky note. Each goes in the place you
  picked under **Where the note sits**. With the chip in the title bar, the
  waiting note gets its own yellow chip.
- **It goes away by itself** as soon as you give Claude what it asked for:
  - when you send the session its next prompt;
  - when you answer a question Claude asked in the middle of its work (the
    question panel), or press **Allow** or **Deny** on an approval. The note
    goes the moment you answer, while Claude carries on;
  - when Claude finishes the piece of work, if the note was left before an
    answer you gave in that same piece of work. That note was about something
    you have already answered.

  A note Claude leaves as the very last thing before it stops is the real
  "I need you" note: it stays until you send the next prompt. You can also
  dismiss any waiting note yourself with **×**.
- **You cannot edit it.** It is Claude's own word on what it needs. If you want
  to keep something, write your own sticky note.
- **In the sessions list,** a session with a waiting note shows a small yellow
  square. Hover over it to read "Waiting on you: …".
- **Yellow means a session needs you,** which is why this note is yellow and
  your own note is not.

Turning the setting on or off takes effect from the next prompt you send. It
asks Claude to do a little extra at the end of a turn where it needs you, and
it is off until you turn it on. Like the sticky note, a waiting note is never
read back to Claude and never sets off a notification.

### The background note: what is still running

Sometimes Claude starts something that keeps going after it has finished
talking: a long build, a command it runs in the background, a pipeline it
polls until it is done, or a helper it sent off to work on its own. While
that is running, the session shows a **blue** note saying what is running and
how long it has been going, for example *"Running in the background: Poll
pipeline 1234 until it finishes (12 min)"*. Up to three jobs are named, then
"+2 more".

- **It is automatic, and always on.** The words are Claude Code's own name for
  the job, so nothing extra is asked of Claude and nothing is sent.
- **It goes away by itself** the moment nothing is running any more. There is
  nothing to dismiss.
- **It is blue, not yellow,** because nothing here needs you: the job carries
  on by itself, and when it ends Claude picks up again on its own.
- It sits with the other notes, in the place you picked under **Where the note
  sits**. With the chip in the title bar it is a small blue chip; rest the
  pointer on it to see every job.
- The session's word says **background** while this is so (see
  [What the status words mean](02-sessions.md#status-at-a-glance)).

One kind of waiting cannot be shown this way: a scheduled wake-up (Claude
saying "check again in ten minutes"). Claude Code says nothing while one is
pending, so switchboard has nothing to show, and the session reads **waiting
for you**. If Claude left a waiting note, that is where it says so.

### Changing the notes' colours

**Settings ▸ Appearance ▸ Note colours** has a colour for each kind of note:
**Waiting note** (yellow to start with) and **Session note** (mint green).
Click a colour and pick another; every note on every session changes at once,
in the sessions list too, and in a popped-out window. The words on a note are
always made dark or light to stay easy to read on the colour you picked, and
**Sample note** beside each one shows how it will look.

A waiting note keeps its yellow line along the bottom whatever colour you give
it, so it still says a session needs you. **Reset to default** puts a note
back to its first colour.

## Talking to the session

![The prompt box with a request typed in, and the row of chips under it](img/prompt-box.png)

*The prompt box and the chips under it.*

The box at the bottom sends straight to the real Claude Code session. Until you
type, it says which session that is: **Message Switchboard.ai - for tickets…**.
A very long name is cut short with an `…`. A screen reader hears the whole
name, then the keys below.

- **Enter** sends. **Shift+Enter** starts a new line, and in a list it starts
  the next item (below). Only a fresh press of
  Enter sends: holding the key down, or an Enter still held from a button you
  pressed a moment before, does not.
- **Lists type themselves.** Start a line with `1. ` or `- ` (also `* `, `+ `
  or `1) `) and you are in a list:
  - **Enter** adds the next item (`2. `, `3. ` …, or another `- `) instead of
    sending. **Enter on an empty item** ends the list, and the Enter after
    that sends as usual. Enter anywhere outside a list still sends.
  - **Shift+Enter** adds the next item too, so you can answer questions one by
    one: type `1. `, your answer, **Shift+Enter**, and `2. ` is there for the
    next answer. It also counts on from a number alone on its line: `1` gives
    `2`, and `1.` gives `2. `. A longer number with no `.` or `)`, such as
    `2141` or `2026`, is just a number. If you leave the number it added empty,
    **Shift+Enter** again takes that number away and leaves a blank line. On an
    empty number you typed yourself it counts on instead.
  - **Shift+Enter keeps your numbers.** It counts on from the line you are on,
    so if you skip two questions and make a line `4. `, the next one is `5. `.
    Lines above never change. Below, only the numbers that would now be there
    twice move up, also those under a plain line in the middle of the list.
    Code and other lists further down stay as they are.
    (**Enter** puts the whole list in order from its first number.)
  - For a second line inside one answer, press **Shift+Enter** and take the new
    number away with **Backspace**. The numbers below close the gap: those the app
    gave go down by one, so `1. 2. 3. 4.` without its 3 is `1. 2. 3.` again, with a
    plain line in the middle. Numbers of yours that moved up to make room go back
    towards what you typed. A number that stands as you typed it stays, and so do
    the ones that count on from it, until **Tab** or **Enter** puts the list in
    order: then its numbers are the app's. **Ctrl+Z** takes all the new numbers back in one
    step, and pressing it again brings back what you erased. (Typing the number in
    again by hand moves nothing below.)
  - A number followed by words is not a list without its `.` or `)`: after
    `3 files are broken`, Shift+Enter is a plain new line. So it is anywhere
    outside a list, and inside a fenced block of code.
  - **Tab** moves an item in under the one above it; **Shift+Tab** moves it
    back out. Outside a list, Tab does what it always did, and so does Tab on
    a list's first item (there is nothing above it to go under) and Shift+Tab
    on an item that is already at the left edge.
  - **A list that is in order stays in order** (`1. `, `2. `, `3. `): add an item
    in the middle, delete one, or move one in or out, and the numbers below it
    follow. It makes no difference who added the item, or with which key, or
    whether the first number has words behind it yet. A list inside another list
    counts from 1. If you type another first number yourself (say `5.`), the rest
    count on from there the next time you press **Enter** in that list.
  - **In a list with numbers you chose, a delete changes none of yours.** That is a
    list that skips or repeats a number (`1. `, then `4. `), or has numbers with
    no `.` or `)`. Add items there with **Shift+Enter** and delete them again, and
    your numbers are what they were. That stays so when you pick a name from the
    `@` list, look at another tab or restart in between, for as long as the prompt
    itself is kept ([A long paste folds into a chip](#a-long-paste-folds-into-a-chip)
    says up to what size). Fill the gap yourself,
    and it is a list in order again. Deleting the line between two lists changes
    no number either.
  - **Ctrl+Enter** sends from anywhere, inside a list too.
- **Ctrl+B** puts `**` around the selected words (bold) and **Ctrl+I** puts `*`
  around them (italic); on a Mac, **Cmd+B** and **Cmd+I**. Press it again on
  the same words to take the stars off. With nothing selected you get a pair
  of stars with the cursor between them.
- Every one of these is a normal edit: **Ctrl+Z** takes it back. What is sent
  is the plain text you see in the box, stars and numbers included; Claude
  reads it as Markdown. To turn all of it off, untick **Settings ▸ Sessions ▸
  Lists and bold in the prompt box**. Shift+Enter is then a plain new line
  everywhere.
- The box grows to fit what you have written — including long text that wraps
  onto several lines by itself, so a pasted paragraph is never half-hidden. It
  stops growing at twelve lines and scrolls inside itself after that, and it
  shrinks back down as you delete.
- **In a short pane it stops sooner, on purpose.** The box never takes the last
  of the conversation above it, so in a small pop-out or a four-way split it
  caps below twelve lines and scrolls instead — and it gives room back the
  moment something else needs the space, such as a permission bar arriving.
  Make the pane taller and the box grows again. If the pane is too short for
  all of it, the conversation is what yields: the box keeps a line to type in
  and any buttons waiting for an answer stay on screen.
- While the AI is working, the send button becomes a **■ stop** button, which
  interrupts the current turn. Hover it and it names the session's AI —
  **Stop Claude Code**, **Stop Codex**. It is also there while an approval or a
  question is waiting for you: pressing it then stops the turn and closes the
  bar without answering it.
- **A stopped turn says who stopped it.** Where the turn ended, the
  conversation shows one small grey line, and the status at the top of the card
  says the same thing instead of "waiting for you":
  - **Stopped by you** — you pressed **■ stop** (or stopped it some other way
    yourself, such as from your phone).
  - **Stopped by another session** — another session's Claude stopped it.
    Claude Code does not say which session, so neither can the line.
  - **Stopped by Claude Code** — Claude Code stopped it by itself, for example
    a hook, a plugin or a permission check.

  A turn that simply finished shows nothing new. "Stopped by you" works with
  every version of Claude Code; the other two need Claude Code 2.1.335 or later
  (older versions never say who stopped a turn, so nothing is shown). A
  session you start in the first moment after switchboard opens gets them
  too, as long as Claude Code has not been updated since the last time
  switchboard ran. The line is not kept when the app restarts. The card's
  status goes back to normal as soon as the session starts its next turn.

  If Claude Code or another session stops a turn and a message you had queued
  runs and finishes in an instant (a quick local command, say), the stop may
  show no line at all. That is on purpose: the alternative was putting
  "Stopped by" on the quick turn, which was not stopped.
- **When Claude Code reopened a conversation without its earlier messages, the
  conversation says so.** Sometimes Claude Code cannot load the start of a
  conversation it is picking back up, for example when part of its saved file
  is missing or damaged. It then tells you, after the first message you send, and the
  conversation shows its words as one calm line with a grey bar at its edge:
  *"Messages in this session from before … weren't loaded. Claude won't see
  them, so repeat anything it still needs."* The AI really is working without
  that part of the conversation, even though you may still see it on screen.
  Tell it again anything it still needs. Switchboard does not try to repair
  the conversation; it only shows what Claude Code said. The line shows at
  every detail setting, and it is not kept when the app restarts. You cannot
  make it appear on purpose.

  Claude Code 2.1.332 also warns its own editor and desktop apps when part of
  a conversation **could not be saved**. It sends that warning only to those
  apps, not to Switchboard, so Switchboard cannot show it.
- **When Claude Code stops a turn because compaction keeps refilling, the
  conversation says so in the same calm line.** Claude Code compacts a
  conversation by itself when it gets too long. If the conversation fills up
  again straight after each compaction, three times in a row, Claude Code stops
  the turn and says why: *"Autocompact is thrashing: the context refilled to the
  limit within 3 turns of the previous compact, 3 times in a row. A file being
  read or a tool output is likely too large for the context window. Try reading
  in smaller chunks, or use /clear to start fresh."* Those are Claude Code's
  words, word for word, and the line has the grey bar at its edge so you can
  tell it apart from the AI's own replies. (Earlier versions showed the same
  sentence as if the AI had written it.) What to do is in the sentence: ask
  for smaller pieces, or start fresh with `/clear`. The line shows at every
  detail setting, and it is still there after a restart. Switchboard changes
  nothing about the conversation; it only shows what Claude Code said. If a
  future Claude Code says it differently, Switchboard shows its new words
  instead.

  *Not yet:* the session's card and the context meter do not mark this. Only
  the conversation does.
- Typing `/` at the start of a line opens command autocomplete — see
  [Slash commands](05-slash-commands.md).
- Typing **`@`** opens a list of your other open sessions, anywhere in your
  message — "take `@TradingApp`'s fix and apply it here". Each row shows the
  session's name, its folder and its colour, and a session whose process has
  ended is marked **exited** (you can still refer to it). Keep typing to narrow
  the list. **Tab** (or a click) always puts `@SessionName` into your message.
  **Enter** does too when the name *starts* with what you typed, or when you've
  moved to a row with the arrow keys — but if you've typed the whole name,
  Enter sends, and if what you typed only appears somewhere *inside* a name,
  Enter sends your text exactly as written rather than swapping in a name you
  didn't pick. **Esc** closes the list for that `@` until you start a new one.
  The session you're typing in isn't listed. The list only opens while you're
  typing at the end of the `@`-word, so clicking into a name you already wrote
  and pressing Enter just sends. An `@` inside ordinary text, like an email
  address, opens nothing and stays exactly as you typed it.
- **A mention brings a brief on that session with it.** When you send
  "take `@TradingApp`'s fix and apply it here", switchboard.ai puts a short
  brief on TradingApp in front of your message, marked as coming from
  TradingApp. In what's sent, your `@TradingApp` becomes
  `"TradingApp" (session)` — the rest of your words are unchanged. (Claude would
  otherwise read `@TradingApp` as a *file* called TradingApp.) You'll see all of
  it in your turn in the conversation, so nothing is added behind your back.
  If you mention several sessions at once and the total is too long, the ones
  you mentioned first come along and a line in your message says which were
  left out.

  The brief is put together by the app — no AI writes it — and it has four
  parts, in this order:

  1. **The facts.** Which session, which folder, whether it is working, waiting
     on you, idle, or has stopped running; which git branch its folder is on and
     how many files have uncommitted changes. **If that session works in the
     same folder as the one you are typing in, the brief says so in bold**,
     because two sessions in one folder share one set of files and one branch.
     It says the same when the two folders are different but belong to one git
     checkout — one session at the top of a project and another in a subfolder
     of it, for instance — since those share a branch and each other's
     uncommitted changes just as much. Two separate git worktrees of one
     project do not share files, and get no warning.
  2. **What it was asked to do** — its first prompt, what you asked for along
     the way, its to-do list, and the files it read and changed.
  3. **The recent conversation** — what you typed and what it replied, in full,
     with each tool it ran shown as a single line rather than everything the
     tool printed. That leaves room for many more turns of actual conversation.
  4. **How to get more.** The receiving session is told it can ask switchboard
     for the other session's full output or its uncommitted changes, so it
     fetches detail when it needs it instead of being handed everything.

  Only the recent end of a long conversation comes along, and the brief says
  when older turns were left out.

  **Or ask that session to write the handoff itself.** As soon as your message
  names another session, a small switch appears under the prompt box: **Ask
  TradingApp to write the handoff**. It is off unless you turn it on, and it is
  for that one message.

  With it on, pressing Enter does not send straight away. TradingApp is asked,
  in its own conversation, to sum up where it is for a colleague — what it was
  asked, what is done and what is not, what it decided and why, which files and
  branches matter, and what it would do next. The line under the box says
  **Waiting for TradingApp to write its handoff…** and when the answer arrives
  your message goes, with that summary at the top of the brief. Everything
  else in the brief is still there underneath it.

  What that costs, so you can decide when it is worth it:

  - **It uses a turn in the other session.** You will see the request and the
    reply in TradingApp's own conversation, marked `[switchboard: handoff
    request]`.
  - **You wait** — usually well under a minute. **Cancel** stops the wait; your
    message is then *not* sent and stays in the box, and TradingApp finishes
    writing anyway.
  - **An AI wrote that part.** The rest of the brief is facts the app can vouch
    for; the handoff is the other session's own account, and the brief tells
    the session receiving it to check what matters before leaning on it.

  **A session that is busy is never interrupted.** If TradingApp is working, or
  waiting on an answer from you, it is not asked: your message goes at once
  with the ordinary brief, and the line under the box says so. The same happens
  if it is not running, takes longer than a minute and a half, or stops to ask
  a question instead of writing — in every case you get the brief you would
  have had with the switch off, and a sentence saying why.

  If your message names several sessions, the switch asks all of them, side by
  side.
  - **It arrives folded up, and the name is a link.** In the conversation, your
    message reads the way you typed it, with **TradingApp shown as a small chip**
    in its colour. Click the chip (or reach it with the arrow keys and press
    **Enter**) to go to TradingApp — if it is in a popped-out window, that
    window comes to the front. If TradingApp has stopped running but its card is
    still open, the chip is greyed and says **exited**, and still takes you
    there. If its card has been closed, the chip is plain and does nothing.
    Hover the chip to see what was actually sent in its place
    (`"TradingApp" (session)`). **Ctrl+F** highlights words in a message like
    this the same as in any other, the name on the chip included, and a
    highlighted chip still takes you to the session. Whether a long message
    folds to its first line is judged on what you see, the bare name, not on
    the longer text that was sent.

    Under your message, the brief sits folded in a single **Brief on
    TradingApp** row — click it (or press Enter on it) to read the whole thing,
    click again to fold it away. **Ctrl+F** still finds words inside a folded
    brief and opens it for you. Nothing about what was sent changes; this is
    only how it is shown.

    Only a brief switchboard.ai added gets the chip and the fold: if you paste
    or type something that merely looks like one, it stays on screen exactly as
    you sent it. This lasts for as long as the app is running — quit and reopen,
    resume the session, or look at it in History, and older messages like this
    show in full again, exactly as they were sent.
  - **Anything that looks like a file name in the other session's text is
    defused.** Claude reads `@`-words in a message as files to open, and it would
    look for them in *your* folder — so a stray `@types/node` in somebody else's
    conversation could have attached a file, or listed a whole directory, in your
    session. Those are marked with a `\` so they read as words instead. Nothing
    is removed, and nothing you typed yourself is touched. The same goes for a
    message another session sends you and for a dragged context chip.
  - An `@` that doesn't match an open session, an email address, an `@` inside
    `` `code` `` or a code block, or the session you're typing in, is sent
    exactly as you typed it.
  - If two open sessions have the **same name**, nothing is sent: a note under
    the box lists both, with their folders, and your message stays in the box.
    Rename one, or use the session's id in place of the name.
  - If the lookup itself fails, your message is still sent as you typed it, and
    a note under the box says the other session's work didn't go with it.

Under the box is a row showing this session's **autonomy mode** (click it to
pick from a list — see
[Autonomy modes](04-approvals-and-autonomy.md#autonomy-modes)) and the **model** it's running — click that to switch it, or see
[Choosing a model](18-model.md). Next to the model is **effort**, which sets
[how hard the model thinks](18-model.md#how-hard-the-model-thinks). Beside
them are **Compact** and **Clear**,
which summarize or restart this session's conversation — Clear asks you to
confirm first, right there in the row. Both are also in the card's **⋯** menu
under their full names; see
[Clearing and compacting](05-slash-commands.md#clearing-and-compacting).

At the right-hand end of the same row is the **context meter**: how full this
session's memory of the conversation is, from 0 to 100%. See
[The context meter](#the-context-meter) below. Just left of it is
**Phrases**, which sends a saved line such as "continue" in one click; see
[Quick phrases](#quick-phrases) below.

The controls in this row are buttons and look like it: each one sits in its own small
filled box with a visible edge, they are all written in the same colour, and
hovering over one lights it up. When a button can't be used — while a session
is still starting, has ended, or is busy with the thing you just asked for —
it fades and stops responding, and hovering it tells you why.

**A prompt you haven't sent yet is kept.** Start writing, then switch that card
to the Changes tab and back, pop it out into its own window, dock it back, or
quit switchboard entirely — the words are still in the box when you return to
it. Each session keeps its own; sending clears it. If you empty the box, nothing
is kept, and a draft is forgotten when you close the session for good. A session
you left suspended gets its draft back when it resumes.

### The suggested next prompt

After a reply, a Claude Code session may guess what you will ask next — "run
the tests", say, after it has written some code. While the box is empty, that
guess shows **dimmed and in italics** where **Message …** usually is. It is
only a suggestion: nothing is sent unless you take it and send it yourself.

- **Tab** or **→** puts it in the box, with the cursor at the end, so you can
  change it before you press Enter.
- **Typing anything else** replaces it. It does not come back if you then empty
  the box.
- **Esc** dismisses it.
- **Enter on the empty box sends nothing**, as before. A suggestion never goes
  by accident.
- Tab is only taken while a suggestion is showing. With none, Tab moves on to
  the next control as usual, and **Shift+Tab** always goes back. The `/` and
  `@` lists keep their own Tab, because they only open once you have typed.
- It goes away when you send, when the session starts working, and when it
  restarts. Each session has its own; one session's guess never shows in
  another session's box.
- A screen reader hears the suggestion, and the keys, when you reach the box.

Claude Code does not suggest something after every reply. It skips the first
reply of a conversation, and other times when it has nothing useful to say.
Codex sessions and other AIs show no suggestions.

**Each suggestion costs a little of your plan.** Claude Code makes one extra,
short request to Claude to write it, counted like any other. It skips that on
its own when you are close to your limit. To switch suggestions off, see
[Suggest my next prompt](10-settings.md#suggest-my-next-prompt).

**Files you attached are kept too, with one limit.** Any chips above the box
come back with the words for as long as switchboard.ai is running — moving
between tabs, popping the card out, docking it back. They do **not** survive
quitting the app, because their contents are never written to disk (see
[Attaching files](#attaching-files-paste-a-picture-or-drag-anything-in) below).
If you quit with files attached, the next launch gives you your words back and a
line under the box naming the files it could not restore, so you can attach them
again. It never empties itself quietly.

### A long paste folds into a chip

Paste something long, such as a log, a stack trace or a whole file, and it does
not fill the box. It shows as a short chip in its place, such as
`[Pasted text #1 · 240 lines]`, so the words you typed before and after it stay
in view and you can keep editing them. Under the box, each folded paste has a
chip of its own with two buttons:

- **Expand** puts the full text back in the box, where the chip was, so you
  can read or edit it.
- **✕** removes the paste.

**The full text is still sent, word for word.** Claude gets exactly what it
would have got if the paste had never folded, in the same place among your
words. Folding only changes what you see.

The chip in the box behaves as one piece. Clicking inside it puts the cursor
just after it, Backspace or Delete next to it removes all of it, and Ctrl+Z
brings it back.
Copying or cutting a part of the box that holds a chip puts the full text on
the clipboard. Several pastes in one prompt get chips numbered #1, #2 and so on.
A folded paste is kept with the rest of your unsent prompt, so switching tabs,
popping the card out or restarting the app keeps it. A very large unsent prompt
(over about 100,000 characters in all) is not saved across a restart, but it
does survive tab switches and pop-outs.

**In the conversation**, the prompt you sent shows the same chip,
`[Pasted text · 240 lines]`, between the words you typed. Click it to open the
full text right there, and click again to fold it. You can select and copy the
opened text. This still works after you reload the window or come back to the
conversation later, because switchboard.ai recognises the paste from its text.
"Use again" in [prompt history](#going-back-to-a-prompt-you-sent) puts a
prompt back in the box with its pastes folded the same way.

How long a paste has to be before it folds, or whether it folds at all, is set
in [Settings → Sessions → Fold long pastes](10-settings.md#fold-long-pastes).
A shorter paste goes in as normal text.

### Right-click menus

**Right-click in the prompt box** for **Cut**, **Copy**, **Paste** and **Select
All**. Items that would do nothing are greyed out — Cut and Copy with nothing
selected, Paste with an empty clipboard. Pasting from the menu is the same as
pressing Ctrl+V, pictures included: a screenshot pasted this way becomes the
same chip described below.

**Right-click text you've selected in the conversation** — or in a document —
for **Copy**. There is no Cut or Paste there: it isn't text you can edit.

The menus work in popped-out session windows too.

### Attaching files: paste a picture, or drag anything in

Two ways to send Claude a file along with your question.

**Paste a picture.** Copy an image — a screenshot, something from Paint, a
diagram from a web page — and press **Ctrl+V** in the prompt box.

**Drag files in.** Drag one or more files from Explorer (or Finder) onto the
prompt box. A dashed outline appears saying *"Drop files to attach them to your
prompt"*; let go and they attach. Files in switchboard's own
[Explorer](21-files.md#giving-a-file-to-a-session) can be dragged in the same way.

Either way, a small chip appears above the box with the file's name and size —
and, for a picture, a thumbnail of it. Type your question next to it and press
Enter.

**Afterwards, the conversation remembers.** The chips clear the moment you send
— so the prompt in your session picks up a small line saying what rode with it:
*1 image attached*, or *2 images and 1 file attached*. Scrolling back a week
later, that line is what tells you Claude's reply was about a screenshot you can
no longer see. A picture sent with **nothing typed** gets an entry of its own,
rather than the reply appearing out of nowhere. The count comes from the message
that actually went to Claude, so it is never a guess. File names are not shown.
A picture you attached is also shown as a small thumbnail under that line (see
[Pictures a tool returned, and pictures you attached](#pictures-a-tool-returned-and-pictures-you-attached));
other files are only counted.

#### What happens to each kind of file

Claude reads different files in different ways, and switchboard.ai sends each
one in the form Claude understands best:

| You attached | What Claude gets |
|---|---|
| A picture — PNG, JPEG, GIF or WebP | The image itself. Claude looks at it. |
| Text and source files — `.md`, `.txt`, `.ts`, `.py`, `.json`, `.log`, `.csv`, `LICENSE`, `Makefile`, `.gitignore` and a hundred-odd others | The **contents of the file**, exactly as written, labelled with its name. Claude reads it like a document, not like a path it has to go and open. |
| A PDF | The whole document. Claude reads it. |
| An SVG | Its source code, which Claude reads better than a picture of it. |

The full list of file types is the same one the official Claude Code extension
for VS Code uses, so anything that works there works here.

Nothing is uploaded anywhere and no copy is left on disk — the file's contents
travel with your prompt and nowhere else. (The one exception is a picture you
choose to open at full size from the conversation afterwards: that writes a
temporary copy, removed when the app next starts or quits.) That is a deliberate choice and it has
one visible consequence: **attached files do not survive quitting the app.** An
unsent prompt's words are saved (they are small, and retyping them is the
expensive part); a screenshot's pixels are not, because saving them would mean
leaving a copy of whatever you pasted sitting in switchboard.ai's own folder
until something got round to deleting it. Within a single run the chips are kept
through everything — tab switches, pop-outs, docking back. Across a restart they
are not, and the composer tells you which ones it lost:

> Not restored: diagram.png, server.log. Your typed prompt is kept when
> switchboard.ai restarts; attached files are not, because no copy of them is
> ever left on disk. Attach them again.

#### The rules

- **The ✕ on the chip removes it** before you send. Nothing is sent until you
  press Enter.
- You can attach **up to eight files** to one prompt, mixing kinds freely — a
  screenshot and two source files in the same question is fine.
- **They stay in the order you gave them**, so "compare the first with the
  second" means what it says.
- **A file on its own is a valid prompt** — the send button lights up even with
  nothing typed.
- **If your clipboard has text *and* a picture** — copying a range of
  spreadsheet cells does this — you get both: the text lands in the box and the
  picture attaches beside it.
- **Pasting ordinary text is exactly as it always was.** Nothing about this
  changes it.
- **Dragging files anywhere else in the window is unchanged.** Dropping a
  *folder* on the app still opens it as a new session; only a drop that lands
  on the prompt box itself becomes an attachment.
- **The name on the chip is the name Claude is told.** A file's name can carry
  invisible characters that make it read differently from how it is spelled
  (a file that looks like `invoiceexe.pdf` and is really a `.exe`). Those
  characters are taken out when you attach the file, so the chip shows the
  name as it is really spelled, and that is the name sent with it. The file
  itself is not touched.

#### When it can't

It tells you, under the box, rather than failing quietly:

| What you did | What you'll see under the box |
|---|---|
| Attached a very large file | "That file is too big to send" — about 3.8 MB for a picture or PDF, 5 MB for a text file |
| Attached more than eight | "You can attach up to 8 files to one prompt" |
| Attached a type Claude can't read — a video, an `.exe`, a `.zip` | It names what does work, and tells you to put the file's full path in the prompt instead, which Claude can then open itself |
| Dropped a **folder** on the prompt box | "Folders cannot be attached to a prompt." Drop it outside the prompt box to open it as a session, or drop the files inside it |
| Attached an empty file | It says there is nothing to send |
| Quit with files attached | "Not restored: …", naming them. Your typed words are still there; attach the files again |
| Typed or pasted more than a million characters | "That prompt is too long to send", with the two numbers. Nothing is sent, cut or cleared. Save the long part as a text file and attach it: Claude reads an attached file whole |

If a prompt with an attachment can't be sent — the session stopped, say —
**nothing is cleared**. Your words and your files stay right where they are, and
a line under the box tells you it didn't go.

## How much detail you see

Three settings, top of the Session tab:

| Setting | Shows |
|---|---|
| **quiet** | Just your prompts and Claude's replies |
| **normal** | Prose plus tool activity — the default |
| **firehose** | Everything, including thinking and sub-agent chatter |

Switch any time; it applies instantly and is remembered per session.

Note that **searching ignores this setting** — `Ctrl+F` looks at everything,
including the tool output **quiet** is hiding and the thinking **normal**
hides, and jumping to a match unfolds it. See
[Finding something in a session](16-find.md).

## When a session sends out helpers

Claude can hand a piece of work to a **helper** (Claude calls it a subagent),
which goes off, does one job, and reports back. A session often runs several at once.

Their work appears in the conversation indented behind a dashed line, and each
stretch of it opens with a small grey caption saying which helper is talking:

> Helper · code-reviewer

That caption is the thing to look for when two helpers are working at the same
time. Their replies arrive mixed together, in whatever order they finish, so
without it you'd be reading two conversations as one. Every time the speaker
changes, a new caption appears — including when a helper you saw earlier comes
back.

If two helpers are doing the **same kind of job**, they'll have the same name.
Then the caption adds a short code so you can still tell them apart:

> Helper · deep-research-specialist · aaaaaa

The code is just an identifier; it means nothing on its own, and it only shows
up when there's an actual clash.

A conversation recorded by an older version of Claude Code may show the indented
work with a plain **Helper** caption and no name. There is nothing wrong; that
recording simply doesn't say who was speaking.

**This was missing for a while, and it is back.** For about a month — between
switchboard changing how it reads a conversation and this being noticed — a
session that handed work to helpers showed a quiet gap where their part should
have been, and then carried on with the main reply. Nothing was lost while it was
gone: Claude Code recorded all of it, and it is those recordings the captions are
read from again now.

**Reopening a session brings its helpers back too**, which it never used to.
One thing to expect there: their work appears at the **end** of the restored
conversation rather than back at the moment it happened. The recordings are read
in a different order from the main conversation, and putting them back in place
would mean re-numbering everything already on screen. The captions still say
which helper is which, and anything that happens from then on is in order.

Set the detail level to **quiet** if you'd rather not see helper chatter at
all — it hides their work along with the captions.

## When a background job reports back

Claude can start work that carries on in the background — watching a build,
running a long command, keeping an eye on something. When that work produces a
result or finishes, Claude Code has to hand it back, and the way it does that
looks, underneath, exactly like somebody typing a message.

You'll see those as their own compact row:

> ▸ **Background task**  Monitor event: "CI on PR 53"  · event

Click it to see everything the job actually reported — the full text, the job's
id, and the file its output was written to.

The row also carries a word on the right saying how it went: **completed**,
**failed**, **stopped**, or **event** when the job is reporting something that
happened rather than ending. **failed** and **killed** are shown in red.

**Why this has its own row.** These are not messages from you, and until now
they looked like they were: each one arrived under the line that marks your
prompts, in the box your own prompts use, showing the raw code the job sent. That
made a long session hard to read back — the turn markers you scan for were
landing on things you never said.

Two things follow from that:

- **quiet** hides these, the same way it hides tool activity. They're a record
  of something the session did, not part of the conversation.
- `Ctrl+F` still finds them, including the part of the text the row keeps
  folded away.

## Tokens and cost

The card header used to end in a row of figures: tokens in, tokens out, how
much of that was thinking, tokens read back from the cache, and a dollar
estimate. **That row has been taken off the header for now.** It crowded the
tab strip, and it is going to come back somewhere with more room.

Nothing is lost in the meantime. switchboard still keeps every session's
counts, so they will be there when the readout returns. Until then, type
`/usage` or `/cost` into a session's prompt box to have Claude Code report its
own figures in the conversation.

**On a Claude subscription you are billed by the subscription, not per token**,
so the dollar figures here are an estimate of what the tokens would cost, not a
bill. There are two exceptions. A session Claude Code reports as using an API
key (it shows the [Billing an API key](10-settings.md#api-key-billing-badge)
badge) *is* billed per token, to the API account. And a session with
[fast mode](#fast-mode) on draws from your usage credits, which can cost real
money beyond the subscription's own allowance.

### The total in the status bar

The bottom bar adds up every open session: `↓12k · ~$1.50 est` means 12,000
tokens out, and an estimated $1.50 if those tokens had been paid for one by one.
The estimate comes from each AI's own price list.

**It also counts what switchboard itself spends.** Two features ask an AI a
short question of their own, outside any session: the
[AI task label](10-settings.md#ai-task-labels) written when a turn finishes,
and the [note written for an idle session](#a-note-for-a-session-you-left-idle).
Each of those requests uses a little of your plan, and the total adds it in, so
the number at the bottom is what was really spent. Those requests are not
sessions, so they have no card of their own; they only show up here.

**A window reload keeps the total.** If the window is reloaded (from the
developer tools, say), the total comes back as soon as the window does: each
open session's own figure, the plan-limit percentages an AI reported, and
what switchboard itself spent. A session that is sitting idle does not have to
do anything first. Quitting and restarting switchboard starts the count of
switchboard's own requests again, the same as every other figure in this
total.

**A session that ends leaves the total.** When a session exits, its figure
comes out of the bar at once, and stays out even though Claude Code writes its
last cost line on the way out.

**A model with no known price gets no dollar figure.** switchboard does not
guess one from a different model. That happens with a model released after
your copy of switchboard, or an AI that does not publish prices. It shows in
two ways:

- `↓12k · ≥$1.50 est` — some sessions could not be priced, so the real total
  is at least this much. Hover over it to see how many sessions are missing.
- `↓12k · no price` — none of the open sessions could be priced. The token
  count is still exact.

(Before this change, an unknown model was priced as if it were Sonnet. That
gave a confident number that nobody had actually reported.)

**Sessions billing an API key are named in the total.** The total mixes every
open session, and a session Claude Code reports as using an API key is billed
per token to that API account rather than covered by your subscription. When
any are open, hover the total: it says how many sessions use an API key and
about how much of the total is theirs, for example "Claude Code reports that 1
session uses an API key: it is billed per token to an API account, not to your
Claude subscription. About $0.40 of this total is billed that way." With none
open, the total looks and reads exactly as before. This shows even if you have
hidden the badge, because it is a fact about the figure, not a warning.

### Fast mode

Claude Code has a **fast mode** (its `/fast` command) that answers faster. On
a Claude subscription, fast mode draws from your **usage credits**, so with
several sessions open it helps to see which ones have it on.

When Claude Code reports that fast mode is on for a session, the row under
that session's prompt box shows a small grey **Fast mode** label, next to
where **Billing an API key** would be. Hover it: "Claude Code reports that
fast mode is on for this session. On a Claude subscription, fast mode draws
from your usage credits." If fast mode is paused for a moment after a rate
limit, the label stays and the hover says so; it picks up again by itself.

- **Nothing shows when fast mode is off**, and nothing shows when Claude Code
  has not said (an older Claude Code, or a session that has not replied yet).
  Other AIs never show it.
- **It is Claude Code's own answer, not your settings.** Claude Code says "on"
  only when fast mode is really serving the session. If your Claude Code
  settings turn fast mode on but Claude Code cannot use it in this session, no
  label shows, because nothing is being drawn faster.
- **In practice you will rarely see it today.** Claude Code treats the
  sessions switchboard runs like a program using it, not like its own
  terminal, and for those it reports fast mode as not available unless the
  program asks for it. switchboard does not ask (it would draw from your
  usage credits), so in an ordinary switchboard session Claude Code 2.1.352
  reports fast mode as off, and the label stays hidden.
- **A change mid-session shows when the reply ends.** Claude Code reports
  fast mode at the end of every reply, so after you turn it on or off the
  label follows at the end of the next reply.
- **switchboard changes nothing.** It only shows what Claude Code reports.
  Turn fast mode on or off with Claude Code's `/fast` command. The usage total
  in the status bar is not changed by it.
- There is no setting to hide it: it is quiet, and it only appears while fast
  mode is actually on.

## What happened to the Terminal tab

Cards used to have a fourth tab showing the real Claude Code terminal. **It has
been removed.** Sessions talk to Claude Code directly — see
[Direct mode](12-direct-mode.md) — and the things that used to send you to the
terminal now happen where you already are: permission requests arrive as a bar
in the Session tab, and `/model` and `/mcp` have panels of their own.

If you had a session set to Terminal mode, it moves to Direct the next time
switchboard starts. Your conversation and its history are untouched.

What genuinely went with it: **Ctrl-R history search**, **vim mode**, and
anything else that only exists as a full-screen terminal interface. If you rely
on those, run `claude` yourself in a terminal for that piece of work.

## Changes and History

**Changes** shows the files this session has modified — see
[Changes & git](08-changes-and-git.md). **History** is coming later.

## Good to know

- The Session tab is fully interactive; it is the only place a session is driven.
- Very long prompts and skill payloads collapse to a summary — click the
  summary line to expand it, and click it again to fold it back. Once it's
  open, clicking the text itself does nothing, so you can select a line out of
  it without it disappearing.
- The boxes and the margin dots are drawn from your theme, so they stay legible
  whichever one you're on.

## The context meter

![The row under the prompt box, with "context 4%" at its right-hand end](img/context-meter.png)

Claude can only keep so much of a conversation in mind at once. That space is
its **context**, and a long session fills it. Under the prompt box, at the
bottom right, each session shows how full its context is: **context 18%**.

- **The number is Claude Code's own.** The app asks the session; it does not
  estimate. It is there as soon as the session has started, and a brand-new
  session is not at zero, because Claude Code's own instructions and tools
  already take up some room.
- **It updates when a turn starts and ends**, about every 20 seconds while
  Claude is working, and when you change the model (a different model can
  have a different amount of room, so the same conversation is a different
  percentage).
- **Below 60% it is plain grey.** Nothing to do.
- **From 60% it turns blue.** This is the point to make room: **Compact**
  (summarise the conversation so far) and **Clear** (start it again) are on
  the same row.
- **From 80% it turns red and bold.** It is nearly full.
- **Hover over it** for the detail: how many tokens are in use out of how
  many, and the point at which Claude Code will compact the conversation on
  its own. It does that before 100%, so you may never see the meter reach
  the top.
- **It is not yellow at any point.** In this app yellow and orange mean one
  thing only: a session is waiting for you.

Nothing happens automatically because of the meter. The app never compacts or
clears for you; Claude Code does its own compacting, as it always has.

You can show it as **a number**, **a bar**, or **both**: see
[Settings › Context meter](10-settings.md#context-meter). With the bar on its
own, the number appears beside it once the context reaches 60%.

### Which instruction files the session loaded

Claude Code reads instruction files when a session starts: your own
`CLAUDE.md`, the project's `CLAUDE.md` (and `CLAUDE.local.md`), any file those
pull in, and its auto-memory. They shape everything Claude does, and they take
up part of the context too.

- **Hover over the meter** and the tooltip ends with how many instruction
  files the session loaded.
- **Click the meter** (or Tab to it and press Enter) for the list. Each row
  shows where the file comes from (**User** is yours and applies to every
  project, **Project** belongs to this project, **Local** is your private
  file for this project, **Memory** is auto-memory, **Managed** is set by an
  organisation), the file's name and full path, and roughly how many tokens it
  takes.
- **Click a row** to open that file in the [document viewer](15-document-viewer.md),
  even when it lives outside the project folder (your own `CLAUDE.md` does).
  The app lets the viewer open exactly the files Claude Code listed, one file
  at a time, and nothing else next to them.
- **Esc**, or a click anywhere else, closes the list.

The list is Claude Code's own answer, so a file that is **not** on it is a file
this session did not load. That is often the answer to "why isn't Claude
following my rule?". If Claude Code gives no list, the meter just shows the
percentage and clicking it does nothing.

TODO: screenshot of the open list.

There is no meter on a session that has stopped, and none for a moment while
a session is starting. If Claude Code does not answer, the app shows nothing
rather than a guess.

## Quick phrases

A lot of turns are just "continue". Instead of clicking into the box, typing
it and pressing Enter, click **Phrases** under the prompt box (just left of the
context meter) and pick one from the list. It is **sent straight away**,
exactly as if you had typed it and pressed Enter: it shows in the conversation
as your message, and Claude answers it the usual way.

The list starts with six:

- continue
- yes, go ahead
- keep going until it's done
- run the tests and fix anything that fails
- explain what you just did in plain English
- commit this

Change them in **Settings ▸ Sessions ▸ Quick phrases**, or pick
**Edit phrases…** at the bottom of the list, which opens Settings right at
them (see [Settings › Quick phrases](10-settings.md#quick-phrases)).

- **What you're typing is left alone.** If you've half-written something in
  the box, picking a phrase sends only the phrase. Your words stay in the box,
  unsent, for you to finish.
- **While Claude is working**, a phrase goes in the same way a message you
  typed would: it waits its turn.
- **The keyboard works too.** Tab to **Phrases** and press Enter to open it,
  the arrow keys to move, Enter to send, Esc to close without sending.
- **It is greyed out** while a session is starting or after it has ended;
  hover over it to see why.
- **Popped-out windows have it too.** **Edit phrases…** there brings the main
  window forward, since that is where Settings opens.
- If a phrase can't be sent (the session stopped at that moment), a note under
  the box says so.

---

[← Back to Contents](contents.md)
