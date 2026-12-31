<p align="right"><a href="contents.md">☰ Contents</a></p>

# Approvals & autonomy

> Status: draft

When Claude wants to run a command or change a file, switchboard can ask you
right inside the session card — no window switching, no hunting for which
terminal is blinking.

## Answering a request

![A session asking permission to edit a file, with the change shown and the Allow and Deny buttons](img/approval-bar.png)

*A request waiting for you. The change it wants to make is shown before you answer.*

A review bar appears just above the prompt box: **Allow \<tool\>?**, with the
file or command it names, and underneath it **what the request would actually
do**:

- **A change to a file** — a **real diff**, the same one the Changes tab shows,
  with colour, syntax highlighting and the changed parts marked. This covers
  editing part of a file, writing a whole one, and making several changes to one
  file at once.
- **A shell command** — the command itself.
- **A change to a notebook** — the new contents of the cell, and which cell.
- **Anything else** — every setting in the request, listed one per line. You
  will see this for tools switchboard doesn't have a special layout for,
  including new ones added after your copy of switchboard was built. It's plain,
  but it's never blank.

### Reading the diff

The button on the right of the diff says **Side by side** or **Inline**, and
switches between them. It's the same choice as the one in the Changes tab and the
command palette — set it anywhere and it applies everywhere, because it's a habit
rather than a property of one request. On a narrow card two columns stop being
readable, so it shows the inline diff and the button's tooltip says that is why.

**Writing a whole file** shows everything as added, with a count of the lines.
That is deliberate rather than a limitation: switchboard is looking at the request,
not at your disk, so it does not know and will not guess what was there before. An
empty file still says so in words instead of showing you a blank box.

**Several changes to one file** are shown as separate changes in the order they
will be applied, each with a **change 2 of 5** line above it. Those lines are
switchboard's, not part of your file — they're drawn with a long dash so they can't
be mistaken for something Claude is proposing to write.

**The diff scrolls.** It's a band above the prompt box, not a full pane, so anything
past the first few lines is a scroll away rather than missing — use the wheel inside
it. It also gets shorter on a short window, so the prompt box and its buttons never
get pushed off the bottom of the screen.

**Nothing is quietly cut short any more.** A request used to be trimmed at about
1,500 characters with a **…** on the end. Now you get the whole thing, and in the
rare case that a request is genuinely enormous, a line under the diff says exactly
what is missing — how many lines, how many characters, how many changes. If there's
no such line, you're looking at all of it.

**If the diff can't load**, you get the older simple before-and-after boxes
instead, and the request is still answerable. That's on purpose: a body that fails
to draw must never cost you the ability to answer.

A shell command and the other one-sided requests keep the simple boxes, and are
still trimmed with a **…** if they're very long — there's no diff to show for a
command, and an editor would tell you less than the plain text does.

**Not shown in full here:** at the top of the bar names the parts you can't see in it (hover
over it if it is cut off): the end of a long command, or a setting that changes what Allow means, such as `run_in_background` or
`replace_all` (every match in the file is changed). If nothing was cut but the command is
longer than its box, it says **Not all of it fits here.** instead.

**Read all of it**, beside those words, opens the whole request in a window of its own:
every line of the command and every setting, with nothing cut. While there is more below,
the window says so. **Allow** and **Deny** are there too, so you can answer as soon as
you've read it. **Close** or **Esc** answers nothing, and the request keeps waiting. The same link is there
when a path or web address at the top of the bar is too long for its line.

**You can't allow what you can't see.** In a low pane, for example with two sessions
stacked one above the other, there may be no room left for the command, or for the diff of
a change to a file. The bar then says
**Too little room to show it here.** and the buttons that allow it are dimmed. Press
**Read all of it** and answer there, make the window or the pane taller, or just press **Deny**, which
always works.

Five buttons:

- **Allow** — this one time.
- **Approve all in this file** — allow this change, and every later change this
  session makes **to that one file**, without asking again. It only appears when
  the request names a file: a shell command has nothing to scope it to.
- **Allow all (this session)** — stop asking for this session. It means it:
  from that click on, switchboard answers for you the moment Claude asks.
  Nothing appears on screen, nothing beeps, the taskbar doesn't flash, and nothing
  is counted. It also keeps working with the window
  minimised or closed — the answer is given inside switchboard, not by the part
  of it you can see. Resets when the session restarts.
- **Deny** — refuse. Claude is told you made the call deliberately, and that it
  should stop rather than look for another way round. It won't retry the same
  thing or reach for a different tool to get there anyway — it comes back and
  asks what you'd like instead.
- **Deny with feedback…** — refuse, *and say why*. A small box opens under the
  diff. Type your objection, press **Enter**, and your words go back to Claude
  along with the refusal.

### The places you can answer in

A request is one question, shown in several places. Answer it in any of them and it is gone
from the others.

