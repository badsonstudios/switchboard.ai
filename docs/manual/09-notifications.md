<p align="right"><a href="contents.md">☰ Contents</a></p>

# Notifications & events

> Status: draft

The point of switchboard is knowing *which* session needs you without being
nagged about the ones that don't.

## The Events drawer

![The Events drawer open on the right, with one session waiting for permission and one that has finished](img/events-drawer.png)

On the right-hand edge of the workspace there's a narrow **tab** with a number
on it. That number is how many sessions are waiting on you. Click it and a
drawer slides out over the workspace with one entry per session, showing its
latest state — never a scrolling log you have to keep up with. Each entry shows
the session's name and task label, so you know what it is without decoding an
ID.

- **Click an entry** to jump straight to that session.
- **✕** dismisses it. The entry goes, and the tab's number drops by one. For a session that
  **crashed** or keeps failing, and for a review that came back, every other count drops too: at
  the foot of the Sessions list, on the heading of its project, on the taskbar icon. An **approval** or a
  **question** that is still open stays in those counts until you answer it.
- Entries use the same words as the Sessions list: **approval** (Claude wants
  permission to run something), **question** (Claude has asked you something),
  **crashed**, or **waiting** (it finished its turn). A finished session relaxes
  from **waiting** to **calm** once you've looked at it.
- A session whose turn is over but which is still running something it
  started (it says **background**) has **no entry** until that job ends: it
  is not waiting for you yet.
- When nothing is outstanding it says **Nothing to deal with right now**.

**Dismissing is not answering.** It takes the item off your plate; it does not
tell Claude anything. If the session is genuinely still waiting — a permission
it's holding, a question it asked — its row in the Sessions list goes on saying
so in the status color, **N need you** still counts it, and the session itself still
shows the ask. Only Events, `Ctrl+Space` and the number in the bar at the bottom of the window, which
counts what `Ctrl+Space` walks through, leave it out. If it asks again, its entry comes back.

Closing a session clears its entries. So does starting it again: a **crashed**
entry goes as soon as a fresh session takes its place, whether you restarted it
yourself or just came back to the card.

### Three ways to open it, and four to close it

| | |
|---|---|
| **Click the tab** | on the right edge, vertically centered |
| **`Ctrl+E`** | from anywhere except inside a text box |
| **The command palette** | `Ctrl+Shift+P` → "Show or hide the events drawer" |

To close it, use whichever you reach for first:

| | |
|---|---|
| **The ✕** | top right of the drawer, next to the word **EVENTS** |
| **`Esc`** | |
| **Click the tab again** | |
| **`Ctrl+E`** | |

All four do the same thing, including putting your cursor back where it was
before you opened the drawer. The ✕ is there because the edge tab looks like a
way *in* — it's easy to open the drawer and then hunt for the way back out.

The drawer **sits on top of** the workspace rather than pushing it aside, so
opening and closing it never moves your sessions around. It's also not a dialog:
the sessions behind it keep running and stay clickable, and `Tab` walks out of
it normally.

It starts closed every time you launch. That's deliberate — it used to be a
permanent column down the right-hand side, and it was taking up room the session
grid wanted in every layout.

### Reading the tab without opening it

The tab is doing three jobs while it's shut:

- **The number** is how many sessions are waiting on you — the same number
  `Ctrl+Space` walks through, and the same one in the status bar.
- **Its color** is the *most urgent* thing waiting. A session blocked on a
  permission tints it differently from one that's merely finished.
- **A small dot** appears when there's a notice inside — an update, an offer to
  restore a pop-out layout, or a provider incident (see below). Something is in
  there that isn't a session.

If you use a screen reader, all three are read out in the tab's name — "Events ·
3 sessions waiting · 1 notice" — so none of it depends on seeing a color. And a
notice that turns up while the drawer is closed is announced as it arrives, so
you don't have to keep opening the drawer to check.

### The count in the status bar

The bottom-right of the window carries the same count, permanently: **"3
waiting"**, next to the session count. It never moves and never needs opening,
so "is anything waiting on me?" is answerable with a glance even when the drawer
is shut and the tab is off the edge of your attention.

## The drawer is a to-do list, in order

Entries aren't listed newest-first — they're listed **in the order you should
deal with them**:

1. **approval** — Claude is blocked on your answer.
2. **question** — Claude has asked you something.
3. **crashed** — the session died.
4. **waiting** — finished, and you haven't looked yet.

Within each group, whoever has been waiting longest is higher up. Sessions
you've already reviewed (**calm**) sink to the bottom and go quiet — the row
settles a shade into the background and its title is written in the softer grey
the app uses for secondary text. They're history at that point, not work. Quiet,
but still readable: the title, the session's task and the word **calm** are all
held to the same legibility floor as the rest of the app. (The timestamp in the
corner is deliberately fainter than that, here and everywhere else.)

The entry marked **next** is where **`Ctrl+Space`** will take you; press it
again and the marker moves down to the following one. Clicking an entry counts
the same way, so the shortcut won't bounce you back to something you just
opened. See [Keyboard & commands](06-keyboard.md) for the full walk-through.

### A session you've told to stay quiet

