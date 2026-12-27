<p align="right"><a href="contents.md">☰ Contents</a></p>

# Sessions

> Status: draft

A **session** is one Claude Code conversation working in one project folder.
Each one gets a card in the middle of the window and a row in the Sessions list
on the left.

## Starting a session

![The + session button, among the buttons at the top of the Sessions list](img/new-session-button.png)

*Where a new session starts.*

Three ways, all equivalent:

- Click **+ session**, at the top of the Sessions list, and pick a folder.
- Drag a folder from your file manager onto the window.
- Click the **⊕** on a group header to start one inside that group (see
  [Organizing your workspace](07-workspace.md)).

Whichever way you start it, switchboard then asks **what to call the
session**. The box is already filled in with the name it would get anyway — the
folder's name — and the whole name is selected, so:

- press **Enter** (or **OK**) to keep it,
- or just start typing to replace it, then press **Enter**.

**Esc**, **Cancel**, or clicking outside the box starts nothing.

If you already have a session with that name — a second session in the same
folder, say — the box is filled in with the name plus a number, like
`my-project-2`, so you can tell them apart. If you type a name that is already
taken, the box says so and shows the name the session will get instead (your
name with a number on the end); **OK** still works. Names count as the same
whatever their capitals, and a session you have closed but switchboard still
remembers keeps its name.

A new session **always starts a fresh conversation**. To pick up one you had
before, start the session and then use its **🕘** button (below).

If you have popped a session out into its own window, the **＋** in its header
starts a new one in that window, and the name is asked for there too.

## Opening a conversation you had before

Every conversation you have ever had with Claude Code is saved on your machine,
including the ones you had in a terminal without switchboard. The **🕘** button
in a session card's header lists the ones belonging to that session's folder,
newest first.