| Where | What you can do there |
|---|---|
| **The session itself**, in the bar just above its prompt box | Everything: the full diff, all five buttons, and a reply in words |
| **[Needs you](09-notifications.md#needs-you-everything-that-waits-in-one-place)**, at the top of the Sessions list | **Allow**, **Deny**, and a question's choices, for every project, without leaving where you are |
| **The project's PM**, above its message box and on its board | What its worker sessions ask. See [When a worker session asks](#when-a-worker-session-asks) |
| **The card above the workspace** | One answer for several sessions that ask the same thing. See [When several sessions ask the same thing](#when-several-sessions-ask-the-same-thing) |
| **A notification** | **Deny**, and **Allow** when it can show all you would allow. Only if you turned them on. See [Answering a permission from the pop-up itself](09-notifications.md#answering-a-permission-from-the-pop-up-itself) |

Wherever you answer, your answer goes straight to the session that asked. No AI sees the
request or answers it for you, and the five minutes below are the same everywhere.

### You have five minutes, and the list shows it

A request for permission does not wait for ever. If nobody answers within
**five minutes**, switchboard declines it for you and tells the session that
nobody answered. The session carries on without having done that thing, so a
missed approval is work that did not happen. A session on **Codex** stops there
instead: a refusal ends its turn, and it waits for your next message.
([A worker session](23-using-codex.md#a-worker-session-on-codex) is told to go on.)

**If nobody can see the window, it doesn't wait at all.** When the switchboard
window is open but you couldn't see it if you looked — it is hidden, or on a
monitor that has been turned off or unplugged so that Windows no longer lists
it, or it has slipped off the edge of every screen — a new request is declined
straight away rather than waiting five minutes for an answer nobody can give.
(Some monitors stay listed while they sleep; the window then counts as visible,
and requests wait as usual.) A **minimized** window still counts as one you can
reach: its taskbar button flashes, and if you have notifications turned on the
notification's buttons work, so those requests wait for
you as normal. So does everything while any popped-out window of yours is on a
monitor you can see, even if the main window has wandered off.

When a request is declined because nobody answered, Claude is told to say what
it was trying to do and then **stop and wait for you**, rather than asking the
same thing again every few minutes. When you come back you'll find the session
waiting for a reply. Tell it to go ahead and it will ask again.

So a session that is waiting on an approval is the loudest thing in the list
of sessions:

- **Its row pulses.** In the list on the left, and on its pill when the
  sessions are across the top, a yellow outline swells and eases about once
  every two seconds. Nothing else in the list does this.
- **In the last minute it pulses faster**, about once a second.
- **A project shows it too.** Across the top, a project's box pulses when a session
  inside it is waiting. In the list on the left, a project you have folded pulses
  on its row (an open one leaves it to the rows inside).
- **Rest the pointer on it** to see how long is left: *"Waiting for your
  approval. In less than 3 minutes the request is declined for you, and the
  session is told nobody answered."*

It stops the moment you answer, and the moment the request is declined. It also
stops if Claude Code takes the request back itself (it does that when its turn
is interrupted): the bar closes on its own and the session no longer counts as
needing you.

**A session that asks for two things at once keeps saying so until both are
answered.** Answering the first does not make the card say *working* while the
second is still waiting; it goes on showing **approval** until you have
answered the last one.

**You can also press Stop (■) while a bar is up.** It sits beside the send
button, as it does while Claude is working. Pressing it interrupts the turn:
Claude Code takes the request back, the bar (or the question) closes, and the
session ends up finished rather than waiting. Nothing you were asked about
runs. The bar closes because Claude Code said it no longer needs an answer,
not because you clicked, so if it ever stays open, Claude Code has not let go
yet.

A request from a helper Claude started in the background can arrive after the
main reply has finished. That one is genuinely waiting, and it is handled like
any other: it waits for your answer, and an approval is still declined for you
when its five minutes run out. Pressing Stop on it stops the helper, and the
session goes back to finished (it used to be left saying "working" with nothing
running). **Deny**, or letting it run out, does the same: the session goes back
to *waiting* (or *calm*). **Allow** lets the helper carry on, so the session
says *working* until it is done, then *waiting* once Claude Code reports that
no background work is left.

**If your system is set to reduce motion**, nothing pulses. The row is drawn
with the outline at its strongest, held, and the outline gets thicker in the
last minute.

Only a request for *permission* does this. A *question* (the kind with
clickable answers) waits as long as you need, so it is highlighted but does
not pulse.

### Taking a standing approval back

**Approve all in this file** and **Allow all (this session)** both set something
*standing* — the session stops asking, and from then on you see nothing at all:
no bar, no line in **Needs you**, no sound. That is the point of them, and
it is also why they need a way back.

**The card's ⋯ menu has a STANDING APPROVALS section.** It is always there, and
it says "None — this session asks every time" when there is nothing in it. When
there is, each line is one approval with a **✕** beside it:

- **Everything (this session)** — the blanket one.
- One line per file, showing the end of the path. Hover, or use a screen reader,
  for the whole thing.

Take one back and the session asks about that file again, immediately. Taking
back the blanket approval leaves your per-file ones alone, and vice versa.

**A small dot on the ⋯ button** means something is standing. Worth knowing,
because a session under "Allow all" cannot ask you anything — so without the dot,
"it hasn't asked me about anything in a while" and "I told it not to" look
identical.

**"Allow all" also shows on the session's mode chip**, the shield under the
prompt box, so you can't miss it. While it's on, the chip reads
**🛡 ask · allow all** (or whichever mode the session is in, followed by
"· allow all") in red, instead of plain **🛡 ask**. Hover it to see when you
turned it on, that it lasts until the session restarts, and how many files you
have also always allowed. **Click it** and the list of modes opens as usual
(see [Autonomy modes](#autonomy-modes)), with one more line at the bottom,
ticked: **✓ Allow all (this session)**.

- **Click that ticked line** to take the blanket approval back, just like the
  **✕** in the ⋯ menu. The session asks again from its next request. Your
  per-file approvals stay.
- **Pick a mode** from the same list and the mode changes, but Allow all stays
  on (the line stays ticked, so you can see it).

The line only appears while Allow all is on. Turning it on is still done from
the approval bar.

The chip is the **one** place it shows: the card's header, the session's tab,
its row in the sessions list and its pill on the strip don't mark it. So a
session you have folded away or left on a background tab doesn't remind you
it is allowing everything; open it and look under the prompt box. *(The
card's header used to repeat the mode, and this marker, in a small label
beside **Waiting**. It was taken out so the session's label gets that
room. Earlier versions also put a small **✓✓** beside the session's name on
its tab and row; it was easy to mistake for something else, so it's gone.)*

Standing approvals last as long as the *running session* does. Restart it, or
close and reopen the card, and it asks again from scratch. Nothing is saved to
disk.

### Saying why you said no

A bare **Deny** tells Claude that you decided against something. It doesn't tell
it what you'd rather have — so it stops and asks, and you end up typing the
explanation into the prompt box anyway.

**Deny with feedback** saves that round trip. "Wrong directory — that's
generated." "Don't touch the migration, do the model first." "Use the test
fixture, not the real config." Claude gets the refusal *and* the correction in
one go, and picks up from there.

- **Enter sends.** **Shift+Enter** starts a new line if you want more than a
  sentence. **Esc** closes the box and answers nothing — the request is still
  waiting for you.
- There's a limit of 500 characters. A counter appears as you approach it.
- Your text is attributed to you when Claude sees it, so an objection phrased as
  an instruction ("use the other file") reads as *you* saying it, not as
  switchboard making up rules.
- The plain **Deny** is unchanged and still one click. You never have to explain
  yourself.

It is on the session's own bar only. **Needs you** has a plain **Deny**, and
**Open session** to come here. It is also deliberately
*not* on the shared card when several sessions are asking the same thing: one
explanation can't honestly stand in for several different requests, so that card
offers plain Allow and Deny and leaves the explaining to each session's own card.

If several requests pile up, they queue: the bar shows **+2 more waiting** and
advances as you answer. The card surfaces its Session tab automatically when a
request arrives, even if you were looking at another tab.

**You can also answer without coming back at all.** If desktop pop-ups are on
and you're in another app, the pop-up for a permission request has buttons of its
own: **Deny**, and **Allow** when the pop-up shows all you would be allowing. When
it can't, **Open session** takes you to the question. Answering it here or
there is the same decision — whichever you use, the other goes away. See
[Notifications › Answering a permission from the pop-up
itself](09-notifications.md#answering-a-permission-from-the-pop-up-itself),
which also covers what each operating system can actually put on a pop-up.

## When Claude asks you a question

Sometimes Claude doesn't want permission — it wants an answer. "Which of these
three approaches should I take?", "which of these files did you mean?" When that
happens you get a panel in the same place as the review bar, just above the
prompt box, with the question written out and its answers as a list you can
click.

- **Round buttons mean pick one.** Clicking a different answer replaces your
  first choice.
- **Square boxes mean pick as many as you like.** Click each one you want;
  click again to un-pick.
- **There is always an "Other".** Tick it and a text box opens where you can
  type your own answer in your own words. Use it whenever none of the offered
  answers is right — Claude reads what you typed exactly as if it had offered it
  as an option, and it's the honest way to say "none of these, here's what I
  actually want".

**In a short pane — for example two sessions stacked one above the other — the
buttons stay put.** The conversation above the panel gives up its room first,
and then the prompt box below it does: while the question waits, the prompt box
folds down to a single line, with the row of buttons under it (the mode, the
model, **Clear** and the rest) hidden, so the question gets that space too.
Nothing you had typed is lost. Click the box, or **Tab** into it, and it opens
back out with your words still in it; go back to the question and it folds
again; once the question is answered it opens back out by itself. A permission
request in a short pane folds it the same way. In a pane of normal height the
prompt box never folds.

If the question still doesn't fit, the panel scrolls: the answers move, but the
buttons stay fixed along the bottom of the panel (and the tabs along the top),
so you can always see **Send answer** and **Don't answer** without moving or
undocking anything. Scroll the panel with the mouse wheel to see the rest of the
answers, or press **Tab** to step through them; each one scrolls into view
as you reach it. When the panel gets really short, the tabs stop staying put
so there is room for the answer you're on, and the "Still to answer" note next
to the buttons stays on one line (point at it to read all of it). A permission
bar in a short pane works the same way: the preview of what Claude wants to do
shrinks first, and if even that is not enough the bar scrolls with **Allow**
and **Deny** fixed along its bottom. When too little of it is left to read,
**Allow** is dimmed and **Read all of it** shows you the rest
(see [Answering a request](#answering-a-request)).

In a pane too short even for that, the panel (or bar) keeps a minimum size that
still shows its buttons and one answer, and the whole session area scrolls
instead: scroll down in it to reach the prompt box.

### Reading an answer before you pick it

Some questions come with something to read for each answer: "Which of these two
drafts should I use?" with the drafts attached, or a choice between three plans,
code snippets or rough layouts. When Claude attaches one, the panel shows it in a
box **beside the list of answers**, and the box follows the answer you're on:

- **Point at an answer**, or reach it with **Tab** or the **Up** and **Down**
  keys, and the box shows that answer's content. The answer's name is at the top
  of the box, so you always know which one you're reading.
- Before you've pointed at anything, the box shows the answer you've already
  picked, or the first one if you haven't picked yet.
- An answer that came without anything attached (and **Other**) says **"No
  preview for this option"** rather than leaving the last one on screen.
- Long content scrolls inside the box. Click into it, or **Tab** to it, and the
  arrow keys and **Page Up**/**Page Down** scroll the box without moving you to
  another answer.
- Text is shown exactly as Claude wrote it, in a fixed-width font, so drawings
  made of characters line up. If it contains a code block, it's shown formatted,
  the way Claude's replies are.

**In a narrow pane, or a short one, the box goes underneath the answers**
instead of beside them. As with the rest of the panel, it's the box that gives
up room in a tight space, not the buttons: **Send answer** and **Don't answer**
stay in view.

Looking at an answer doesn't pick it. You still click the answer (or press
**Space** or **Enter**) to choose it, and what's sent back is the same as for any
other question: just the answer you chose. Questions without anything attached
look exactly as they always did, with no empty box.

However much Claude attaches, you can still answer. When the attached text is
very long (more than about 128 KB in all), switchboard leaves it off what it
sends back, since Claude wrote it and doesn't need it returned; your answer goes
through the same either way.

### More than one question at a time

Claude can ask several questions in one go. When it does, they arrive as **tabs
across the top of the panel** — one question on screen at a time, with a tab for
each. The tab's name is Claude's own short label for that question ("Colour",
"Approach"), so you can see everything it asked without answering anything yet.

**Send answer** stays greyed out until **every** question has an answer: a choice
ticked, or **Other** with something typed. The panel makes sure you can always
tell what is left:

- **Each tab shows its own state.** A tick (✓) means that question is answered;
  an empty ring (○) means it isn't. It's the shape that tells you, not just the
  colour.
- **The panel says it in words too.** A line beside the button names the
  questions that are still empty, such as *"Still to answer: Languages"*. No
  hunting through tabs to find the one you missed.
- **It opens where the work is.** The panel starts on the first unanswered
  question — including when you come back to it after looking at something else.

**The panel walks you through the questions.** When you pick an answer on a
round-button (pick one) question, the panel moves straight on to the next
question you **haven't answered yet** — one click per question. It skips over
ones you've already done, and wraps back round to an earlier one when there's
none left after it. It deliberately does *not* move when:

- you tick **Other** — you're about to type, so the text box stays put;
- you click an answer again to un-pick it — that question is open again;
- the question is a square-box (pick several) one — you might want more boxes;
- that was the last unanswered question — it stays where it is, and sending is
  up to you. It never presses **Send answer** for you.

A double click is fine: it answers the question you clicked, and the one that comes up
takes no click for half a second.

To move on yourself — for example after ticking boxes — use **Next question**,
the first of the three buttons (**Next question**, **Send answer**, **Don't
answer**). It goes to the next unanswered question the same way. While you can
click it, it's a solid **blue** button, so it never looks like the green **Send
answer** or the plain **Don't answer**. It's greyed out when every other
question already has an answer. Either way, the keyboard
focus lands on the first answer of the question you've moved to.

### If you don't want to answer one of them

Tick **Other** and say so in your own words, such as "no opinion, you choose".
Claude reads that like any other answer. To answer none of them, press **Don't
answer**.

A single question — which is what you'll usually get — has no tabs and no
**Next question** button. Until you have answered it, **Send answer** is greyed out and the
line beside it says *"Answer the question first"*.

**Don't answer** sends your refusal back. That's a real answer and a safe one:
Claude is told you declined, and it will usually just ask again in ordinary
conversation rather than getting stuck.

Take your time over it — **a question waits as long as you need.** Unlike a
permission request, which switchboard declines for you after five minutes, a
question has no time limit at all while switchboard is open: walk away, come
back tomorrow, and it is still there waiting. Your half-finished answer also
survives leaving the panel:
switch to **Changes** to look at the diff first, come back, and your ticks and
anything you typed are still there.

### Everything works from the keyboard

Tab into the list, **Up** and **Down** move between the answers of one question,
**Space** or **Enter** picks the one you're on (and on a pick-one question with
more to answer, moves you on to the next, just like a click). Tab moves on to
the buttons. If you're typing in an "Other" box, **Enter** is the same as
**Send answer**: it sends your answers once every question has one, and does
nothing before that.

When there's more than one question, Tab also reaches the **tab strip**, and
there **Left** and **Right** move between the questions (**Home** and **End**
jump to the first and last). Moving to a tab opens it straight away — you can't
end up looking at a question you haven't actually selected. Up and Down stay
inside the question you're on and never wander into another one.

### Two things worth knowing

- **"Allow all (this session)" does not answer questions.** It's a standing yes
  to *tool use*, not a standing yes to *you*. Questions always wait for a real
  person, even in a session where you've turned everything else off.
- **A question has no time limit, but Claude Code can take it back.** If it
  does, the panel closes by itself, and anything you had typed into it is not
  sent.

## When several sessions ask the same thing

Run a few sessions on the same job and they tend to hit the same wall at the
same moment — all of them wanting to run `npm test`, all of them stopped.

When **two or more sessions are waiting on exactly the same request**,
switchboard puts it on one card just above the workspace instead of making you
visit each session in turn. The card says how many sessions are asking, what
they want to run, and lists them by name. If the command is too long to show, or the
request has a setting the card has no place for, the card says **Not shown in full here:**
and names it. Press **Read all of it** to read the whole request before you answer; you
answer on the card itself.

The buttons:

- **Allow in all N sessions** / **Deny in all N sessions** — one click, every
  session on the card answered.
- Each session also gets its own **Allow** and **Deny** next to its name, so
  you can say yes to one and no to another. Answering one leaves the rest
  exactly as they were: still waiting, still yours to decide.
- **No "Deny with feedback" here** — not on the group button, where one
  explanation would be sent to every session as if it were about each of them,
  and not on the individual rows either, which are one line tall and meant for
  quick triage. If you want to explain yourself to one session in particular,
  its own card is where to do it. A plain Deny from this card still tells each
  session you decided deliberately and that it should not go looking for a way
  round.

While a request is on the grouped card, it is not also shown in its own
session's review bar — one question, one place to answer it. Answer or decline
one session's copy and, if that leaves only one session still asking, the card
goes away and the last question returns to that session's own bar.

Things worth knowing:

- **"Exactly the same" means exactly.** Same tool, same arguments, character
  for character. `rm -rf build` and `rm -rf /` are not the same request and
  will never share a card. Two sessions editing "the same file" in two
  different project folders are asking about two different paths, so they get
  asked separately too. The bias is deliberate: being asked twice is a small
  annoyance, and one click approving something you did not read is not.
- **One card at a time.** If a second, different group forms while a card is
  up, those sessions keep asking in their own cards until the first card is
  answered. A session that joins the group *while it is on screen* is asking
  the identical question, so it simply joins the count.
- **There is no "allow all" on the grouped card.** Every button answers only
  the requests listed on it. Standing permission is still a per-session choice,
  from that session's own bar.

A request belongs to the session that asked it. If that session ends — you hit
**Restart**, you close a popped-out window and it suspends, or it exits on its
own — anything still waiting in its bar goes with it. There is nothing left to
answer, so switchboard drops the question rather than showing it to whatever
runs on the card next.

## When a worker session asks

The sessions a project's [PM](26-projects.md#the-projects-pm) started for a job ask you like any other
session. You can answer them in the PM as well: the same question or review bar
stands above its message box, and on its board, in a violet box that says which item asks.
It is also in [Needs you](09-notifications.md#needs-you-everything-that-waits-in-one-place),
at the top of the Sessions list. It is one request in all of these places: answer it in
one, and it is gone from the others. See
[Answering from the PM](26-projects.md#answering-from-the-pm).

## Autonomy modes

Each session runs at one of four levels. **Click the shield chip under the
prompt box** and a list of the four opens — **ask**, **plan**, **auto-edit**,
**full-auto** — with a **✓** beside the one the session is set to. Click the
one you want. It works like changing the model: you always see what you are
picking, and nothing changes until you pick.

- **Hover a line** in the list to read what that mode does. Hover the chip
  itself for the mode it is on now.
- **From the keyboard:** with the chip focused, **Enter** or **Space** opens
  the list, **Up** and **Down** move, **Enter** picks, and **Esc** closes it
  without changing anything.
- Clicking the mode that is already ticked, clicking outside the list, or
  clicking the chip again just closes it.

*(Earlier versions changed to the next mode on every click, so you had to click
round to the one you wanted.)*

**There is one mode control, and it belongs to each session.** A new session
starts at the mode set in
[**Settings ▸ Sessions ▸ New sessions start in**](10-settings.md#new-sessions-start-in),
**ask** unless you change it (it offers ask, plan and auto-edit; full-auto is
left off on purpose). That setting only decides where a new session begins and
never shows on one. A session started by [dispatch](20-dispatch.md) starts at
the mode its role sets, and **Duplicate**, **Fork**, a conversation reopened
from history and a session another session started begin at **ask**. A
session restored when switchboard starts, or restarted, keeps the mode it had. From then on, each session keeps whatever
you set on its chip. *(Earlier versions also had a shield chip in the title bar
that set the mode for new sessions. Having two controls was confusing, so it's
gone.)*

| Mode | What runs without asking you | What still stops for you |
|---|---|---|
| **ask** | Reading files inside the session's folder, and **anything your Claude Code settings already allow** (see [below](#what-decides-when-you-get-asked)). | Everything else: file changes, shell commands, web fetches, and reading anything outside the folder. The safe default. |
| **plan** | Reading and exploring. | Claude writes you a plan and changes nothing until you approve it. Claude Code enforces that block itself. See [Approving a plan](#approving-a-plan). |
| **auto-edit** | File edits inside the session's folder. | Shell commands, web fetches, and reading anything outside the folder. |
| **full-auto** | Everything. | Almost nothing — see below. |

On a Claude Code session, changing the mode applies **the next time the session
starts or resumes** — Claude Code can't switch modes mid-flight. An AI that can
switch mid-flight, such as Codex, switches straight away.

Hover a mode chip to read what the mode means. The first part is true of any
AI; on a Claude Code session it goes on to say which of Claude Code's own
modes it is (auto-edit is Claude Code's `acceptEdits`, full-auto its
`bypassPermissions`). Other AIs don't get those lines, because they aren't
about them.

**The one time a session changes mode by itself** is when you approve a plan:
it leaves **plan** and carries on as an **ask** session. The chip under the
prompt box then reads **ask now · plan at next start** — where the session is,
and what it is set to go back to. Pick from the chip's list to change
what it starts at next time; if you pick the mode the session is already in,
it goes back to showing just that one.

### Approving a plan

A session in **plan** mode reads, thinks, and then asks you whether to go ahead
with the plan it wrote. That question arrives as an approval bar,
like any other — it reads **Approve this plan?**, with the plan underneath, laid
out as the document it is: headings, lists and all. A long plan scrolls inside
the bar, so the buttons stay where they are.

- **Allow approves the plan, and the session leaves plan mode.** From then on it
  behaves as an **ask** session does: it starts the work, and each file change
  or command comes to you as its own approval. Approving the plan is not
  approving the edits. The mode chip changes to say so — see above.
- **There is no Allow all (this session) on a plan.** On any other bar that
  button means you will not be asked again until the session next starts; on a
  plan it would approve the plan *and* every change that follows from it in one
  press, which is the opposite of what plan mode is for. Once the plan is
  approved the session is an ask session, and the button is there on its very
  next approval if that is what you want.
- **Deny keeps it in plan mode.** Nothing is changed. Claude tells you it was
  turned down, and you can say what you want different — **Deny with
  feedback…** puts your reason in front of it.
- **While it is planning, you are not asked about commands or edits**, because
  it does not attempt any. It can still ask you a *question*, the way any
  session can.
- **The mode chip follows it out of plan mode.** Under the prompt box it reads
  **ask now · plan at next start**: the session is an ask session from here,
  and it is still *set* to start in plan mode next time.

One thing to know: the bar shows the plan on a single line, so a long plan is
hard to read there. That is a known rough edge.

### What full-auto really is

**full-auto is not a gentler version of "skip the prompts" — it is that.** It
starts Claude Code in its `bypassPermissions` mode, which is the same mode the
`--dangerously-skip-permissions` flag turns on. Every tool call runs the moment
Claude asks for it, including writes *outside* the session's folder and into
files a normal mode would never touch unasked. It is not a sandbox: nothing is
containing what a command can reach, only whether you were asked first.

A short list of things still hold, and they are all Claude Code's, not
switchboard's:

- **`deny` rules in your `settings.json`** block in every mode, this one
  included. (`allow` rules stop meaning anything, because nothing is being
  asked.)
- **Explicit `ask` rules** you have written still prompt.
- **Things that need an actual person** — a question Claude asks you, and an
  MCP tool marked as needing a human — still wait for you.
- **`rm` aimed at a critical path** still prompts.

That is the whole list. Use full-auto where you would be happy to hand someone
else the keyboard for the length of the task.

### What decides when you get asked

**Claude Code does, and only Claude Code.** You are asked exactly what you would
be asked running `claude` yourself in that folder on that mode — no more, no
less. Switchboard chooses the mode and then presents the questions Claude Code
decides to ask; it does not keep a list of its own.

**Your Claude Code settings count, in every mode, including ask.** Claude Code
reads *allow rules* from its settings files: your own (`~/.claude/settings.json`)
and the project's (`.claude/settings.json` and `.claude/settings.local.json` in
the session's folder). Anything a rule allows runs without asking, and
Switchboard isn't consulted. If a project's settings allow `Write` and `Edit`,
an **ask** session in that folder won't ask you about file changes. That isn't a
fault: it's your settings speaking, and Switchboard never overrides them or
changes those files. If a session isn't asking about something you expected it
to, check those files for an allow rule (`/permissions` in a Claude Code session
lists them), and check the mode chip for **allow all**. The project's own settings
count once you use them: see
[A project with Claude settings of its own](#a-project-with-claude-settings-of-its-own).

> **⚠️ This changed, and it changed in the direction of FEWER prompts.**
> Switchboard used to keep its own table of which tools to stop for, because of
> how the old approval mechanism worked — it saw every tool call and had to
> decide for itself which ones deserved a person. That table was deliberately
> *stricter* than Claude Code:
>
> - Under **auto-edit** it brought **every** shell command to you, including the
>   in-folder housekeeping Claude Code's own accept-edits mode waves through —
>   `mkdir`, `touch`, `mv`, `cp`, `rm`, `sed`. **You will no longer be asked
>   about those.**
> - Under **ask** and **auto-edit** it also asked before Claude read a file
>   *outside* the session's folder. **That is now Claude Code's call too.**
>
> The old note here said being asked when you expected not to be is a small
> surprise and the other way round is not — which is still true, and is why this
> is called out rather than quietly dropped. If **auto-edit** felt right to you
> partly because switchboard was adding that extra layer, **use ask instead**:
> it stops for every tool call your Claude Code settings don't already allow,
> and it is the mode that has not changed.
>
> Why it changed: the extra layer rode on a mechanism that also had a hole in it
> — it could not answer some questions at all, and Claude Code asked you a second
> time in the terminal when it tried. Removing the terminal removed both halves.
> See [Direct mode](12-direct-mode.md).

### A project with Claude settings of its own

A project can bring its own settings for Claude Code: hooks, tool servers, allow
rules, prompts that start at a set time, plugins, skills and more. They are in its
`.claude` folder and in `.mcp.json`.

**If you have not trusted the folder in Claude Code yet, the session opens without
them, and its card shows what they are.** It is not held up, and neither is a worker
session that a PM starts there. If you have trusted the folder, everything is as ever
and there is no notice.

The notice lists the programs the settings would start and the servers they would
connect to, with the exact command, and prompts that start at a set time. Then comes
every other setting with its value, an environment and addresses first, and then the
names of the other files and folders in `.claude`, whose contents it does not show or
does not show in full. When there is more than fits, it says so, and
**Show all of it** opens the rest. A line break shows as `↵`, and a character you could
not see as its number, like `<U+200B>`. You have two choices:

- **Use them and open the session again.** The session closes and opens again with the
  settings, and the conversation goes on. If it is busy, you are asked first.
- **Leave them out.** The session goes on as it is, and the notice is gone.

Good to know:

- **"Use them" is the same answer as trusting the folder in Claude Code in a
  terminal.** Claude Code keeps it itself. It holds for the whole project and its
  worktrees, here and in a terminal: settings in other folders of the project count
  then as well. You are not asked again when any of them change. In a session that
  started in a folder further down, the notice also shows the settings of the folders
  above it.
- **A plugin in the project's `.claude/skills` comes one session later.** It is not yet
  in the session that opens again with "Use them", but it is in the next one that starts
  there.
- **"Leave them out" is for the settings as they are now.** Switchboard keeps that
  answer. When the settings change, you are asked again. To take it back, go to
  **Settings → AIs → Folders with Codex or Claude settings of their own** and press
  **Ask again**.
- **While they are left out, your own tool servers that run on this computer are off
  in that session too.** Claude Code leaves both out together. Servers on the web, and
  your own hooks and settings, stay on, and so does what Switchboard gives a session.
- **The project's `CLAUDE.md` is still read.** So are skills and agents that are
  nothing but instructions, and those are no reason to ask. Neither are settings that
  only pick a model or say what is refused.
- **One answer is enough for a project.** With several sessions open there, "Use them"
  takes the notice off all their cards. The sessions that were already open get the
  settings when they next start.
- **Only you can answer, in the app.** A PM or another session cannot, and there is no
  button for it in a notification.
- **Settings that cannot be read are left out**, and so are settings that are too large
  or too many to show. The card says which it was, and what to do.
- **With an older Claude Code, when it gives no answer, or when the project's tool
  servers cannot be read,** the project's `CLAUDE.md`, skills and agents are off as
  well, and your own tool servers stay on. The card says so. If your Claude Code is an
  older one, update it and start the session again. Until then Switchboard keeps a "Use them" itself, for the settings as they are now. It does
  the same for your home folder, which Claude Code does not remember.

### When Claude Code's auto mode blocked a step

Claude Code has a mode of its own called **auto mode**, where a second model
checks each step instead of asking you. It is not one of Switchboard's four
modes, and Switchboard never starts a session in it. A session may still end up
in it if the mode is changed somewhere else while the session runs, perhaps
from your phone through [Remote Control](27-remote-control.md). That route
has not been confirmed yet.

In auto mode, Claude Code sometimes **refuses a step**: a shell command, an edit
to a project file, a web page. Claude carries on without it, and sometimes the
turn ends with the job unfinished. When a turn ends with steps auto mode
refused:

- **The conversation says what was blocked**, at the end of the turn, in one
  calm line with a grey bar at its edge: *"Claude Code's auto mode blocked this
  step"* (or *"these 3 steps"*), then each step: the tool, what it would have
  acted on (the command, the file or the web address) and the reason Claude
  Code gave. Long lists show the first eight and count the rest.
- **The session counts as needing you, not finished.** Its status reads as
  waiting for you, it is counted in the "need you" readout, and your usual
  needs-you sound and pop-up apply. The turn does finish first, so you may hear
  the finished sound just before the needs-you one. It goes back to normal as
  soon as you send the session a message.
- **Switchboard can't allow the step from the line.** Auto mode is Claude
  Code's own check, and Switchboard does not judge or override it. Newer Claude
  Code appears to be able to offer you the choice itself after the turn. If
  it does, it arrives in the session as an ordinary
  [approval bar](#answering-a-request). What **Allow** does there has not been
  confirmed yet. If no bar comes, add an allow rule to Claude Code's settings,
  or move the session to a mode that asks you, and then ask Claude to try
  again.

A turn where nothing was refused looks exactly as before. Steps refused by one
of your own `deny` rules are not listed: that is your settings speaking, not
auto mode. The line is not kept when the app restarts.

*Not yet checked against a real session:* this was built from Claude Code's
published message formats without running a real auto-mode turn, so whether
Claude Code 2.1.352 sends its allow prompt to Switchboard at all is still open.

## Good to know

- **Plan mode asks you to approve the plan, and your answer counts.** A plan
  session changes nothing while it is planning — Claude Code enforces that
  itself, and no approval is asked for because no change is attempted. What it
  does ask is whether to go ahead with the plan, and **Allow on that bar is what
  ends the read-only part**: the session leaves plan mode and starts the work,
  asking about each change as it goes. See [Approving a plan](#approving-a-plan).
  (Earlier versions of this page said plan mode never asks in the app, and then
  that it stays read-only whatever you click. Neither was right.)
- **Nothing is ever auto-approved by switchboard.** The only thing that answers
  *allow* without showing you the question is **Allow all (this session)**, and
  that is you having answered it in advance. Everything else, if it can't reach
  you, is handled by one of the two rules below — and neither of them says yes.
- **switchboard names the mode; it never leaves it to chance.** Each of the four
  modes maps to one of Claude Code's own permission modes, and switchboard says
  which one every time it starts a session. That matters most for **ask**: it
  used to say nothing and let Claude Code choose, and recent versions changed
  what Claude Code chooses — on a Pro, Max or Team plan a session that specifies
  nothing now starts in **auto** mode, where a second model reviews each action
  instead of you. An **ask** session is now told to stop for *you*, which is
  what the name always promised. The reviewing model is Claude Code's own
  control (**Shift+Tab** inside its interface), and switchboard has no way to
  reach it now that sessions run without a terminal — if you want it, run
  `claude` yourself in the project folder.
- **If switchboard can't reach you, it stops asking.** When does that happen?
  On **macOS**, closing the window leaves your sessions running in the
  background. On any platform, switchboard's display can crash while the
  sessions underneath it keep running. (On **Windows and Linux** closing the
  window quits switchboard, so only the crash case applies.) There is also a
  **five-minute limit** on any single request: one left unanswered that long
  counts as unreachable too. (A *question* — the kind with clickable answers —
  has no time limit at all; it waits for you. See [When Claude asks you a
  question](#when-claude-asks-you-a-question).)

  There is no terminal prompt behind it: Claude Code is waiting on switchboard
  and on nothing else, so leaving the question unanswered would leave the
  session stuck for ever. Switchboard **declines** it instead, and tells Claude
  plainly that nobody was available rather than that it was blocked — so it
  stops and waits for you rather than hunting for a way round, or asking again
  into an empty room. When you're back, tell it to carry on and the request
  comes back as a normal one. If you want a session to
  keep going while you're away, turn on **Allow all (this session)** before you
  leave.
- **A question can't outlive the session that asked it.** If a session dies
  while an approval is on screen, the question dies with it — nothing is left
  waiting on an answer that can no longer go anywhere. Starting the card again
  clears the bar and begins fresh.
- **full-auto** is shown in red as a reminder.
- **The hover is the short version of this page.** Every mode control carries a
  description of what the mode does; if you only ever read one thing about
  autonomy, read the one on **full-auto**.

---

[← Back to Contents](contents.md)