If you've set a session's interrupt setting to **Never jump, skip the queue**
([Organizing your workspace](07-workspace.md#when-a-session-interrupts-you)),
its entries still appear in the drawer — the drawer is the log — but it is never
marked **next** and `Ctrl+Space` walks straight past it. That's the difference
between the log and the to-do list.

### Answering a permission without leaving the drawer

When a session is waiting for your permission, its entry shows what it wants to
do (the tool, and the command or file it's about) plus three buttons:

- **Allow** — let it run this one thing.
- **Allow all** — let it run this, and anything else it asks for, until the
  session restarts. This is the same as **Allow all (this session)** on the
  session's own approval bar.
- **Deny** — refuse. Claude is told no and carries on without it.

Nothing else moves when you press one. The session isn't brought forward,
whichever session you were working in stays where it was, and the drawer stays
open. That's the point: you can clear three waiting sessions from here without
losing your place.

Each entry's buttons answer only its own session. Denying one session leaves
another session's request waiting for you. If a session is waiting on more than
one thing, the entry shows the oldest and says **+1 more** (or however many).
**Allow** and **Deny** work through them one at a time. **Allow all** answers
all of them at once.

### When a session has asked you questions

Sometimes Claude doesn't need permission, it needs an answer: "which colour?",
"which of these files?". The entry then says **2 questions waiting** (or
however many). Click that to expand the list and read what was asked, with the
choices offered. Nothing is answered by reading it, so you can come back later.

To answer, press **Answer in session**. That opens the session, where the
question panel lets you pick. The drawer doesn't answer questions itself: a
question needs your actual choice, not just a yes.

### When a session keeps hitting the same failure

A session can look busy for an hour while it gets nowhere: it runs the tests,
gets the same error, changes a line, and runs them again. Its ring keeps
spinning, so nothing else tells you. switchboard watches for that, and when
it sees it, it adds **one quiet entry** to the drawer:

> **Alpha** — Same failure 8 times in the last 20 minutes
> `FAIL src/sum.test.ts > adds [66ms]`
> **Peek** · **Stop**

The grey line is the error it keeps getting, copied from the session's own
output (one line, shortened if it's long).

- **Peek** opens the session at the last time it failed, so you can see what
  it's doing before you decide anything.
- **Stop** stops the session's turn, exactly like the session's own **■ stop**
  button. Nothing else is stopped.

That's all it does. **switchboard never stops, retries or redirects the
session on its own** — it only tells you. The entry makes no sound and no
pop-up; it sits in the list (and **Ctrl+Space** can walk to it) like any other
entry. The Sessions list counts its session apart, as **"1 keeps failing"**.

**What counts as "the same failure".** The same command (for a shell command,
the command line itself), failing with the same first error line, again and
again. Things that change from run to run without meaning anything (times,
dates, how long it took, process numbers, temporary folder names, long ids) are
ignored when comparing two errors. Other things the session does in between,
such as editing files, don't reset the count. It starts again from zero when
that command succeeds, or fails with a *different* error, because either one
means the session got somewhere.

**When it goes away.** When that command succeeds or fails differently, when
the turn ends (finishes, or you press Stop), when you close the session, or
when you press **Dismiss**. After a Dismiss it doesn't come back for the same
run of failures; it can come back if the session starts a new one.

**Changing or turning it off.** **Settings ▸ Notifications ▸ A session going in
circles.** Pick 5, 8 (the default), 12 or 20 times in a row, within 20
minutes, or untick the box. Turning it off removes any entry showing.

### Showing less: All · Needed · By session

The three buttons under the drawer's heading change what's listed:

- **All** — everything, in to-do order (the list described above).
- **Needed** — only the entries still waiting on you. Sessions you've already
  looked at (**calm**) are hidden, unless one still has a question or
  permission open, in which case it stays so its buttons stay in reach.
- **By session** — everything, but in the same order as your Sessions list
  (pinned first, projects together) instead of by urgency. Use it when you're
  looking for a particular session rather than for the next job.

Your choice sticks while the app is open, even when you close and reopen the
drawer. The app starts on **All** each time you launch it.

## Needs you: everything that waits, in one place

When a session asks for permission or asks you a question, a yellow block called
**Needs you** appears at the top of the Sessions list. It has one line for each request,
from **every project**, also the ones that are not on screen. The oldest is at the top. When nothing waits, the block is
not there.

Each line shows the project's colour and name, the session, and what is asked, such as
**Allow Bash: npm ci**. A session in a folder that is in no project has a line too, with
only its own name.

**Click a line** to open it right there:

- **A request for permission** shows the command, or the change to a file (the old text in
  red, the new text in green), with **Allow** and **Deny**.
- **A question** shows its choices. Pick one and press **Send answer**.

Your screen stays as it is: answering here doesn't take you to the session or to another
project. Click the line again to close it without answering.

**Open session** is on every line. It takes you to that session, and to its project, with
the request in its usual bar above the prompt box. Go there for the full diff, to allow
everything, to deny with feedback, or to reply in words.

Good to know:

- **It is the same request as in the session.** Answer it here, in the session, in the PM
  session or in Events, and it is gone from all of them. It also goes when the session is
  closed, or when [the five minutes](04-approvals-and-autonomy.md#you-have-five-minutes-and-the-list-shows-it)
  for a permission run out. A question waits as long as it takes.
- **You can't allow what you can't see.** When the command or the change doesn't fit, or
  part of it is scrolled out of sight, **Allow** is dimmed. **Read all of it** opens the
  whole request in a window, with its own **Allow** and **Deny**. **Deny** always works.
- **The buttons do nothing for a blink** when a line has just opened or has just moved, so
  that a click meant for something else can't answer it.
- **Only requests and questions are listed.** Everything else that is your move has other
  words: see [Waiting for you, and what else calls you](#waiting-for-you-and-what-else-calls-you).
- **It is part of the list on the left.** With the sessions
  [across the top](07-workspace.md#listing-sessions-across-the-top-instead), or with the
  list put away, use the Events drawer.

## Waiting for you, and what else calls you

**Needs you** means one thing: a session asks for permission or asks you a question. Until you
answer, it can't go on. With nothing to approve and nothing to answer, the words are not there.

What else is your move says what it is:

| You see | What happened | What to do |
|---|---|---|
| **waiting for you**, on a session | It finished its turn | Read it, and write what comes next |
| **waiting for you**, on a session, and its name is bold | [A review you sent for](20-dispatch.md) has come back | Open the session and read it |
| **waiting for you**, on an [item](26-projects.md#when-an-item-needs-you) | Its PM left something for you: steps to do, a pull request to merge, a sign-in, or work you put on hold | Do what it says, then tell the PM |
| **stuck**, on an item | Something broke: its finish command did not get through, its worktree is gone, or Claude does not have its start command | Read the reason, put it right, then tell the PM |
| **crashed** | The session ended by itself | Open it and press **Restart** |
| **keeps failing** | The session runs into the same error again and again | Open it. [Peek and Stop](#when-a-session-keeps-hitting-the-same-failure) are in Events |

They are counted apart, too: **2 need you**, and beside it in smaller letters
**1 stuck · 3 waiting for you**. You see that at the foot of the Sessions list, or on the first line of
the strip. A project's heading and a folded PM say it for their own.

**Point at a count** to read which ones it means, and why. **Click it** to go to the first one:
an item is shown on its PM's board, a session opens. **With the keyboard**, press `Tab` from the
heading or from the folded PM's row. The same list opens under it, and `Enter` goes there.

**A session that only finished its turn is not in these counts.** It is in
[**N finished**](02-sessions.md#which-ones-need-you-and-which-have-finished) until you have looked at it.

## Awaiting PRs: the pull requests that wait on you

When there are open pull requests from your work, a second block called **Awaiting PRs**
stands at the top of the Sessions list, under **Needs you**. A pull request has no
countdown and can wait, so this block is quiet: it isn't yellow and it makes no sound.

It has one line for every open pull request that belongs to:

- **an item of a job of the project's [PM](26-projects.md#the-projects-pm)**, shown with the item's title. It
  stays after the item is done and its worker session is closed, for as long as the pull
  request is open; or
- **any other session** in a project, working on the branch the pull request is for, shown
  with the session's name.

Each line starts with the project's colour and name, and ends with the pull request's number,
and **draft** if it is one. **Click a line** to open the pull request in your browser. When a
pull request is merged or closed, its line goes. When none is open, the block is not there.

Good to know:

- **It is as fresh as [the pull request's word on a worktree](35-worktrees.md#how-its-pull-request-stands)**,
  because it is the same information. Switchboard asks GitHub when it starts, when
  you come back to its window and after you finish a worktree, and at most about once a
  minute. If you merge within a minute of the last time it asked, the line can still be there
  when you come back; it goes the next time you do.
- **It needs the GitHub CLI**, signed in, like that word. Without it there is no block.
- **A session in a folder that is in no project** has no line, because Switchboard doesn't
  look up pull requests there.
- **When you close a session**, its line goes as well, open or not: the pull request then
  belongs to nobody in Switchboard. The worktree still says **PR open**. Closing the
  project's PM does not: the items of its jobs keep their lines.
- **When a project has no worktree left** on a branch of its own, Switchboard doesn't ask GitHub
  about it, so an item's open pull request has no line then. The same goes for one that is
  older than the repository's newest 200 pull requests.
- **You can fold it** to one line with the number of them: click its heading. See
  [Folding Awaiting PRs](34-sessions-list.md#folding-awaiting-prs).
- **When there is a lot in both blocks**, the sessions keep about half of the list. Needs you
  gets its room first, and Awaiting PRs, unless you folded it, always keeps at least one line. While you have a
  request open in Needs you, one line is all it takes. Scroll in the block for the rest.

## Who needs you, in the Sessions list

The [Sessions list](34-sessions-list.md) is where you see every
session you have and what each one is doing. A project's heading says how many things in it need
you and how many wait for you, also when it is folded. It works the same whether you keep
it down the left or
[across the top](07-workspace.md#listing-sessions-across-the-top-instead).

![A busy workspace: three sessions in the list. One is working, with its ring spinning; one is waiting on an approval, its row edged in orange with the time it has left; one has finished and is waiting for you. The open session shows Claude Code is working above the prompt box](img/busy-session.png)

*Several sessions at work, and the one that needs you stands out.*

Each session is a row, or a pill when the list is across the top. It carries
the icon of the session's AI, with a ring round it in the colour of what
the session is doing, and a word after the name:

| You see | It means |
|---|---|
| the ring spinning, **working** in blue, and the row or pill marked as busy in the session's own colour | working. How a busy session is marked is your choice: see [How a working session looks](10-settings.md#how-a-working-session-looks) |
| **approval** in orange, with the time it has left, such as **approval · <5m** | it is waiting for you to allow or refuse something |
| **question** in yellow | it has asked you a question |
| **waiting for you** in a softer gold | it finished its turn, and the next prompt is yours |
| no word, and a grey ring | calm: nothing is happening |
| **ended** in grey | its AI closed, without crashing |
| **crashed** | it crashed |
| **suspended** | kept, but not running |
| **closed** | a PM that is closed, until you open it again |

The full list, and how to dismiss a **waiting** you have seen, is in
[Sessions › Status at a glance](02-sessions.md#status-at-a-glance).

Yellow and orange mean a session is waiting for you, and the word says it
without the colour at all. The one exception is the Explorer's
[icons](21-files.md#what-the-icons-mean): folders are yellow on the light theme,
and so is the symbol for a JSON file. A session that has simply **finished** is not one of them:
it has its own, quieter count, **"N finished"**, and it clears when you look at
it (see [Which ones need you, and which have
finished](02-sessions.md#which-ones-need-you-and-which-have-finished)). The
sound, the spoken announcement and the notification for a finished session are
unchanged. The list also totals the ones that ask you something
up as **"2 need you"**: at the foot of the list on the left, or on the strip's
first line when the list is across the top. What else is your move is said beside it, in
[words of its own](#waiting-for-you-and-what-else-calls-you). When nothing calls you there is no
total at all.

**Click any row or pill to go to that session.** If its card was folded away
(the row or pill has a **dashed** edge), clicking brings it back to exactly
where it was. If the session is in its own pop-out window, clicking raises that
window rather than pulling the card back into the main one.

**With the list hidden, nothing lists your sessions.** Press `Ctrl+B`, or click
the lit half of the **◧ left** / **⬒ top** button, and the list goes away;
nothing in the main area shows who needs you or says **N need you**. The
[status bar](#the-count-in-the-status-bar) at the very bottom still shows how
many are waiting, and the Events drawer still lists what needs you. `Ctrl+1` to
`Ctrl+9` and `Ctrl+Space` still work. Press `Ctrl+B` again to bring the list
back.

### The session that called you is outlined

When you press **`Ctrl+Space`** to jump to whatever needs you next, you arrive
at a session — but which one was it? By the time the screen has changed, the
thing that told you is gone.

So it isn't. The session you were just sent to is **outlined in the list for
about a second and a half** after you land, then the outline goes away by
itself. The outline is on its row, or on its pill when the list is across the
top. For a session of a project across the top, it is on the project's box;
for a session of a project you have folded in the list on the left, it is
on the project's heading.
Long enough to see where you were sent, short enough not to become part of the
furniture.

The second and a half is counted **from the moment the outline is actually on
your screen**, not from the moment you pressed the key. If the machine is busy
and the window takes a while to catch up, you still get the full beat once it
does. An outline for a window that is minimised or behind another waits for
the window to come back rather than counting down behind your back; once it's
up, it goes away on its own schedule like anything else.

**It does not wait for the list.** If you have hidden the Sessions list, the
second and a half passes with nothing to draw the outline on, and it is over
by the time you bring the list back. That is deliberate: an outline that
appeared for a jump you made minutes ago would be pointing at old news.

**Only ever one outline is kept waiting** — the last one. `Ctrl+Space` works
from a pop-out window, but the list it marks is on the main window, so if that
window is behind something you can make several jumps before it gets a chance
to draw anything. You come back to a single outline on the session you actually
landed on, not one for every jump you made while it was hidden. An outline that
is already *up on your screen* is left alone: jump to one session, then a
moment later to another, and both are outlined together, each going away on its
own count.

Nothing in the list blinks for attention. It's a readout, not an alarm.

## What you'll hear and see

By default, when a session needs permission, needs input, finishes, or crashes:

- **A sound plays.**
- **An entry appears in Events.**
- **The taskbar icon flashes** — but only if the switchboard window is in the
  background. It stops as soon as you come back.

**A session that is still running something in the background has not
finished yet.** When its turn ends while a job it started is still going (the
session says **background**, see
[Sessions](02-sessions.md#a-session-with-something-running-in-the-background)),
there is no sound, no flash, no pop-up and no spoken or phone message for that
turn, **Notify when done** waits too, and the window does not jump to the
session. It has no entry in Events either, and **Ctrl+Space** passes it by;
the entry appears once the job is over. When the job ends, Claude picks up by itself to report back, and you
hear about it once, when that report is finished. If the job ends and Claude
does not pick up again, you hear about it about three seconds later instead;
in that case, if you have already looked at the session by then, nothing is
said.

A wake-up that Claude has set for itself is different: the session says **waiting for
you**, and you do hear about the turn. Only a session you had put away stays put away
until Claude has woken up and finished.

**The taskbar icon also shows how many sessions call you.** A small yellow
circle with the number sits on switchboard's taskbar icon, so you can see it with
switchboard minimised or behind something else. It counts:

- sessions that ask for permission or ask you a question (**N need you** in the window),
- sessions that **crashed**,
- sessions that [keep failing](#when-a-session-keeps-hitting-the-same-failure), which make no sound,
- sessions with a [review you sent for](20-dispatch.md) that came back, which make no sound either.

So the number can be higher than **N need you**. A screen reader hears each kind by its own word, such as
"1 needs you, 1 crashed". An item that a PM left for you, or one that is stuck, is not in the number.
It shows **9+** past nine and goes away when there is nothing to count. It makes no sound and
doesn't move. To turn it off, untick **Settings ▸ Attention ▸ Count on the app
icon**. On a Mac the count is the Dock's red badge instead.

**Desktop pop-up notifications are off by default.** The sound plus the Events
panel is the calm default; pop-ups are opt-in.

One sound is different on purpose: when a session **you are not in** asks for
permission or asks you a question while you are working in switchboard, you
hear the **needs-you sound** instead of the plain beep. See
[When another session needs you](#when-another-session-needs-you).

Turn the whole lot off with the **🔔 / 🔕** chip in the title bar. That switch is
above everything on this page: with it off, nothing pops up, nothing beeps,
nothing is spoken, and no rule fires — including **Notify when done**, below.

That one beep can become a **different sound per session**, and switchboard can
**say out loud** which session needs you. Both are off until you ask — the next
two sections.

## Giving each session its own sound

By default every session shares one plain beep, which tells you *something*
happened but not *what*. Turn on **🔊 session sounds** in the title bar and each
session gets its own short cue instead — so with six cards open you can tell
which one wants you without looking away from what you're doing.

Sessions get different sounds **automatically**, in the order you opened them,
so you don't have to set anything up. There are eight, and they're chosen to be
easy to tell apart rather than to be pretty: Chime, Bell, Knock, Rise, Blip,
Fall, Ping and Thrum.

**To pick a session's sound yourself:**

1. Open the session's **⋯ menu** (top right of its card).
2. Click **Sound: <name> — switch to <next>**.

Each click moves to the next sound in the list **and plays it**, so you can keep
clicking until you hear one you like. Once you've picked one by hand it's
*pinned*: it stays with that session for good, and it won't shift when you close
other sessions. (A sound the app assigned automatically *can* shift if you close
a session ahead of it. Pinning is the fix.)

Keep clicking past the last sound and it comes back round to **Automatic** —
that's how you undo a choice. While a session is on automatic the entry names
the sound it will actually make, like *"Sound: Automatic (Knock)"*.

Your choice is remembered and comes back with the session when you reopen the
app.

Two more things:

- **The cue replaces the beep — it doesn't add to it.** One event, one sound.
- **If a sound can't be played** — no audio device, or the window is gone — you
  get the plain beep instead. You'll never get silence where you used to get a
  noise.

## Having switchboard tell you out loud

Turn on **🗣 announce** in the title bar and switchboard will *say* which session
needs you, by name: *"BrainHarbor needs your input."*

It uses your computer's built-in voice — nothing is sent anywhere, and nothing
is downloaded.

- **It says the session's name**, the one on its row in the Sessions list,
  and then what is going on: *"Switchboard AI needs permission"*, *"BrainHarbor
  is done"*. By ear the question is *which* session, and the name answers it.
  (It used to say the task label, the short "what am I doing" line, which is
  fine to read and hard to place when you only hear it. Pop-ups still lead
  with the label.)
- **The name is tidied so a voice can say it.** A name like `Switchboard.ai`
  is said "Switchboard AI", and `my-app` is said "my app". Two names that sound alike once tidied (`my-app` and `my_app`) count as the same name for the next point. If a name comes out
  wrong, rename the session (double-click its name) to how you want it said.
- **Two sessions with the same name** (two opened on one folder) are told
  apart by adding the task label: *"BrainHarbor, Migrate the notes table needs
  your input."* That is the only time the label is spoken.
- **It only speaks when you're not in switchboard.** Reading out something
  you're looking straight at is slow and annoying, so the voice waits until
  you've clicked away or minimized — the same rule the desktop pop-ups follow.
- **It never reads out a tool call or a long label.** Long labels are cut short;
  permission announcements say "needs permission" and leave the details on
  screen where you can read them.

### Choosing the voice

By default the announcements use your computer's default voice. To pick a
different one, open **Settings ▸ Notifications** and find **Announcement
voice**. The list shows the voices your computer has installed — on Windows,
the ones under *Settings ▸ Time & language ▸ Speech*. Choose one, then press
**Preview** to hear a sample sentence in it. The next announcement uses it.

- **Preview works even with 🗣 announce off**, so you can try voices before
  turning announcements on.
- **If the voice you chose goes away** — you uninstalled it, or you opened the
  same workspace on another computer that does not have it — switchboard
  quietly uses the default voice instead. Nothing pops up and no announcement
  is skipped. The picker shows the missing voice as *"(not on this computer)"*
  so you can see why, and you can pick another or go back to **System default**.
- **The list can be empty for a moment** right after switchboard starts, while
  your computer loads its voices; it fills in on its own. If it stays at just
  **System default**, your computer has no voices to choose from, and the
  default (if there is one) is what speaks.

If your computer has no voice installed (some Linux setups), nothing is said and
nothing breaks — the sound and the Events entry still happen.

## When another session needs you

You're typing in one session, and another one stops to ask for permission or to
ask you a question. Its row lights up and the **"N need you"** count goes up,
but you're looking at your own work, not at the list. And an approval doesn't
wait forever: after five minutes with no answer, switchboard declines it for
you and the session carries on without it.

So that moment has a **sound of its own**: a quick high-low-high-low, unlike
the plain beep and unlike any of the eight session sounds. It means *a session
is waiting on you, and it may run out of time*.

- **It plays while you're working in switchboard**, for a session other than
  the one you're in. That's the case nothing else covers: while you're in
  another app, the taskbar flash (and pop-ups, phone and voice if you've turned
  them on) are what reach you. To know whether you're in switchboard or in
  another app, switchboard asks Windows which window is in front, so a
  switchboard window that Windows just refused to bring forward doesn't count
  as one you're in.
- **The session you're in stays quiet.** Its approval bar or question is already
  in front of you. "The session you're in" is the one you're working in: the
  selected one in the main window, or the one in a pop-out window if that's
  where you're typing.
- **An approval plays it once more when it has a minute left**, so one you
  missed the first time doesn't run out unheard. If you answer it first, or the
  session stops and takes the request back, there's no second sound.
- **A question plays it once.** Questions don't run out, so there's nothing to
  remind you about.
- **It replaces the beep for that moment rather than adding to it.** One event,
  one sound. If you use per-session sounds, this one plays instead of the
  session's own sound when it applies.
- **Quiet hours don't silence it.** It only ever plays while you're using
  switchboard, so you're clearly awake, and an approval running out while you
  sit at the desk is exactly what it's there to prevent.
- **If it can't be played** (no audio device), you get the plain beep instead.

**It's on by default.** To turn it off, or to hear it before deciding, open
**Settings ▸ Notifications** (`Ctrl+,`) and find **When another session needs
you**: untick **Play the needs-you sound**, or press **Play it**. The 🔔 switch
in the title bar turns it off along with everything else.

## Notify me when *this* session is done

Long jobs are the ones worth being told about. A five-second turn is not.

So finishing is **opt-in, per session**:

1. Open the session's **⋯ menu** (top right of its card).
2. Tick **☐ Notify when done**.

That session — and only that session — will pop up a desktop notification when
it finishes a turn. Every other session stays quiet on finishing, exactly as
before. Untick it to stop.

Three things worth knowing:

- **It only pops up when you're not looking.** If you're currently in a
  switchboard window, there's no pop-up: you're already here, and the Events
  panel and the sound have already told you. Click away to another app (or
  minimize) and the pop-ups start arriving. "A switchboard window" means any of
  them — a session you've popped out into its own window counts, so working in a
  pop-out keeps things quiet even if the main window is minimized behind it.
- **It's remembered.** The tick survives closing the app, and comes back with
  the session when you reopen it. Closing a session for good forgets its
  setting along with the card.
- **It's a separate switch from the global pop-up one.** Ticking the box for a
  session is you asking for pop-ups *for that session*, so you get them whether
  or not desktop pop-ups are on for everything else.

### What still pops up on its own

With desktop pop-ups turned on globally, **needs permission** and **needs
input** pop up while you're away from the window, and a **crash** pops up even
if you're looking right at switchboard — a session that has died is not going to
fix itself while you read another card.

## Answering a permission from the pop-up itself

When a session asks permission to run something and you're in another app, the
pop-up doesn't just tell you — it **asks**. When it can show you all you would be
allowing, it has **Allow** and **Deny** on it. Press one and that's the answer: the
tool runs, or Claude is told no, and the session carries on. You never had to come
back to switchboard at all.

**There is an Allow button only when the pop-up shows everything.** It reads
*Allow Bash? “npm run build”*: the same question the approval bar inside the app
asks. When there is more to it than fits, the pop-up says **Open the session to see
all of it** and has **Open session** where Allow would be. That button brings you
to the question, and answers nothing. **Deny** is there either way.

| What the session wants | On the pop-up |
|---|---|
| A short command of one line, a web page, a web search, or to read a file | **Allow**, with all of it in the text. The reason the approval bar gives is there too |
| The same, but too long for about three short lines | **Open session** |
| A command with something unusual about it: extra permissions, no sandbox, in the background | **Open session** |
| A command or path with letters that can look like others (another alphabet, an i without its dot), a web address with any letter outside a to z, or characters you can't see | **Open session**, because it might not be what it looks like |
| To change, create or delete a file | **Open session**: you need to see the change |
| Its plan approved | **Open session**: you need to read the plan |
| To use a tool of a connected (MCP) server, or anything switchboard doesn't know | **Open session** |
| An answer to a question it asks you | No buttons. Click the pop-up to go to the question |

What the session wrote itself stands in “quotation marks”. The words around them
are switchboard's.

**A click on the pop-up itself is not an answer.** Clicking the body (rather
than a button) does what **Open session** does: it brings switchboard to the front
and lands you on the card that's asking, with its approval bar open. Dismissing notifications by reflex is a real
thing people do, and reflex should not be able to grant a tool call.

**Answer it anywhere and the pop-up goes away.** If you come back to the window
and use the approval bar, the Events drawer's buttons, or the batch bar, the
pop-up is withdrawn straight away — you'll never find a stale **Allow** sitting
in your notification centre for a question that was settled ten minutes ago. The
same is true if the session dies while the pop-up is up: pressing a button then
does nothing at all except say so in the log. It can't misfire into a session
that isn't there.

### What your desktop actually gives you

Buttons on notifications are the operating system's to grant, not ours, so this
one honestly differs by platform:

| | What you get |
|---|---|
| **Windows 10/11** | The buttons described above. In an installed build these work as described. Running switchboard from a development checkout, Windows may show the pop-up without its buttons — it only offers them to apps it has a Start-menu registration for — in which case clicking the pop-up still takes you straight to the request. The buttons also work on a pop-up that has already slid away into the notification centre (the panel the bell or the date in the taskbar opens). If switchboard has been closed since, pressing any of them just opens switchboard: the request died with it. |
| **macOS** | The same buttons, on a signed build. An unsigned local build gets a plain pop-up; clicking it still takes you to the request. |
| **Linux** | No buttons — Electron doesn't offer notification actions there. Clicking the pop-up brings switchboard forward onto the card that's asking, which is still one gesture. |

Whatever your desktop does, **nothing is lost**: the approval bar inside the app
is always there, always keyboard-reachable, and is the same decision either way.
The pop-up is a shortcut to it, never a replacement for it.

## Under the hood: rules

The two behaviors above aren't special cases; they're **rules**, and they all
have the same shape:

> **when** [something happens] **in** [this session, or any session], **and**
> [the window is / isn't in front] → **do** [something]

A rule can pop up a desktop notification — with buttons on it
when the thing that happened was a permission request, as above — play a
**per-session sound**, **say it out loud**, send a notification to your
**phone**, or **POST an event to a webhook** (all below). **Quiet hours** are a
condition on the same machinery: a time of day the rules check before they act
(see below).

The only rule you can *write* by hand is the checkbox; the rest are switched on

### What a pop-up says

If you have turned pop-ups on, each one is headed with the session's **task
label** — "Add markdown preview needs your input" rather than a third pop-up
saying "switchboard.ai". That is the whole point of them at seven or eight
sessions: you can tell which one is calling without looking.

If the session has no label it falls back to the session's name. And if you have
turned **🏷 auto labels** off (see
[Sessions › Turning it off](02-sessions.md#turning-it-off-screen-sharing)),
pop-ups go back to the session name too — so a phrase from your prompt does not
appear on a shared screen.

### Pop-ups follow the language you picked

Everything switchboard writes in a pop-up — "needs input", "Allow Bash?", the
buttons on it, and the sentence it **says out loud** if
you have announcements on — is in the language set in
[Settings › Language](10-settings.md#language). It is the same
setting, and the same words, as the ones in the window: the **Allow** on a
pop-up is literally the **Allow** on the approval bar, so the two can never end
up worded differently.

**Change the language and the very next pop-up is in the new one.** There is
nothing to restart and nothing to wait for.

Two things stay as they are, on purpose:

- **What Claude Code said, and what it wants to run.** In *Allow Bash? “npm run
  build”*, the part in quotation marks is the command itself. Translating it would
  be a lie about what pressing **Allow** would do. The same goes for a file
  path, a URL, or a reason Claude Code gave in its own words.
- **Your session's name or task label**, which is the pop-up's heading — those
  are your words (or the conversation's), not ours.

The phone and webhook messages are in the same language. They have no buttons, so
for a permission they can say less than the pop-up does, often just "needs
permission".

*The **menus** at the top of the window (File, View, Window, Help) and the
"sessions are mid-task" box you get when quitting are still English whatever
this is set to. They are being caught up separately.*

*Today switchboard ships one real language, English, plus `pseudo` — a
development aid that mangles every word so a missed translation stands out.
Adding a language is a matter of dropping in one more file; nothing about
notifications needs to change when that happens.*

## Getting told on your phone

A desktop pop-up is no use once you've walked away from the machine. So a
session can reach your **phone** instead — through
[ntfy](https://ntfy.sh) (no account, free) or
[Pushover](https://pushover.net) (a one-off purchase).

**This is off until you set it up, and switchboard works perfectly well with it
switched off forever.** Nothing is sent anywhere until you paste in a
destination yourself.

### Where the setup lives

**Settings ▸ Notifications.** Press **`Ctrl+,`**, or press **`Ctrl+Shift+P`** and
type *phone push*, which opens Settings on that tab.

### Setting up ntfy (the easy one)

1. Install the **ntfy** app on your phone (iOS or Android), or open
   [ntfy.sh](https://ntfy.sh) in a phone browser.
2. Make up a **topic** name. Treat it like a password: anyone who knows it can
   read your notifications and send you fake ones, so
   `dan-switchboard-7f3a91c2` — not `dan`.
3. **Subscribe** to that topic in the phone app.
4. In switchboard, open the setup dialog, paste the topic into **Topic**, and
   press **Save**.
5. Tick **Send events to my phone**.
6. Press **Send test**. Your phone should buzz within a second or two.

Running your own ntfy server? Put its address in **Server**. Leave it empty for
the public ntfy.sh.

### Setting up Pushover

1. Sign in at [pushover.net](https://pushover.net) and copy your **User key**
   from the front page.
2. Create an application there (any name) and copy its **API token**.
3. In the setup dialog, choose **Pushover**, paste both, save each, tick the
   switch, and press **Send test**.

### What gets sent, and when

You get a push for **approvals**, **questions**, and **crashes** —
and only while you're **away from switchboard**. If you're sitting in front of
the app, your pocket stays quiet: the screen already told you.

A finished turn (**waiting**) does *not* push. That's what the per-session
**Notify when done** checkbox above is for.

The message is the same one a desktop pop-up would have shown: the session's
task label (or its name), plus what happened. That label is derived from what
you asked the agent, and it leaves your machine when a push is sent — turn off
**🏷 auto labels** in the title bar if you'd rather it didn't.

Attention events go out at *high* priority, never *urgent*: switchboard will not
override your phone's do-not-disturb.

## Webhooks — telling a program instead of a person

The **webhook** action POSTs each event as JSON to a URL you own — a home
dashboard, a Slack/Discord relay, a Home Assistant automation, a log file.

Set it up in the same dialog: paste the URL, save it, and tick **POST events to
my webhook**. **Send test** POSTs one immediately so you can check the other end
is listening.

Unlike the phone push, a webhook fires **whatever the window is doing** and
includes finished turns — a program isn't distracted by being looked at, and a
dashboard wants the whole picture.

The body looks like this:

```json
{
  "source": "switchboard.ai",
  "version": 1,
  "event": "needs-permission",
  "sessionId": "live-8f1c…",
  "cardId": "card-3b2a…",
  "title": "Add markdown preview",
  "body": "needs permission",
  "ruleId": "default:webhook:needs-permission",
  "visibility": "hidden",
  "at": "2026-08-13T18:04:11.204Z"
}
```

A POST from the **Send test** button carries one extra field, `"test": true`.
It's absent on every real event, so an automation can skip it rather than
switching the lights on for a session that never ran.

- **`event`** is the one to switch on: `needs-permission`, `needs-input`,
  `done`, or `crashed`. Ignore any value you don't recognize — new ones may
  appear.
- **`cardId`** is stable across restarts; **`sessionId`** is not (it's minted
  fresh every time a session resumes).
- **`version`** only changes if the shape changes in a way that would break you.
- Nothing else goes with it: no folder, no file paths, no prompt text, no
  transcript.

Your webhook URL is treated as a secret, because most of them are. It has to be
a full `http://` or `https://` address — a bare `example.com/hook` is refused
when you save it, with a note saying so, rather than accepted and then never
fired.

**One thing the webhook is *not* louder than:** the 🔔 title-bar switch sits
above every channel on this page, webhooks included. With notifications off,
nothing is sent — your dashboard goes quiet too.

**Quiet hours are different, and this is worth knowing before you wire a
dashboard up:** they do **not** stop the webhook. A webhook goes to a program,
and a program isn't asleep — a log with a hole in it every night from 22:00 to
07:00 is a broken log. If yours flashes a lamp or pages you, see
[Quiet hours](#quiet-hours) for how to make one rule obey them anyway.

## Quiet hours

Hours of the day when switchboard won't make a noise at you.

**Settings ▸ Notifications** — press **`Ctrl+,`**, or **`Ctrl+Shift+P`** and type
*quiet hours*, which opens Settings on that tab. Tick **Keep quiet
between these times**, set a **From** and an **Until**, and close the window.
That's the whole setting.

- **Times are your machine's clock**, and they mean the numbers on the clock on
  the wall. They follow you if you change timezone, and they need no special
  handling for daylight saving: an hour that happens twice in autumn is quiet
  twice, and an hour that doesn't happen at all in spring is skipped, exactly
  as if you'd read your own clock.
- **A window can run past midnight.** `22:00` until `07:00` means overnight —
  you don't have to split it into two.
- **The end is exclusive.** `22:00`–`07:00` is quiet at 06:59 and not at 07:00.
- **Both ends go together.** Two identical times would be a window of zero
  length, which is refused with a note rather than accepted and ignored.

### What stops, and what doesn't

**Stops — everything aimed at you:**

| | |
|---|---|
| Desktop pop-ups | held |
| The beep, and per-session sounds | held |
| Spoken announcements | held |
| **Phone push** | held — a phone buzzing on a nightstand is the *most* person-facing channel here, not the least |

**Doesn't stop — the one thing aimed at a machine, and the one sound that
only plays while you're at the keyboard:**

| | |
|---|---|
| **Webhooks** | still sent |
| **The needs-you sound** | still plays — it only ever plays while you're working in switchboard (see [When another session needs you](#when-another-session-needs-you)) |

That last row is a deliberate decision, not an oversight. A webhook goes to a
program you pointed at this app precisely so that something would be watching
while you're not. Silencing it overnight would put a hole in a log or a
dashboard every night, and the cause — a *notification* setting on another
screen — is not something anyone diagnoses successfully at 9am.

If your webhook really *is* a person-facing channel (it flashes a lamp, it pages
you), a rule can be marked to obey quiet hours anyway. There's no rules editor
yet, so today that means hand-editing `quietHours: "obey"` onto the rule in the
workspace file; the same field set to `"ignore"` does the opposite — it fires a
pop-up at 3am for the one session whose crash is worth waking up for.

### Nothing is lost while it's quiet

Sessions keep running, and everything still lands in the **Events panel** —
you're just not told about it until the window is over. Anything the window
holds back is **written down**: what happened, when, which session, and which
channels were held. That list survives closing the app.

The list is capped at the **200 most recent** held events; past that, the oldest
drop off.

### The missed-events digest — what happened while you were away

When you come back, open the **Events** drawer. If quiet hours held anything,
the top of the drawer says so:

> **3 notifications were held while it was quiet**
> across 2 sessions
> TradingApp — approval            03:14
> Switchboard.ai — waiting          04:02
> TradingApp — question             06:41

It shows the six most recent by name and counts the rest ("and 12 more"), so a
long weekend is a few lines rather than a screen you have to scroll. Each line
is the session's name **as it was at the time** — if you've since renamed or
closed that session, the digest still reports the night correctly rather than
relabelling it with this morning's name.

The digest only appears when something was actually held. A night where nothing
needed you shows nothing at all.

**Press Clear when you've read it.** That's the only thing that removes it —
opening the drawer doesn't, so you can't lose last night's digest by glancing in
to check something else. Clear takes everything the digest is reporting,
including the lines it summarised rather than named.

The count in the heading is live: if quiet hours hold something else while the
drawer is open, the digest grows and the heading says so, so what Clear takes is
always what the heading just told you.

Clearing is permanent: it's the record being marked read, not archived. The
events themselves are still in the Events list underneath, as they always were.

### Telling that it's working

A feature whose entire job is to do nothing is hard to trust. The dialog's
bottom line answers both questions: whether the window is open **right now**,
and how many notifications it has held so far. If it says *"Cannot tell right
now"*, this window couldn't reach the app's settings — see
[Troubleshooting](11-troubleshooting.md).

The 🔔 title-bar switch is still above all of this. Quiet hours are a schedule;
🔔 off is "not now, at all", and it silences the webhook too.

## Where your credentials are kept

Your topic, tokens and webhook URL go into your **operating system's credential
store** — Windows DPAPI, the macOS Keychain, or your Linux keyring — and never
into a switchboard file. What's on disk beside the workspace file is an
encrypted blob only your account on this machine can open; copy it to another
computer and it decrypts to nothing.

Consequences worth knowing:

- **switchboard can't show you a saved value again.** A field you've filled in
  reads **· saved** and stays empty. To change one, paste the new value over it;
  to remove it, press **Forget**.
- **They never appear in the logs**, even when a send fails.
- **On Linux without a keyring** (gnome-keyring or kwallet), there's nowhere
  safe to put them. The dialog says so and refuses to store anything rather than
  writing a token to a plain file.

## Good to know

- Notifications never interrupt a session. If notifying fails for any reason,
  the session carries on regardless. A phone that's off, a webhook host that's
  gone, a laptop with no signal: the session doesn't notice and neither do you.
- **Nothing is retried and nothing is queued.** A push that doesn't get through
  is gone — you'll find the session waiting when you come back, which is what
  the Events drawer is for.
- A failure is written to the log **once**, not once per event, so an evening
  with the phone off doesn't bury everything else in there.
- The 🔔 title-bar switch is still above all of this. With notifications off,
  nothing is sent anywhere.
- **Quiet hours don't stop webhooks** — see [Quiet hours](#quiet-hours) above
  for why, and how to override it per rule.
- **On Windows, pop-ups are filed under switchboard's own name** in the Action
  Center (the panel that keeps notifications you missed). Before v0.8.3 they
  appeared there as *Electron*, pooled with any other app built the same way.

TODO: there is no rules *editor* yet — the per-session checkbox is the only rule
you can write from the UI, so the `quietHours` override is a hand-edit for now.

---

[← Back to Contents](contents.md)