1. Click **🕘** in the card header. A window opens with two tabs. The first,
   **Conversations**, is this list; the second, **Prompts**, lists what you
   asked in the conversation that is open now (see [Going back to a prompt you
   sent](03-session-view.md#going-back-to-a-prompt-you-sent)). The list shows
   each past conversation with a short description — the title Claude gave it, or, when it
   never gave it one, the first thing you asked, in quotes — and when you last
   worked on it. If a conversation began with a slash command, the list skips
   past it to the first real thing you asked; a conversation that was *only*
   commands is described by the command that did something, like
   `/next-item 818`.

   **Two things are left out, because there is nothing in them to go back
   to:** a conversation that was cleared and then never used, and the short
   requests switchboard itself makes in the background to write each
   session's task label. (Those used to be saved alongside your own
   conversations, and could outnumber them.)
2. Start typing to narrow the list down. It searches the descriptions. The
   highlight jumps to the first match the moment you type, wherever the mouse
   is resting, so **Enter** straight away opens the top match.
3. Click the one you want, or move to it with the arrow keys and press Enter.
   Double-clicking it works too, and opens it once.

It opens **in the session you clicked from**. The card stays where it is, under
the same name, and its conversation is replaced by the one you picked — you do
not end up with a second session beside the first. Nothing else on screen
changes: your other sessions stay where they were. The conversation you were in
is not lost: it is saved like every other, and it is in this same list the next
time you open it, so going back is the same two clicks.

Because it replaces what the session is doing, **it will not interrupt a session
that is in the middle of something without asking you first**. If Claude is
working, or is waiting for you to answer a permission request or a question,
the list stays open and asks:

> This session is working. Opening “Fix the login redirect” here stops it, and
> what it is doing right now is lost.
>
> **Cancel** · **Stop it and open that conversation**

It names the conversation you picked, and the list is put away while it asks, so
there is nothing else to click by accident.

**Cancel is the one that is selected**, so pressing Enter — including the Enter
you may have just picked the conversation with — leaves everything as it was.
**Stop it and open that conversation cannot be pressed for the first moment**
(under a second): if you double-clicked the conversation, the second click must
not be able to answer a question you have not read yet. After that, stopping the
session takes a deliberate click, or a Tab and then Enter. Escape also means
Cancel, and the list comes back with whatever you had typed in the search box
still there.

If you do stop it, the turn it was in the middle of is gone — it does not finish
in the background — and a permission request or a question it was waiting on is
left unanswered. The conversation itself is not lost: everything up to that
moment is saved, and it is in this same list afterwards.

If the conversation you picked turns out not to be openable after all, nothing
is stopped: the session carries on and the list says why.

The list also stays open if another session card opened that same conversation
in the moment since the list was drawn — a conversation can only be open in one
place at a time. Pick a different one, or go to the card that has it.

To look further afield, click **This folder** at the top of the list and it
becomes **All projects**: every conversation on your machine, with the folder
each one belongs to shown beside it. A conversation from a **different folder**
is the one case that opens a new card — a session belongs to its folder, and
only follows it when
[the folder itself has moved](11-troubleshooting.md#moving-a-session-to-its-new-folder)
— and the session you clicked from carries on untouched.

**Getting back.** After you open an older conversation in a card, the one you
were in is still there, at the **top** of that card's list and marked **"you
were just here"**. Click it to go straight back. This matters most when
several conversations start the same way (the same command, the same opening
line): the mark tells you which one you just left without having to guess from
the first words. It always points at the conversation you left with your most
recent pick, so going back and forth between two conversations works the same
in both directions.

**Pinning the ones you keep coming back to.** A long-running design
conversation or a reference thread soon sinks under weeks of newer ones. Pin it
and it stays at the top of the list:

- Point at the conversation and click the **📌** that appears at the end of its
  row, or
- right-click it and choose **Pin**, or
- move the highlight to it with the arrow keys and press **Ctrl+P** (**⌘P** on
  a Mac).

Pinned conversations sit in a small **Pinned** section above everything else,
in the order you pinned them, each showing its 📌. The rest of the list carries
on below, newest first. Do the same again (click the 📌, choose **Unpin**, or
press Ctrl+P) to unpin one. With nothing pinned, the list looks exactly as it
always has.

- Pins survive closing and reopening switchboard. They are switchboard's own
  note: Claude Code's saved conversations are never changed.
- A pin belongs to the conversation, not to one list. A conversation pinned in
  the main folder's History shows its 📌 in its worktree's History and in
  **All projects** too, and pinning or unpinning it in any of those lists
  changes it in all of them.
- A pinned conversation is listed however old it is, even when it is too old to
  make the newest-first part of the list.
- A pinned conversation stays in the list you pinned it in even after Claude
  moves it into a worktree by itself. Its row then says **now in** and the
  worktree's folder, and picking it carries on in that worktree, where Claude
  keeps it now. In **All projects** it is listed once, under the worktree.
- The search box filters pinned conversations too.
- Opening a pinned conversation works exactly like opening any other, including
  the question when the session is in the middle of something.
- If a pinned conversation is deleted from your machine, its pin quietly goes
  away the next time the list loads.

What the list will tell you rather than hide:

- **"open in this card"** beside a greyed-out conversation means it's the one
  this card is in right now. There's nothing to pick.
- **"already open"** beside a greyed-out conversation means another card in
  your workspace already has it. You cannot open it twice, because both cards
  would write into the same conversation and tangle it. Go to the card that has
  it.
- **"folder removed"** beside a conversation means the folder it ran in is
  gone (most often a worktree you removed). The conversation itself is still
  there. Pick it and you're asked where it should carry on: **Reopen in**
  *your project's main folder* (offered when the folder was one of a
  project's worktrees), or **Choose a folder…**. A new card opens there and
  picks the conversation up where it left off, and it keeps doing so after you
  restart. It still can't be open in two cards at once. This includes a
  conversation the AI moved into a worktree by itself: History lists it under
  the worktree it was last in, not the folder it started in.
- **"Showing the 300 most recent."** under the list means there are more
  conversations than it shows: it stops at the newest 300. Older pinned
  conversations are shown on top of those and are not part of the count. In
  **All projects** it adds **"Some projects were skipped."** when some project
  folders were not read at all, because they could not be opened or hold more
  conversations than switchboard will scan at once.
- If a folder's conversations **can't be listed** — the folder has been moved,
  or it holds more conversations than switchboard will scan at once — the list
  says so and why, instead of pretending the folder is empty.

Renaming a conversation, filtering by branch, and reading one without opening it
are not here yet.

Sessions run in [**Direct mode**](12-direct-mode.md): switchboard talks to
Claude Code without a terminal, so permission requests are answered here in the
card instead of escaping into a terminal prompt. There is no Terminal tab and no
way to switch one on — both were removed, and Direct is simply how sessions run.

### Plain sessions

A session you start yourself is a **plain session**. All of them are at the bottom of the
[Sessions list](34-sessions-list.md), under **Plain sessions**, whichever folder they are in,
also a project's. Worker sessions, which a project's [PM](26-projects.md#the-projects-pm)
starts for its jobs, are under their project instead.

## Naming and labelling

- **Rename:** double-click the session's row in the left-hand list, type, press
  Enter. `Esc` leaves the name as it was. So does pressing Enter on an empty
  field — a session always has a name, so clearing the box is treated as
  "never mind" rather than as a new, blank name. Spaces at either end are
  trimmed off.
- **Very long names** are shortened with an `…` in the card's header, the same
  way they already were in the sessions list, so the status pill and the window
  buttons beside the name stay where you left them. Double-click the row to see
  the whole name in the rename box.
- **Task label:** click **+ task label** in the card header to note what this
  session is *for* ("fix the login bug"). It shows up in the sessions list and
  in Events, which is what makes a wall of sessions readable. If you don't write
  one, it fills itself in — see below.

### The label writes itself

Claude Code gives every conversation a short title of its own — the same thing
you see on the tab in the VS Code extension. If you haven't typed a task label,
switchboard shows that title instead, so a wall of cards reads "Add markdown
preview", "Fix the login redirect", "Review the migration" rather than three
copies of your project's folder name.

Things worth knowing:

- **It usually turns up a turn or two after your first prompt**, not instantly —
  Claude names the conversation once it has something to name. Sometimes much
  later. The space is reserved either way, so nothing on the card jumps when it
  arrives.
- **It keeps up.** Claude sometimes rewords its title as the work becomes
  clearer, and the label follows.
- **Anything you type wins, permanently.** The moment you type a label it is
  yours, and no title from Claude will ever replace it — including after a
  restart.
- **Clearing the box hands it back.** Delete what you typed and press Enter, and
  the label goes back to filling itself in. (Leaving it blank on purpose is not
  the same as never having typed in it — that is why clearing is the way back
  rather than "is it empty?")
- **No title, no label.** If Claude never names the conversation, the card
  header shows **+ task label**, waiting for you to type one. The session's name
  is on its tab, and first in the header.
- **The label belongs to the conversation, so it goes when the conversation
  does.** Run `/clear`, or reopen switchboard to find the conversation gone from
  disk and the session starting fresh, and the card goes back to **+ task
  label** rather than keeping a name for something that no longer exists. Your
  next prompt names it again. A label *you* typed is untouched by any of this —
  it is yours until you change it.
- **It costs nothing.** switchboard is already reading the transcript file; it
  reads one more line out of it. Nothing is sent anywhere, and it does not spend
  a single token of your plan.
- **Other tools may not have it.** This works for any CLI that writes a title of
  its own. One that doesn't simply has no auto label — nothing breaks.

### Letting Claude write the label instead (and keep it up to date)

The label above is the name Claude gave the *conversation*, and it usually
describes how the session **started**. That is fine for an hour and less useful
by the afternoon, when a session that began as "fix the login redirect" is three
jobs further on.

**The moment you send your first prompt, the card takes its name from what you
typed.** That costs nothing and happens instantly — it is just your own words,
tidied. A session opened with a slash command is named after the command.

Then Claude replaces it with something better once the turn finishes, and keeps
it up to date as the work moves on.

The labels chip in the title bar has three settings, and clicking it moves to
the next:

| The chip says | What you get |
|---|---|
| **✨ AI labels** | Claude reads what the session has been doing and writes the label, rewriting it as the work changes. **Costs tokens.** *(the default)* |
| **🏷 auto labels** | Only the title Claude gives the conversation. Free, but it describes how a session *started* rather than what it is doing now |
| **🏷 labels off** | No labels at all — see *Turning it off* below |

So one click from the default drops back to the free label, and a second hides
labels entirely.

**This one costs you tokens** — everything else about labels is free, and this
runs a small background check against
your Claude subscription. So it is deliberately careful about when it bothers:

- **Only when a session finishes a turn.** A session sitting idle never costs
  you anything, however long it sits there.
- **Only when something actually happened.** If the conversation hasn't grown
  since the last time, there is nothing new to describe and it doesn't ask.
- **Not more than once every ten minutes per session**, however busy it is.
- **One at a time per session**, so a chatty session can't stack them up.
- **Anything you type still wins.** If you type a label while it is thinking,
  your words are kept and its answer is thrown away.

Things worth knowing:

- **It takes a few seconds and happens in the background.** Nothing waits for
  it, and nothing in your session pauses or slows down. If it fails — no
  network, a rate limit — the label you already had simply stays.
- **It can't touch anything.** The check runs with no tools at all: it cannot
  run commands, edit files, or reach your other sessions. It reads the recent
  conversation and answers with one line.
- **It uses a small, cheap model.** A one-line label does not need a big one.
- **Clicking on past it stops the spending immediately.** The last label it
  wrote stays on the card, because a label is a label — clear the box yourself
  if you don't want it.
- **Hiding labels stops it too.** In the **🏷 labels off** setting nothing new
  is written, because there would be nothing on screen to show for the money.

### How much of the label you see

Labels get **up to three lines** — on the card header and in the sessions list
— and Claude is asked for a phrase that fills them rather than a handful of
words.

If you run a lot of sessions and would rather have the density back, press
**`Ctrl+,`** for Settings and look under **Appearance**. Three choices: **Full** (three lines, the
default), **Medium** (two) and **Compact** (one line, trimmed with an `…` —
exactly how labels looked before this setting existed).

Nothing is lost at the smaller sizes. The label is still there in full, still
shown in full in Events, and still read out in full to a screen reader; you are
only choosing how many lines of it are drawn. Sessions that are already open
change as soon as you pick.

### Turning it off (screen-sharing)

The label is derived from your conversation, so it can put a phrase from your
prompt on screen — on the card, in the sessions list, and in desktop
notifications. If you're presenting or sharing your screen, click the **🏷 auto
labels** chip in the title bar to turn it off.

Off means: every auto-filled label disappears at once, desktop notifications go
back to using the session's name, and no new ones are filled in. **Labels you
typed yourself are never hidden** — those are your words, not Claude's. Click
the chip again and the auto labels come straight back; nothing was thrown away.
- Each session also gets a color automatically, so you can recognize it
  without reading. The color is the stripe down the left edge of the card
  header and the bar down the edge of its row in the sessions list. When the
  card's **tab** is open, the tab and the card header under it are also shaded
  in that color. (There used to be a small boxed label after the name too,
  such as `TS` for a TypeScript project, or a box with a dot for anything
  else. It told you nothing you needed, so it is gone.) The color is picked for you when the session starts and stays the same
  for that session, including across restarts, so "the teal one" keeps meaning the same
  session all day. **No session is ever yellow or orange:** those two colours
  are kept for one meaning, a session that needs you. (If you had an amber or
  orange session before version 0.8.117, it is indigo or magenta now, and two
  of the group colours changed the same way.) The rest of the app follows the
  same rule: something that **failed** is red, and something worth noticing
  that is not a failure is **blue** — commits you haven't pushed, a connector
  still connecting, a provider having trouble, a message from another session
  waiting to be read.

  With several cards docked side by side, the tabs are usually all you can see
  of the ones you are not looking at — so the AI's icon and the name there are
  what let you pick the right tab.

## Which AI a session is on

Every session shows **the icon of the AI it runs on** — Claude Code, Codex,
Gemini and so on — in three places: its row in the sessions list, its tab, and
the start of its card header. Sessions on different AIs can sit side by side,
and the icon is how you tell them apart at a glance. Hover the icon and it says
which AI it is, and what the session is doing.

![Three tabs: a Claude Code session with its coral icon, a Codex session with its green icon, and a Gemini session with its blue icon](img/ai-colours-dark.png)

![The same three tabs in the light Daylight theme](img/ai-colours-light.png)

*Claude Code in coral, Codex in green, Gemini in blue, in a dark theme and a
light one. Claude's ring is orange because that session is waiting for your
approval; Gemini's is blue because it is working.*

**Each AI has its own colour.** Claude Code is coral, Codex is green, Gemini is
blue, Copilot is purple, and every other AI the app knows has a colour of its
own. The same colour is used everywhere that AI appears: the tab, the sessions
list, the card header, the status bar, the AI switch and **Settings ▸ AIs**.
Each theme has its own shade of every colour, picked so the icon stays easy to
see on that theme's backgrounds. An AI the app has no colour for is drawn in
the ordinary text colour.

**The ring around the icon is the session's status.** It takes the place of the
old status dot: blue while it is working, orange while it waits for your
approval, yellow while it waits for your answer to a question, a softer gold
when it has finished its turn and is waiting for your next prompt, red if it
crashed, grey when it is calm or has ended. The ring spins while the session works, in the
sessions list, on the strip and on the session's tab. On the card header it
stays still. There is always
a little space between the ring and the icon, so an orange ring around Claude's
coral icon, or a blue one around Gemini's, still reads as two things.

**On a tab, the inside of the ring is the session's own colour**, faintly, so
even a tab you are not looking at says which session it is. The ring itself
stays the status colour.

**A screen reader names the AI too.** A session's row in the list and its pill
on the strip are read as its name, its AI and its state, for example
"switchboard, Claude Code — working".

**The colour is never the only sign.** The status is still written in a word
next to it: on the row, on the strip, and in the pill at the right of the card
header.

An AI that has no icon of its own (one you added with "Something else", say)
shows a plain tile with its first letter instead. If the list of AIs can't be
read, the ring and the word still show; only the picture is missing.

## Status at a glance

![The Sessions list, with one session waiting for you after its turn and one waiting for an approval](img/sessions-list.png)

*Each row says what its session is doing.*

Every session shows one of these. The word is the same on its tab, its row in
the list, the pill in its card's header and its pill on the strip.

#### What the status words mean

| Status | Meaning | Do you need to act? |
|---|---|---|
| **starting** | Claude Code is booting up | no |
| **working** | The AI is doing something — a wide strip naming it appears above the prompt box ("Claude Code is working", "Codex is working") | no |
| **approval** | Waiting for you to allow or refuse something. In the list it says how long it has left, such as **approval · <5m** | **yes** |
| **question** | Waiting for you to answer a question | **yes** |
| **waiting for you** | Finished its turn, and the next prompt is yours | **yes** |
| **background** | Finished its turn, but something it started is still running: a long build, a command it runs in the background, a pipeline it is polling, a helper working on its own. It carries on by itself, and when that ends the session picks up again on its own. Rest the pointer on the word in the Sessions list to see what it is waiting on | no |
| **calm** | Nothing has run in it yet | no |
| **ended** | Claude Code closed, without crashing. It is not waiting for anything: click **Restart** on the card to use it again |
| **crashed** | Ended unexpectedly |
| **suspended** | Kept, but not currently running |
| **not started** | Nothing ever ran in this card — see below |

### A session that is waiting on you

Three of those mean the next move is yours: **approval**, **question** and
**waiting for you**. A session in any of them is marked the same way in every place it
appears, so you can find it from across the room:

- **its tab** across the top of the workspace, whether or not it is the one
  you have open;
- **its row** in the Sessions list on the left;
- **its pill** on the strip, when the sessions are listed across the top.

Each one shows the **word** after the session's name, written in the state's
colour, and the ring around its AI's icon is in that colour too. In the list
and on the strip, the bar down the row's or pill's edge is in that colour as
well. Approval is orange, question is yellow, and waiting is a softer gold, so
a session that has simply finished does not shout as loudly as one that is
stuck.

**Waiting does not tint the whole tab, row or pill.** The tint is kept for the
session you have open, so two sessions that are both waiting never look alike:
the open one is still the shaded one. (Before version 0.8.127 a waiting tab was
filled in gold, and two waiting tabs side by side looked the same.)

![Tabs in the dark theme: a calm session, then one waiting for an approval, one with a question, one waiting for its next prompt, and one working](img/waiting-states-tabs-nordic.png)

![The same tabs in the light Daylight theme](img/waiting-states-tabs-daylight.png)

![The Sessions list in the dark theme: calm, approval with its time left, question, waiting for you, working](img/waiting-states-list-nordic.png)

![The same list in the light theme](img/waiting-states-list-daylight.png)

![The strip across the top, in the dark theme](img/waiting-states-strip-nordic.png)

![The strip in the light theme](img/waiting-states-strip-daylight.png)

#### Dismissing "waiting"

When you have seen that a session finished and do not want to answer it yet,
**click the word "waiting"**: on its tab, on the pill in its card's header, on
its row in the Sessions list, or on its pill on the strip. The word goes, the
ring goes back to grey, and the session looks calm everywhere at once. Its
group's heading drops it (**"3 waiting"** becomes **"2 waiting"**, and the
clause goes when it was the last one), and so does **N finished**.

- Clicking the word on a **tab** also opens that tab. On a row or a strip pill
  it only dismisses; click the name to open the session.
- It lasts until that session's **next** turn finishes. Then it says
  **waiting** again.
- The **Focus** and **Queue** layouts let it go too: a dismissed session is no
  longer kept on screen as one that needs you, so it can fold away like any
  calm session (see [Arranging the whole workspace](07-workspace.md#arranging-the-whole-workspace)).
- **Approval** and **question** cannot be dismissed this way. Those sessions
  really are stuck until you answer them, so their word is not a button.
- With the keyboard: the word on the tab and the pill in the card's header are
  buttons (**Tab** to them, then **Enter**). Anywhere else, open the session's
  menu (right-click, or **Shift+F10**) and choose **Mark as seen**, which does
  the same thing.
- **Opening a waiting session does not dismiss it.** Clicking its tab, going to
  it with `Ctrl+Space` or typing in it leaves "waiting" where it is, so a
  session that finished while you were looking at it still tells you so. Only
  the word, **Mark as seen**, or **N finished** dismisses it.
- It is kept while you switch tabs or pop a card out and back. "Waiting" itself
  does not survive closing the app (a session comes back from a restart
  suspended, not waiting), so there is nothing to keep across a restart.

A session that is **working** says **working** quietly on its tab and its
ring spins; a **calm** one has no word on its tab.

#### A session with something running in the background

A session whose turn is over but which started something that is still
running says **background**, in the calm blue, not **waiting for you**. You
do not need to do anything: when the job finishes, the session picks up by
itself, says **working** while it reports back, and then **waiting for you**.

- **Rest the pointer on the word** (on the row, the card's pill or the strip
  pill; the tab keeps its last-prompt box) to see what it is waiting on:
  "Waiting on: Poll pipeline 1234 until it finishes", one line per job.
- The session also shows a blue **background note** saying what is running and
  for how long (see [The background note](03-session-view.md#the-background-note-what-is-still-running)).
- It is **not counted as waiting.** A group's heading does not count it in
  **N waiting**, and it is not in **N need you** or **N finished**; a group
  with nothing else going on says **1 in the background**. The **Focus** and
  **Queue** layouts do not hold it up as needing you.
- **It is not in Events, and Ctrl+Space skips it.** The Events list has no
  row for it while the job runs, the **N waiting** count beside Events and in
  the status bar leaves it out, and **Ctrl+Space** goes to the next session
  that is really waiting (or nowhere). Its row appears when the job is over.
- **No sound or flash for it yet.** No sound, no taskbar flash, no pop-up,
  no "Notify when done", and the window does not jump to it: the turn that
  started the job is not announced. You hear about it once, when the session
  has picked up after the job and finished reporting back. If the job ends
  and the session does not pick up, you hear about it a few seconds later
  instead (see [Notifications](09-notifications.md#what-youll-hear-and-see)).
- **A short "waiting for you" when the job ends is expected.** Claude Code
  says the job is over a moment before it starts its report, so for that
  moment (up to a second or so) the word reads **waiting for you**, then
  **working**. No sound goes with it.
- It stays **background** however long the job runs. It never turns to the
  waiting gold on its own, even after half an hour: the session is not
  waiting for you while its job is still going.
- A **scheduled wake-up** (Claude saying "check again in ten minutes") does
  not count: Claude Code says nothing while one is pending, so the session
  reads **waiting for you**.

A session that
has **ended** (Claude Code closed, and did not crash) never says "waiting":
its tab, its row and its pill all say **ended** quietly,
in grey, the same word as its card's header. A group never counts it as
waiting.

### Which ones need you, and which have finished

The Sessions list keeps **two counts**, because they are two different things:

- **N need you** is for a session that is stuck until you act: it is asking
  permission, asking you a question, it crashed, or a review you sent for has
  come back with a button waiting. It is in yellow.
- **N finished** is for a session that completed its work and that you have
  not looked at yet. Nothing is stuck. It is quieter, in the waiting gold.
  Dismissing a session's **waiting** takes it out of this count too.

A row in either count is **highlighted**: its name in bold and a thicker
coloured bar at its left edge. The Sessions list totals them: at its foot when
it is on the left, on its first line when it is across the top. The counts and
the highlighted rows always match.

**A group's heading has two lines.** The first is the group's **name**. On a
group you made, its two buttons sit at the right of that line: **⊕** for a new
session in the group, and **✕** to delete it. A folder group has only the
**⊕**, which starts a session in its folder. The second line, starting under the name, holds everything else: how many
sessions are in it, what they are doing, how many are folded away, any messages
left for them, and the **AUTO** badge on a folder group. The name has the first
line to itself, so it stays readable however many of those chips there are and
however narrow you make the list. A name too long for the line ends in "…", and
hovering it shows it in full. **Ungrouped** and the automatic folder groups use
the same two lines; they just have no buttons.

**Each group's heading says what is inside it**: **"1 approval · 2 waiting"**
(any of approval, question and waiting that it has, most urgent first), or
**"2 working"** when something inside is busy and nothing is waiting, or
**"calm"** when nothing is happening. When the group is folded shut, its
heading is tinted in the most urgent state's colour, so a closed group still
tells you something inside it is waiting.

**How groups look is up to you**, in the **Boxed** [look of the list](#three-looks-for-the-list).
Open **Settings ▸ Appearance ▸ Group style**.
The list changes the moment you pick, in every theme:

- **4 · Folder tab** (the default). Each group looks like a folder: the name
  sits on a tab, and the group is outlined in its own colour. A folded group
  is just the tab. **Ungrouped** has a dashed grey outline and no fill, because
  it isn't a group: it's what is left over.
- **1 · Coloured frame.** Each group is outlined in its own colour, with a
  stronger tint behind the name. **Ungrouped** is a dashed grey outline.
- **2 · Colour spine.** No outline: a thick bar in the group's colour runs down
  its left side, the name is in capitals, and the sessions are indented.
- **3 · Solid header.** The header is filled with the group's colour (a little
  darker, so the white words on it are easy to read). While a folded group has
  a session working, its header goes back to a light tint, so the working
  animation shows clearly. **Ungrouped** keeps a plain grey header.
- **5 · Tree with guide line.** No boxes, like a file tree: each group's
  sessions hang off a line in its colour. Sessions in no group sit flush left,
  under a small grey **UNGROUPED** caption.
- **6 · Wells and raised sessions.** Each group is a sunken tray, and each
  session is a raised card inside one. The session you have open is outlined
  in the highlight colour.
- **7 · Two outline colours.** A thick outline in the group's colour round the
  group, and a thin grey outline round each session. The session you have
  open is outlined in the highlight colour.
- **8 · Heading bar, indented sessions.** Each group is a heading with a
  coloured line under it, over an indented panel of its sessions.
- **Classic** is the look from before: every group in the same thin grey
  frame, with a faint tint of its colour behind the name.

Only the Sessions list follows this setting. The strip across the top and the session
windows keep their own look.

**A finished session leaves N finished when you look at it.** It still says
**waiting** until you dismiss that (see above). Any of these counts as
looking:

- you click it in the list, on the strip, or on its tab, or go to it with
  `Ctrl+Space`;
- it is already in front and you click or type in its card;
- it finishes while it is in front of you and you have used the window in the
  last minute. In that case it is never counted at all.

A card that is merely on screen while you are away has **not** been looked at,
and is still counted when you come back.

Nor has a session that **came to the front by itself**. With the default
setting, a session that finishes in a pane you can see becomes the one in
front; that is the app's move, not yours, so it stays counted until you click
or type in it, or go somewhere else and come back to it.

You can also clear it without going to it: **right-click the session ▸ Mark as
seen**. And the **N finished** total is a button: click it to mark every
finished session as seen at once. Since version 0.8.128 these do exactly what
clicking the word **waiting** does: the session leaves the count **and** stops
saying "waiting" until its next turn finishes. There is one kind of "seen",
not two.

**A session that needs you never clears by being looked at.** It leaves the
count when you answer it, and not before: it stays in **N need you** for as
long as it is waiting, whatever else it writes in the meantime. The two
counts sit side by side, **need you** first, and neither takes the place of
the other. If you dismiss its entry in **Events** instead, the
highlight and the count both drop, but the word on the row stays colored: it
is still waiting.

### Three looks for the list

The boxes, tints and moving edges in the Sessions list are one way to draw it.
**Settings ▸ Appearance ▸ Sessions list look** has three. The list changes the moment
you pick, and everything in it works the same in all three: clicking, renaming,
dragging, folding, the menus, the keys and the counts.

**Boxed** is what you get unless you change it. Each project, each group and each
busy session has a box or a tint of its own.

![The Sessions list in the Boxed look](img/list-look-boxed.png)

**Tree lines** has no boxes. Thin lines join each session to what it is under, as in
a file list. A row is one or two lines high, so more of the list fits.

![The same list in the Tree lines look](img/list-look-tree.png)

**Status column** has no boxes either. All the AI icons stand in one straight column,
however deep a session is, so you can run your eye down it. The tree is drawn in the
names.

![The same list in the Status column look](img/list-look-column.png)

How to read the two looks with no boxes:

- **It needs you.** The name is in bold, what it asks is in words and in colour on a
  line of its own, and there is a solid mark: at the right edge in Tree lines, a flag
  at the left edge in Status column. **!** is an approval, **?** a question, **×** a
  crash, and a tick is something finished that has a button waiting for you. The mark
  of an approval fades in and out, because an approval runs out. A folded project or
  group has the mark of the most urgent session in it.
- **It is working.** The ring round the AI's icon turns. In Status column the word
  "working" is left out; rest the pointer on the row and it is said above the last
  prompt, and a screen reader says it.
- **A line of a project's work.** Its word is the stage the item is at, which is not
  what the session is doing: an item can be at the stage "Working" while its session
  waits for you. So Status column writes **stage: working**. In both looks, rest the
  pointer on the row to see what the session itself is doing, and the whole name of
  a stage that is too long for the row.
- **What a session reported.** A session that was started by another one says
  **reported done**, **reported failed** or **reported blocked** on its row, and the
  one that started it counts them.
- **It is the one you have open.** A grey band from edge to edge and a bold name. In
  Status column the band has an arrow that points at the workspace.
- **It is folded away** (still running, not in the workspace). A small icon of an
  arrow going into a box, instead of the dashed edge.
- **The row's buttons** (**⋯** and **✕**) come up over the end of the name when you
  point at the row, or when you get to them with the keyboard. They never cover
  something you can click: the words **waiting for you** and a pull request's link
  stay free. The **⊕** and **⋯** of a worktree and the buttons of a group come up
  the same way. The phone, when Remote Control is on, is always there.
- **Dragging.** The session you picked up turns pale, and a line with a ring at its
  end shows where it will land.
- **Not on the row:** the lines a worktree added and removed are in its tooltip.

With the [sessions across the top](07-workspace.md) there is one look, whatever you
pick here.

## Leaving and coming back

Sessions survive restarts. When you reopen switchboard, the cards are back
where you left them, and each one picks up its conversation the first time you
look at it — you'll see "Resuming…" briefly, and the full history appears in
the Session tab.

### Many sessions on screen: they start a few at a time

If your workspace has a lot of sessions showing at once (a grid of eight, say),
they don't all start the moment the app opens. Starting them together used to
make the app sluggish for its first seconds, and each session's MCP servers
starting at the same moment could time out. So:

- **The session you were last in starts first**, straight away.
- **A few others start beside it**, and the rest follow a few at a time over
  the next several seconds.
- **A session that hasn't had its turn yet says so.** Its card reads **Not
  started yet**, with a **Start now** button.
- **Opening it starts it at once.** Click anywhere in the card, or press
  **Start now**, and it skips the line.

Sessions in tabs you can't see were already left alone until you look at them,
and still are. Nothing about a session changes by waiting: it comes back on the
same conversation, in the same folder, exactly as it would have.

It is always the conversation you were **last** in. If you ran `/clear` and
started something new before you quit, the card reopens on the new
conversation, not the one before the clear. That holds even when Claude has
since moved the conversation's file somewhere else, for example into a
worktree it went into by itself. It also holds when switchboard did not quit
properly: a crash, ending it from Task Manager, or the computer losing power.
The card remembers the new conversation the moment it starts, not a moment
later, so even ending the app right after the new conversation's first reply
brings that conversation back.

The one exception: if you ran `/clear` and then quit **without sending
anything**, the new conversation never really started, because Claude only
saves a conversation once it has had a turn. The card then reopens on the
conversation before the clear. Run `/clear` again if you want a fresh one.

If Claude Code cannot load the earlier part of a conversation it picks back
up, it says so after the first message you send, and the conversation shows
that as a line in Claude Code's own words: *"Messages in this session from
before … weren't loaded. Claude won't see them, so repeat anything it still
needs."* (see [The session view](03-session-view.md#talking-to-the-session)).

If a card ever does come back on the wrong conversation, the newer one is
not lost. Click **🕘** in the card header to find it and switch back (see
[Opening a conversation you had before](#opening-a-conversation-you-had-before);
if Claude moved it into a worktree, switch the list to **All projects**). Then use
**Help ▸ Report a problem…** soon after, so the log bundle still covers that
restart. The log records which conversation each card was on when the app
quit, and which one it reopened.

A **suspended** session is one whose pop-out window you closed. The card stays,
with a **Resume** button. Nothing is lost.

Click **Resume** and the session comes back straight away — and so does the
rest of the app's picture of it: its row or pill in
[the Sessions list](09-notifications.md#who-needs-you-in-the-sessions-list)
stops saying
"suspended" the moment it restarts, without you clicking anything else.

### Is it cheap to come back to? The prompt cache countdown

Between replies, Claude keeps a session's conversation in a short-lived
**prompt cache**, usually for 5 minutes, sometimes for an hour. Send your next
message while it is still there and Claude reuses it. Come back after it has
expired and the next reply has to write the whole conversation into the cache
again, which uses noticeably more of your plan. Claude Code does not show you
when that happens; switchboard can.

It is **off** until you turn it on: **Settings ▸ Sessions ▸ Prompt cache
countdown**. You have three choices:

- **Off** (the default): nothing is shown.
- **As a small clock, with the details on hover:** a small clock icon on the
  session card, at the right-hand end of the row with the Session and Changes
  tabs. Hover it to read how long is left.
- **Always visible:** the same place shows the words, for example
  **cache warm · 3m**, which turns into **cache cold** once the time is up.

What you should know about it:

- **It is worked out from facts, never guessed.** The clock starts at
  Claude's last reply that actually used the cache, using the time written
  in the session's own record, and runs for the lifetime that reply's record
  says the cache has (5 minutes or 1 hour). A session sitting there doing
  nothing does not start or reset it; only a reply does.
- **The minutes are rounded down.** "3m" means at least three minutes are
  left. Under a minute it says **<1m**.
- **"cache cold" is not a warning.** It is the same quiet grey as the rest of
  the row: nothing turns red and nothing notifies you. It only tells you the
  next reply will cost more than a reply right now would have.
- **When it shows nothing.** On a session that has ended, on an AI other than
  Claude, before the first reply that used the cache, right after a
  conversation was compacted (the next reply writes a new cache whatever
  happens), and whenever the record's times look wrong (missing, or going
  backwards). Showing nothing is deliberate: it would rather say nothing than
  tell you the cache is warm when it may not be.
- **It can say "cold" a little early, never "warm" wrongly.** Claude Code
  sometimes refreshes the cache with requests it does not write into the
  session's record. switchboard cannot see those, so the countdown can run
  out while the cache is in fact still warm.
- **A narrow card hides it first.** When the card is too narrow for
  everything in that row, the countdown gives way before the branch name
  and the tabs do.

### When your plan's usage limit runs out

When a Claude session stops because your plan's usage limit has been reached,
its card says so, in one line under the title bar:

> **Usage limit reached · resets 3:40 PM**

If the reset is not today, the day is shown too (for example
*Fri, Dec 18, 9:00 AM*). Hover the line to read the same thing in a sentence.
The line goes away by itself once the reset time has passed.

**Continue when it resets.** The line has one button. It lets you leave a
message for the session that switchboard sends **when the limit resets**, so
the work picks up without you having to be there.

1. Click **Continue when it resets**. A small box opens on the card.
2. Type what you want sent, for example *Continue where you left off*. The box
   starts empty: switchboard never writes the message for you, and the send
   button stays greyed out until you type something.
3. Click **Send at 3:40 PM** (or press Enter). The line now reads
   **Will send "Continue where you left off" when the limit resets, at 3:40 PM**,
   with a **Cancel** button.

When the time comes, about half a minute after the reset, switchboard sends
your message to the session the way a message you type is sent.
The conversation shows a quiet line just above it:
**Usage limit reset · sent your scheduled message at 3:41 PM**.

What you should know about it:

- **Only when you ask, and only on that session.** Nothing is ever scheduled
  by itself, and there is no setting that turns it on for every session. Each
  session has at most one; to change the message, cancel it and schedule again.
- **You can take it back.** Click **Cancel** any time before the reset.
- **Anything you send first cancels it.** If you type to the session yourself
  before the reset (or another session's message goes in), the scheduled one is
  dropped: the session is no longer waiting for it.
- **It checks again before sending.** If, by the reset time, Claude Code has
  said the limit now lasts longer (a later reset time, from this session or
  any other), switchboard waits for that later reset instead of sending.
- **A session that has ended is never sent it.** If the session exits,
  crashes or is closed before the reset, the scheduled message is dropped,
  not saved for later. (A message from another session to an ended session
  waits on its card for you, as described in
  [A message to a session that has ended](#a-message-to-a-session-that-has-ended);
  this one does not, so nothing goes in behind your back.)
- **Quitting switchboard cancels it.** It is not remembered across a restart.
- **The time comes from Claude Code.** switchboard shows the reset time
  Claude Code reports and adds nothing of its own. If Claude Code does not say
  when the limit resets, or says something switchboard cannot read, the card
  shows nothing and behaves as it always did.
- **Claude only, for now.** Codex sessions do not show this line yet.

## Restarting a dead session

If a session ends or crashes, the card stays put and shows **Session ended**
with two buttons: **Restart** starts it again in the same folder, **Close**
removes the card. Nothing vanishes on its own.

If another session sent this one a message after it ended, the panel also says
how many are waiting, with a **Discard** button. Restart brings them into the
prompt box for your Enter — see
[a message to a session that has ended](#a-message-to-a-session-that-has-ended).

A session that closed cleanly says **ended** everywhere: on its card's header,
its tab, its row in the Sessions list and its pill on the strip. One that
crashed says **crashed**, in red. If Claude Code closes with an error code
*after* it had already finished its turn, the panel reports the code
("Exited unexpectedly (code 1)") but the session still reads **ended**,
not crashed: the work it was doing had already finished.

Either way the card keeps its **header** — the session's name and its colour,
the same strip every other card wears. A card that never started shows the
words *not started* there. Until recently that one card had no header at all,
which made it the only thing on screen you could not tell apart from another one
like it.

A session that never got going gets its **own** panel, not this one: it reads
**Session didn't start**, and the button says **Try again** rather than
**Restart** — nothing ran, so there is nothing to restart and no exit code to
report. The usual cause is that the folder the card was opened on has been
renamed, deleted, or is on a drive that isn't plugged in. If you renamed or
moved it, click **Choose its new folder…** and the same card goes on there with
its conversation: see
[Moving a session to its new folder](11-troubleshooting.md#moving-a-session-to-its-new-folder).
For the other cases, see
[a card that says "Session didn't start"](11-troubleshooting.md#sessions).

**With a screen reader, these panels are read out when they appear** — you
don't have to be on the card to find out. Each one gives the session's name
first and then what happened, so with several cards up you hear *"trading-app.
Session ended. Exited unexpectedly (code 137)."* rather than an anonymous
"Session ended". The same goes for a card going **suspended**. It's polite
rather than urgent: it waits for a gap instead of cutting across what you were
reading. A card that was already suspended when you reopened switchboard stays
quiet — that's how you left it, not something that just happened.

## Carrying on in a plain terminal

If switchboard ever gets in your way, you can pick up the same conversation in
an ordinary terminal window in a few seconds. Right-click a session (in the
Sessions list, on the strip, or on its tab), or select it and press
**Shift+F10**, and choose:

- **Copy conversation ID**: copies the AI's own ID for the conversation this
  session would carry on if you restarted it, which is nearly always the one it
  is in now. Handy for pointing another tool, or another session, at it.
- **Copy resume command**: copies one line that goes to the session's folder and
  reopens the conversation there. Paste it into a terminal and press Enter.
  For Claude Code the line ends in `claude --resume <ID>`; for Codex it ends in
  `codex resume <ID>`.

Hover over either item to see exactly what it will copy.

**Close the session in switchboard first.** If the session is still running
here and you reopen its conversation in a terminal as well, two copies of the
AI are writing to the same conversation at once. Closing the session does not
lose anything: the conversation stays on disk, and in History.

**Which terminal the line is for.** On Windows it is written for **PowerShell**
(what Windows Terminal opens by default), and works in both Windows PowerShell
and PowerShell 7. It looks like
`Set-Location -LiteralPath 'C:\Projects\my app'; if ($?) { claude --resume … }`.
On a Mac or Linux it is written for **bash, zsh or fish**:
`cd '/home/you/my app' && claude --resume …`. The folder is quoted so that a
space, a quote mark, `$`, `&`, `;` or anything else in its name is read as part
of the name and never as a command. If the folder has gone, the line stops
before it starts the AI.

It is **not** for the old Command Prompt (`cmd`): paste it into PowerShell
instead. Pasted into Command Prompt by mistake it does nothing at all
(`'Set-Location' is not recognized`), and the same goes for Git Bash on Windows
(bash reports a syntax error), rather than starting the AI in the wrong folder.

**On Windows, some folder names get no command.** If the folder's name contains
`&`, `^` or `%`, Command Prompt would read part of the name as a second command
if the line were pasted there, so switchboard does not offer the line at all.
**Copy resume command** is greyed out for that session and its tooltip says so;
**Copy conversation ID** still works, and `claude --resume <ID>` typed in that
folder does the same job. Spaces, brackets, apostrophes, `!`, `;`, `$` and
accented or non-Latin letters are all fine. On a Mac or Linux every folder name
gets its line.

If PowerShell
says that running scripts is disabled when it gets to `claude`, that is
PowerShell's own setting for the `claude` you installed with npm, and happens
whenever you type `claude` there, not only with this line.

**When they are greyed out.** Both items are greyed out until the session has a
conversation. For Claude Code that is once you have sent it its first message.
(A Codex session has an ID from the moment it starts, so its items are offered
straight away; before its first message there may be nothing for
`codex resume` to open yet.) **Copy resume command** is also greyed out for an
AI switchboard does not know a resume command for (only Claude Code and Codex
have one so far), for the Windows folder names above, and in the rare case
that the folder's name or the ID cannot be put safely on one line. The item's
tooltip says which.

## Putting sessions in the order you want

The Sessions list starts out in the order you opened things, which is rarely the
order you *think* about them in. Drag a session up or down and it stays where
you put it.

- **With the mouse:** pick up a session's row and drag it over another row in
  the same group: over its top half to go above it, over its bottom half to go
  below. A line shows where the row will land. Let go. The line is not always
  beside the pointer: a session stays under the one that started it, and no row
  goes above a pinned one, so the line is at the nearest place it can go. No line
  means that nothing would move.
- **Without the mouse:** press **`Ctrl+Alt+↑`** / **`Ctrl+Alt+↓`** while you're
  in the session. The same two commands are in the command palette as *Move
  session up/down in its group*. (They used to be on the right-click menu as
  well; that menu is now the same short one wherever your sessions are
  listed.) Either way, the new position is
  [read out](06-keyboard.md#shortcuts-that-move-things-say-what-they-did) —
  *"trading-app is now 2 of 5 in Backend"*.

The order is saved with your workspace, so it's still there next time you open
switchboard. It's also what `Ctrl+1`…`Ctrl+9` counts against, for the sessions of the
[project on screen](07-workspace.md#a-workspace-for-each-project), so arranging the
list is a way of choosing which session is `Ctrl+1`.

A few things worth knowing:

- **You're ordering one group at a time.** Dragging a session onto a *different*
  group still means what it always meant — it joins that group. It arrives
  as the **last** one there (pinned sessions still go to the front); drag it
  again once it has arrived if you want it somewhere else. The same goes for the
  **Ungrouped** list, and for the automatic folder groups: each keeps its own
  order.
- **A new session goes to the bottom** of a group you have arranged. Nothing you
  already put in order moves out of the way for it.
- **Pinned sessions still come first.** This is the one rule your arrangement
  doesn't beat: a [pinned](#pinning-a-session-you-always-want-to-find) session
  stays at the top of its group. You can reorder freely among the pinned ones
  and freely among the rest, but you can't drag an ordinary session above a
  pinned one — it stops just underneath, and `Ctrl+Alt+↑` says it is still
  where it was. If you want it higher, unpin the one above it.
- **Nothing reorders itself.** A session needing your attention gets loud — a
  tinted row, a colored bar, a place in the `Ctrl+Space` queue — but it does not
  jump the list. Where you put a session is where it stays.

## Sessions under other sessions

**A session that was started for another stands one step in, under it.** That is the only rule:

- a session you [sent work to](20-dispatch.md) is under the session you sent it from,
- in the work of a project's [PM](26-projects.md#in-the-sessions-list), a review is under the
  item it checks.

What goes with it:

- **Fold them away with the small arrow** on the row above. Everything under that row is
  put away, however deep. Each arrow folds only its own row, and it is still
  folded after a restart. **Collapse everything** and **Expand everything**, in
  the list's **⋯** menu, take these arrows along.
- **A folded row tells you when something under it needs you**: "1 session under
  it needs you". Open the arrow to see which.
- **When you close a session that has others under it, they stay.** They move up
  one level, to where the closed one stood.
- You can drag a row above or below the others under the same session. Dragging a
  row takes what is under it along. Drag it further than that, and it goes to the
  first or the last place under its session; the line shows which.
- **It goes with the session it is under**, also into a
  [group](07-workspace.md#groups). It can't be put in a group of its own.
- **Pin** a session and what is under it comes to the top with it. Pin one that
  is under another, and it leaves its place and stands at the top by itself.
  In a project it stays with the project's work, and goes first there.

The tree is about where a row is drawn. It does not change what a session may
read, message or close. [**Close finished worker
sessions**](26-projects.md#closing-finished-worker-sessions) still closes only the sessions
that very session started.

## Helpers under a session

When Claude splits up its work inside one session, it starts *helpers* (it calls them
subagents). The session's row then has a line such as **3 helpers: 2 working · 1 done**. Click
it, and each helper has a slim line of its own under the row; click again to put them away.
More about them: [Watching a session's helpers](26-projects.md#watching-a-sessions-helpers).

## Pinning a session you always want to find

Some sessions are the ones you keep coming back to all day. Pin one and its card
stays on screen, whichever project you are looking at, and switchboard stops
letting anything shuffle it out from under you.

Right-click a session in the Sessions list and choose **Pin session** (or press
**`Ctrl+Alt+P`** while you're in it, or find **Pin / unpin session** in the
command palette). A 📌 appears on its row. The same gesture unpins it. Any session
can be pinned.

A pinned session:

- **stays on screen in every project.** Pinned cards sit together in a strip down
  the right side of the main window, the **pinned area**. Going to
  [another project](07-workspace.md#a-workspace-for-each-project) swaps everything
  beside it; the strip keeps its place and its size. Drag its edge to make it
  wider or narrower. With more than one pinned session, the cards sit one above
  the other. With nothing pinned, there is no strip. If you would rather have
  pinned cards among the project's own cards, there is
  [a setting for that](10-settings.md#where-pinned-cards-sit).
- **never switches project when you click it.** It is already on screen, so you
  just go to it.
- **sorts to the top** of the list, so it's always in the same place. If the
  session belongs to a group, it sorts to the top *of that group* — pinning
  promotes it, it never pulls it out of the group you filed it under, and it
  never reorders the sessions around it — including an order you arranged
  yourself, which it sits on top of rather than scrambling. On a workspace with
  no groups, which
  is the usual one, that means the top of the list outright.
- **comes first for `Ctrl+1`…`Ctrl+9`**, in a group or not: the pinned sessions
  are counted first, then those of the project on screen. With one session pinned,
  it is `Ctrl+1` in every project.
- **doesn't scroll away.** Once you have more sessions than fit, the list
  scrolls — and a pinned session stays parked at the top of it while the others
  slide underneath. Pin two and they park as a pair, in the order they're in.
  One caveat once the list has group cards in it — whether you made them or
  switchboard did, since two sessions in one repo
  [group themselves](07-workspace.md): a pinned session sticks to the top *while
  its group card is on screen*. Scroll past the whole card and its pinned
  sessions go with it, because pinning promotes a session inside its group rather
  than lifting it out of it. With no groups at all there's no caveat: it's on
  screen wherever you scroll to.
- **survives Close all sessions.** See below.

[Grid, Focus and Queue](07-workspace.md#arranging-the-whole-workspace) leave pinned cards alone.
You can still collapse a pinned card yourself, with the **▁** on its card. It then
stays away in every project until you click its row, or until it comes back by
itself because the session needs you. Pinning a session that is folded away brings
its card on screen.

**Unpin it and its card goes home**, to its own project's workspace. If that
project is not the one on screen, the card leaves the screen, and you find it the
next time you go there. The session keeps running.

A pinned session you [popped out](07-workspace.md#pop-out-windows) stays in its own
window. Dock it back and it goes to the strip.

A file or a **Changes** panel you open from a pinned session is not pinned with it. It
belongs to the project that was on screen when you opened it, until you unpin the
session.

> **Coming from an older version?** Pinning used to be about the list only. What you
> had pinned is still pinned, so those cards are on screen in every project the first
> time you start this version. A notice at the top says how many there are. Unpin the
> ones you don't want there.

## Closing a session

Click the **✕** on the card's tab, or **middle-click the tab** (press the mouse
wheel on it), as you would in a browser. Because this ends the session *and*
forgets it, switchboard asks you to confirm first, whichever way you did it.
A closed session does not come back next launch.

Changed your mind with the wheel already pressed? Move the pointer off the tab
before you let go, and nothing happens.

### Closing all of them at once

The command palette has **Close all sessions (keeps pinned ones)**. It asks
once — not once per session — and tells you how many it's about to close and
how many pinned ones it's keeping. Pinned sessions are left running.

If closing them would leave one of a project's worktrees with no session, the
question also lists those worktrees and offers to remove them (every box starts
unticked). See [Projects](26-projects.md#closing-many-sessions-at-once-close-all-close-others).

There's deliberately no shortcut for it: closing everything is not something
you should be able to do by mistyping a chord.

## Sessions can see each other

Every session you open can find out about the others. You don't switch anything
on and there's nothing to configure — ask a session about another one in plain
English and it can go and look.

There are three things a session can find out:

- **Which sessions are open** — their names, the folder each one is working in,
  and whether it's busy, waiting or finished.
- **What another session has been doing** — the recent part of its
  conversation, including the prose it wrote and the tools it ran.
- **What another session has changed** — the edits it has made in its own
  project folder that aren't committed yet, as a diff.
- **Everything another session would need to carry on** — the handoff described
  in [Handing one session's work to another](#handing-one-sessions-work-to-another)
  below. A session can ask for that itself, without you dragging anything.
- **Notes other sessions have left** — see [Shared
  notes](#shared-notes) below.

So you can say things like *"what has Homebrew been working on?"* or *"look at
the changes PropaneMon made and tell me if they'd break my build"*, and the
session goes and reads it rather than making you copy anything across.

Name the other session the way it's named on its tab. If two sessions happen to
share a name — two checkouts of the same repo is the usual way that happens —
you'll be told they're ambiguous and shown both, rather than being given a
confident answer about the wrong one.

**What it deliberately can't do:**

- **Reading never changes anything.** Looking at another session doesn't touch
  its files or its conversation. Sending it a message is the one exception, and
  it has its own rules — see [Sessions can message each
  other](#sessions-can-message-each-other) below.
- **It reads recent work, not everything.** Conversations get very long, and
  handing one session another's entire history would fill up its head and leave
  no room to think. So you get the recent end, and the session is told plainly
  that there was more.
- **Very long individual messages are shortened**, and a huge diff is cut off.
  A session is always warned that shortening can happen, so it doesn't mistake
  a clipped tool output for the whole story — though for that particular kind of
  clipping it can't be told exactly where. When *earlier activity* is dropped,
  or a diff is cut, it is told outright.
- **Brand-new files that have never been added to git don't show up** in a diff
  — that's how git itself works, and the session is reminded of it.
- **A session can have at most four of these requests going at once.** One
  session normally asks one thing at a time; it takes several helpers working in
  parallel to hit this. The fifth is turned away with a note to wait for one to
  finish, rather than piling work onto the app while you're using it.
- **A look at another session's changes gives up after ten seconds** and says
  so. That only happens on an enormous change set or a disk that has stopped
  responding.

If a session says it can't reach switchboard, look at the **switchboard** row
in that session's `/mcp` panel — see
[MCP servers](17-mcp-servers.md#the-switchboard-server). Everything else in the
session keeps working normally either way; this is an extra, and it never gets
in the way of the work.

## Sessions can message each other

A session can also **send a message to another one** — to pass on something it
found, ask a question, or hand over a piece of work. You can ask for it in plain
English (*"tell PropaneMon the regulator is the fault"*), or a session may
decide to do it on its own.

**By default, nothing is sent without you.** The message lands in the other
session's prompt box as a highlighted block that says **From @** and the name of
the session that wrote it. It just sits there until you decide:

- **Press Enter** to send it. Anything you've typed in the box goes along with
  it, after the message — so you can add *"do this, but skip the second part"*.
  The session that receives it is told the message came from another session and
  that you passed it on.
- **Click the ×** on the block to throw it away. Nothing is sent.

This is on purpose. Two sessions that could make each other act without you
could keep answering each other for ever, spending your usage while nobody is
watching. Needing your Enter is what stops that.

A few details keep that Enter honest:

- A message that appears **a moment before** you press Enter on your own prompt
  isn't sent with it — you haven't read it yet. It stays in the box for your
  next Enter.
- If what you typed is a **slash command** (like `/compact`), the command goes
  on its own and the messages stay waiting.
- Messages can't contain hidden control characters — the kind that could make
  text display differently from what is actually sent. A session that tries is
  told to send plain text.

### How you know one is waiting

You don't have to be looking at a session to find out it has a message.

- **The Sessions list** shows a small number on that session's row (or on its
  pill, if your sessions are listed across the top) —
  whether the session is open, collapsed, hidden, or showing its Changes tab.
- **The group heading** shows a "waiting" count too, so a collapsed group still
  tells you there's something inside it.
- **The session's own Session tab** shows the same number when the session is
  open but you're on one of its other tabs.

(If you've hidden the sessions list altogether, none of these are on screen —
open it again to see them.)

They all disappear when the messages do — sent or thrown away.

A message from another session **never** flashes, makes a sound, or pulls the
session in front of what you're doing. Those are reserved for a session that
needs *you* — a question, or a permission. Another session leaving you a note
can wait until you look. It also means no session can make your screen jump by
messaging one of your other sessions.

A session can have up to 10 messages waiting; after that, the sender is told to
wait until you've dealt with them.

### Letting a session take messages without asking

For a deliberate pipeline — one session hands finished work to the next — you
can let a session take messages straight away. Open that session's **⋯** menu
and tick **Accept messages from other sessions automatically**. It's off for
every session until you turn it on, and it stays on across restarts.

Even when it's on, a message is held for you instead of sent when:

- the session is **waiting on you** — asking a question or wanting a permission;
- it has already taken **5 messages in the last 10 minutes** — so two sessions
  that both have it turned on can't keep messaging each other in a loop.

A message sent automatically is marked that way, so the session receiving it
knows nobody reviewed it.

### A message to a session that has ended

If the other session has **ended** — it finished, stopped, or crashed, and its
card says **Session ended** — a message sent to it isn't turned away. It waits
on that session's card instead. The card says so under its buttons:

> **1 message waiting from api-refactor**
> Not sent. Resume this session and it waits in its prompt box until you press Enter.

Nothing happens to it by itself. switchboard doesn't restart the session
because a message arrived, and doesn't send the message for you:

- **Press Restart** (or **Resume**, on a card switchboard paused when you last
  closed the window) when you're ready. The message is then waiting in the
  session's prompt box, under the usual **From @** heading, exactly like any
  other message from a session. **Press Enter** to send it, or click its **×**.
- **Click Discard** on the card to throw the waiting messages away without
  restarting anything.

This is true even for a session you've set to **accept messages from other
sessions automatically**: a message that arrived while it had ended still
waits for your Enter after you restart it.

Waiting messages are kept if you quit switchboard, and the same limit of 10
applies. When you open switchboard again, sessions on screen start up again
as they always do; the message is then in that session's prompt box, still
waiting for your Enter. A session that stays paused shows the waiting line on
its card. The **Sessions list** shows the waiting count on the row as usual.

A session can still send a message to a paused card after you reopen
switchboard — for example one whose session had ended before you quit. When a
session asks for the list of other sessions, a paused card is in it and is
called **exited**, the same as one that ended while switchboard was open. The
sending session can name it by its name, or by the id the list gives it, and
the message waits on that card exactly as above. If two cards have the same
name, the sending session is told the name fits more than one session and is
asked to use the id instead; switchboard never picks one for it. A paused card's
earlier output can't be read by another session until you resume it.

### What the sending session is told

The sending session always finds out what happened: whether the message is
waiting for you, was sent, or couldn't be delivered (it was closed while the
message was on its way, or there's no window open to show it). If the other
session has ended, the sender is told its message will wait until you resume
that session, and that it has not been sent. It's told not to wait for a reply
— nothing comes back automatically. If you want the answer, look at the other
session, or ask the first one to read what the other has been doing.

## Shared notes

Sessions can also leave **notes** that they all share. (The tools a session uses
for it are called *blackboard*: that's the same thing.) A
session leaves a note under a short name it picks — *build-status*,
*schema-decision* — and any other session in the workspace can look that name up
later, ask which notes there are if it doesn't know what to look for, or take a
note off once it's no longer needed.

This is for the case where you've deliberately set two or three sessions up to
work in sequence: one finishes a piece and leaves the result where the next one
will find it, without you carrying it across.

**Nothing is delivered and nobody is interrupted.** A note doesn't appear in
anyone's prompt box, nothing is sent, and no session is told it's there — it
just sits until another session goes looking. That's the difference between a
note and a message: [a message](#sessions-can-message-each-other) waits for your
Enter because it's aimed at someone, and a note is aimed at whoever comes
looking.

A session reading a note is told who left it and when — and if that session has
since finished, it's told that too, so it doesn't try to go back and ask a
session that's no longer there.

**Good to know:**

- **The shared notes are cleared when you quit.** They're for work in flight, not a
  filing cabinet. If something matters tomorrow, have the session write it into
  the project.
- **Notes are capped**, and a session trying to leave something too big is told
  so plainly rather than having it quietly cut in half. The same goes for
  leaving too many.
- **Using the same name twice replaces the note** — and *any* session can replace
  *any* name, not just the one that used it first. That's deliberate: it's how
  a session keeps a running status up to date. A session reading a note is
  always told who left the version it's holding, so it can tell.
- **A session can also take a note off**, and that's permanent —
  switchboard can't bring it back. Like replacing, *any* session can remove
  *any* note, not only the one that left it. The session doing it is told
  exactly what it removed and who had left it, so if it takes the wrong one it
  can say so and name what's been lost.
- **A session that goes looking for a note that's been taken off is told so** —
  including which session took it and when. That matters more than it sounds:
  without it, a session waiting on a note that somebody deleted would be told
  it simply hadn't arrived yet, and would sit there waiting for something that
  was never coming. Switchboard remembers the last hundred notes that were
  removed, which is plenty for work in flight.
- **The room is shared, so one session can fill it.** A session that leaves a
  great many notes can use up the room, and then another session's attempt to
  leave one is refused — with an explanation, not silently. When that happens the
  refusal now says how to fix it: take a note off that nobody needs any more,
  and there's room again. Before, it stayed full until you quit.

## Handing one session's work to another

Reading another session's work is one thing; **handing a session everything it
needs to carry on** is another. That's what the **context** chip is for.

Every running session has one, in its header next to the status. Drag it onto
another session's prompt box and let go.

**You don't have to drag.** There are two other ways to start the same thing,
and they end in the same place:

- **Click the chip** — or Tab to it and press **Enter** or **Space**. A small
  list opens: *Hand this session's context to…*, with every other running
  session in the order the sessions list shows them. Sessions that are paused,
  never started or have ended aren't listed: they have no prompt box to put it
  in. Pick one with the mouse, or with the arrow keys and **Enter**. **Esc**
  closes it without doing anything.
- **From the command palette.** Press **`Ctrl+Shift+P`** and type *hand*, then
  choose **Hand this session's context to…**. It works on the session you're
  in, and opens the same list. It's greyed out if that session isn't running
  (there's nothing to hand over yet) or if no other session is running.

When you pick a session, the app switches to it — bringing it to the front if
it was behind another tab, and back to its conversation view if it was showing
something else — and the same question a drop asks appears there.

You'll be asked what to hand over, with a rough size beside each choice:

- **Last response** — the last thing that session said, and the last thing it
  did. Small. Good for *"here's what it just told me, what do you think?"*
- **Summary handoff** — the goal it was given, what you asked for along the way,
  its plan, the files it touched, what it has been doing recently, and where it
  left off. This is the default, and it's the one to reach for when you want
  another session to pick the work up.
- **Full excerpt** — the recent end of the conversation as it happened, prose
  and tool activity together, rather than summarised. Usually *smaller* than the
  summary handoff, which covers the same ground plus everything else.

The sizes matter, which is why they're shown. Everything you hand over gets
read by the session receiving it every time it takes a turn, so a large excerpt
costs that session room to think — and costs you usage. The numbers let you see
that one option is ten times another before you pick it, rather than afterwards.

**Nothing is sent by choosing.** What you pick appears in the other session's
prompt box as a block you can read, the same way a message from another session
does. It sits there until **you press Enter** in that session — and anything you
type goes with it, so you can add *"carry on from here, but skip the tests"*.
Click the **×** to throw it away instead. **Cancel** closes the dialog and
leaves both sessions exactly as they were.

### What it tells you that you might not think to ask

- **How much it actually read.** Long conversations are read from the recent end
  only. When that happens it says so — in the dialog, and again in the text the
  other session receives — instead of handing over a partial account that reads
  like the whole story.
- **When there's nothing there.** An option with nothing behind it is marked
  *nothing recorded* rather than being hidden or shown as though it were full. A
  session you've just opened has nothing to hand over yet, and that's what it
  will say.
- **That nobody wrote it.** The handoff is assembled from the transcript
  mechanically — it reports what the conversation *contains*, not what it meant.
  The text says so, so the session reading it treats it as notes rather than as
  a briefing from a colleague.

### Forking a session (experimental)

Handing over a handoff gives the other session a *summary*. Forking gives it the
**whole conversation** — everything the first session has been told, word for
word — and then the two carry on independently.

It's off until you turn it on. When it's off there's nothing to click: the menu
entry isn't there at all, rather than being there and greyed out.

To use it, press **`Ctrl+,`** for Settings, turn on **Fork sessions** under
**Advanced**, then open a session's **⋯** menu and choose **Fork into a new
session**. A new session opens that
already knows everything the first one does.

A few things worth knowing:

- **The original is not touched.** It isn't paused, changed, or interrupted, and
  nothing is added to its history. You can keep working in it while the fork runs.
- **They diverge from that moment.** The fork inherits the conversation up to the
  point you forked it, and after that they know nothing about each other. Telling
  one something doesn't tell the other.
- **The fork opens in the same project folder**, as a new session beside the one
  it came from.
- **You need to have actually talked to it.** A session that has only just
  started has no conversation to fork yet, so the menu entry stays hidden until
  it has one.
- **It costs what a long conversation costs.** The fork carries the entire history,
  so every turn it takes is priced like a turn in the session it came from — not
  like a fresh start. If you only need "here's what I worked out", the **context**
  chip above is the cheaper tool, and usually the right one.

**Why it's marked experimental.** This one leans on behaviour of the Claude
command-line tool that isn't written down anywhere — it was worked out by
measuring what the tool actually does, and a future version could change it
without saying so. It has been tested and it works; the label is there because
"we measured this" is a weaker promise than "this is documented", and you deserve
to know which one you're relying on. If a future update breaks it, switch it off
and nothing else about your sessions changes.

### A session can ask for the handoff itself

Dragging the chip is you deciding to hand work over. A session can also ask for
the same handoff **on its own, mid-task** — say *"pick up where PropaneMon got
to"* and it will go and fetch one rather than asking you to drag anything.

It's the same three choices, in the same words: the summary handoff unless it
asks for something else, and it can ask for just the last response or the recent
excerpt instead. What it gets back is the same document you'd have handed it,
including the line saying how much of the conversation was actually read and the
note that nobody wrote it.

Two things worth knowing, because they're different from the drag:

- **Nothing appears in your prompt box.** This is one session reading another,
  so the handoff goes straight into the asking session's own thinking. There's
  nothing for you to press Enter on — and nothing is sent *to* anyone. Handing a
  session a message still needs you, exactly as before.
- **A session that hasn't done anything yet says so.** It won't be handed a
  blank document that looks like a real one. If it asked for one of the smaller
  choices and there's nothing there, it's told the fuller handoff may still have
  something — and if the whole handoff is empty, it's told that too, so it
  doesn't go round again for the same nothing.
- **It knows the difference between "nothing happened" and "I couldn't read
  it all".** On a very long conversation, only the recent end is read; if
  nothing turns up in that part, the session is told plainly that this is about
  how much could be read, not about what the other session has done.

### Good to know

- **Drag it onto a different session.** Dropping a session's own chip on its own
  prompt box is refused — it would just be handing a session a summary of what
  it already knows.
- **Only running sessions have a chip.** A suspended one has no conversation to
  read yet; start it first.
- The session you drag *from* keeps everything. Nothing is moved or cleared.

## Good to know

- **Clicking a session in the list takes you to it, wherever it is.** The same
  goes for its tab pill, its row in Events and **Go to** *session-name* in the command
  palette. Its pane becomes the one you're working in and flashes briefly in the
  accent colour, so your eye goes straight to it. If the session is in a pop-out
  window, that window comes to the front (see
  [Pop-out windows](07-workspace.md#pop-out-windows)). If your system is set to
  reduce motion, the outline stays still for a moment instead of fading. A
  session that jumps forward on its own because it needs you does not flash. The
  flash is only for sessions you picked.
- Quitting the app while sessions are mid-task pops up a warning listing them,
  with **Quit anyway** and **Cancel**. Cancel is the default.
- Closing a session clears its entries from Events.

---

[← Back to Contents](contents.md)
