<p align="right"><a href="contents.md">☰ Contents</a></p>

# Keyboard & commands

> Status: draft

switchboard has application-wide keyboard shortcuts for the things you do
constantly: moving between sessions, opening and closing them, and hiding
chrome. They exist so a workspace with eight sessions doesn't turn into eight
mouse trips.

On a Mac, use **⌘** everywhere this page says **Ctrl**.

## Find something in a session

Press **`Ctrl+F`** to search the session you're looking at. Type, and `Enter` /
`Shift+Enter` step through the matches; a count sits beside the box; `Esc`
closes it and puts your cursor back.

It searches the *whole* session, including the parts scrolled out of memory and
the tool output your detail level is hiding, and jumping to a match opens
whatever was folded over it. On the **Changes** tab the same key opens the diff
editor's own find. Full details: [Finding something in a session](16-find.md).

## The command palette — everything, in one list

![The command palette open over a session: a search box, and every command with its shortcut](img/command-palette.png)

Press **`Ctrl+Shift+P`** (or click **▸ commands** in the title bar) to open the
command palette: a searchable list of everything switchboard can do, each with
its shortcut shown next to it. Start typing to narrow it down, `↑`/`↓` to move,
`Enter` to run, `Esc` to close.

You don't have to type a command's name exactly — initials work, so `cs` finds
**Close session**.

The palette also lists your open sessions by name, so **Go to trading-app** is
a couple of keystrokes even when you can't remember which number it is.

Commands that aren't available right now still appear, greyed out, with the
reason beside them — "No session is focused", say. Nothing is ever hidden from
you; the palette is the map of what exists.

It's also the answer to "what was that shortcut again?" — you never need to
memorize this page.

## Go to whatever needs you next

Press **`Ctrl+Space`** to jump to the next session that's waiting on you. Press
it again for the one after that. With seven or eight sessions running, this —
not hunting through the grid — is how you work: it's an inbox, and you're
clearing it.

It goes in order of how much the session is holding things up:

1. **Needs permission** — Claude is blocked, waiting for you to allow or deny.
2. **Needs input** — Claude has asked you something.
3. **Crashed** — the session died and needs a restart.
4. **Done** — finished, and you haven't looked at the result yet.

Within each of those, the session that's been waiting longest comes first.

Each press takes you somewhere new rather than dropping you on the same session
twice. When you reach the end, the next press starts again from the top. If
nothing is waiting, `Ctrl+Space` does nothing at all — no jumping to a random
session just because you pressed a key.

A session leaves the queue when it stops needing you: answer its permission
prompt or reply to its question and it's gone from the list. A **Done** session
leaves as soon as you look at it.

The **Events** panel on the right is this same list, in this same order —
whichever row is marked **next** is exactly where `Ctrl+Space` will take you.
Clicking a row there counts as visiting it, so the shortcut won't send you
straight back to it.

It counts every project. When the next session that needs you is in another
project, that [project's workspace](07-workspace.md#a-workspace-for-each-project)
comes on screen with it.

When you land, the session is outlined in the Sessions list for about a second
and a half — counted from when the outline appears on screen, so a busy machine
delays it rather than eating it — and you can still see *which* one called you
after the screen has changed. Then the outline goes away by itself. See
[Who needs you, in the Sessions list](09-notifications.md#who-needs-you-in-the-sessions-list).

## Moving between sessions

| Shortcut | What it does |
|---|---|
| `Ctrl+1` … `Ctrl+9` | Jump to the 1st … 9th session: pinned ones first, then those of the project on screen |
| `Ctrl+PageDown` | Next session, in the same order |
| `Ctrl+PageUp` | Previous session, in the same order |

The numbers follow the **Sessions list, top to bottom** (left to right if your
sessions are listed across the top): in a project its PM first, then its work, then your
own sessions there. Items that have no session yet are not counted. **Only the sessions of the
[project on screen](07-workspace.md#a-workspace-for-each-project) count**, so these
shortcuts never take you to another project.
**[Pinned sessions](02-sessions.md#pinning-a-session-you-always-want-to-find) are
counted before everything else**, whatever project they are in: their cards are on
screen too. With two sessions pinned, they are `Ctrl+1` and `Ctrl+2` in every
project, and the project's own sessions start at `Ctrl+3`. Next and previous session
go by the same order. Whatever is third is
`Ctrl+3`. If the project has four sessions, `Ctrl+7` does nothing at all. With the
Home workspace on screen, they count the sessions that are in no project.

To go to a session of another project, use `Ctrl+Space`, the command palette
(`Ctrl+Shift+P`, then part of its name) or its row in the Sessions list.

Collapsing a project or a group hides its rows but doesn't renumber anything: sessions inside
a collapsed group still count, and jumping to one brings it up as usual.

Next and previous wrap around: from the last session, `Ctrl+PageDown` takes you
back to the first.

## Working with the focused session

| Shortcut | What it does |
|---|---|
| `Ctrl+N` | New session — opens the folder picker, in whichever window you press it (see [pop-out windows](07-workspace.md#pop-out-windows)) |
| `Ctrl+W` | Close the focused session (asks first) |
| `Ctrl+Shift+O` | Pop the focused session out into its own window, or dock it back |
| `Ctrl+Shift+↓` | Show less of the focused session — one rung down |
| `Ctrl+Shift+↑` | Show more of the focused session — one rung up |
| `Ctrl+Shift+M` | Maximize the focused session, or put the layout back |
| `Ctrl+Alt+P` | Pin or unpin the focused session |
| `Ctrl+Alt+↑` | Move the focused session up in its group |
| `Ctrl+Alt+↓` | Move the focused session down in its group |
| `Ctrl+Shift+L` | Switch the whole workspace to the next layout: Grid → Focus → Queue |
| `Ctrl+Shift+P` | Open the command palette |
| `Ctrl+,` | Open Settings — theme, language, quiet hours, phone push |
| `Ctrl+F` in Settings | Go to its [search box](10-settings.md#find-a-setting) |
| `Ctrl+Space` | Go to the next session that needs you |
| `Ctrl+E` | Show or hide the Events drawer |
| `Ctrl+Shift+E` | Show or hide the [Explorer](21-files.md), the files of the session you're in |
| `Ctrl+B` | Show or hide the Sessions list |
| `Ctrl+P` | [Go to file](21-files.md#go-to-file): open a file by typing part of its name. Works while you're typing a prompt or reading a file, but not in a terminal, which keeps `Ctrl+P` for itself |
| `F2`, `Delete` | In the [Explorer](21-files.md#making-renaming-and-deleting-files)'s list: rename, or delete to the Recycle Bin (it asks first) |
| `Ctrl+Shift+F` | [Search across files](21-files.md#search-across-files): find text in the files of the session you're in. Something you'd selected is looked for straight away. Works while you're typing a prompt or reading a file, but not in a terminal |
| `Ctrl+O` | Open a file in a document tab (also **File › Open File…**). Works while you're typing a prompt |
| `Ctrl+=` | Make everything bigger. `Ctrl+Shift+=` (that is, `Ctrl` and `+`) and the keypad's `+` do the same |
| `Ctrl+-` | Make everything smaller |
| `Ctrl+0` | Back to the normal size |
| `Ctrl+Alt+=` | Make only the conversation and the prompt box bigger |
| `Ctrl+Alt+-` | Make only the conversation and the prompt box smaller |
| `Ctrl+Alt+0` | Conversation and prompt box back to their normal size |

**Zoom** scales the whole window — every panel, every menu, all the text —
and it works wherever the keyboard happens to be, including while you're
typing a prompt or reading a file. The three commands are also in the
**View** menu. The size you choose is remembered the next time you open
switchboard, and pop-out windows use the same size as the main one. It stops
at roughly half size and double size, so you can't zoom the app out of reach;
`Ctrl+0` always brings it back.

**Conversation text size** is the same idea for the conversation alone: add
`Alt` and only the conversation and the prompt box change size, while the
Sessions list, the tabs and the panels stay as they are. It steps from 80% to
200%, is remembered, applies to pop-out windows too, and is in
[Settings ▸ Appearance](10-settings.md#conversation-text-size) as three buttons.
The two add up — window zoom multiplies whatever conversation size you chose.
Unlike window zoom, these three do **not** work while you're typing in the
prompt box or a terminal (on many keyboards `Ctrl+Alt` is the `AltGr` key, and
`AltGr`+`0` types a character there). Click the conversation first. In the
palette they are **Conversation text: bigger**, **…: smaller** and **…: normal
size**.

`Ctrl+W` asks before it closes, because closing a session ends it and removes
its card — the same confirmation you get from the tab's **✕**.

`Ctrl+Alt+P` pins the session you're in. A pinned session sorts to the top of
the Sessions list, its card stays on screen in every project, it is never
minimized behind your back, and it is skipped by **Close all sessions** — see
[Pinning a session](02-sessions.md#pinning-a-session-you-always-want-to-find).
It does not force the session to stay expanded; you can still collapse, tab or
hide it yourself.

`Ctrl+Alt+↑` and `Ctrl+Alt+↓` move the session you're in up and down the
Sessions list, inside its own group — the keyboard version of dragging the row.
The order is saved with your workspace, and since the list is what `Ctrl+1`…
`Ctrl+9` counts against, arranging it is how you choose which session is
`Ctrl+1`. A pinned session still sits above the rest of its group, so the
shortcut stops at the one above it rather than pushing past — see
[Putting sessions in the order you want](02-sessions.md#putting-sessions-in-the-order-you-want).
Note the modifier: `Ctrl+Shift+↑`/`↓` above resize the *card*, `Ctrl+Alt+↑`/`↓`
move the *row*.

`Ctrl+Shift+↓` and `Ctrl+Shift+↑` walk the focused session down and up the
four-rung ladder — expanded, collapsed, tabbed, hidden. None of them stops the
session. They act on the session you're *in*, so once it's collapsed or hidden
it's a click that brings it back rather than a key; see
[Organizing your workspace](07-workspace.md#getting-a-session-out-of-the-way).

`Ctrl+Shift+M` blows the session you're in up to fill the workspace and folds
everything else away; press it again — or double-click the
card's header — and the workspace goes back exactly as it was.
`Ctrl+Shift+L` cycles the three
[layout modes](07-workspace.md#arranging-the-whole-workspace); the palette also
lists each one by name (**Layout: Grid**, **Layout: Focus**, **Layout: Queue**)
so you can go straight to one instead of cycling.

The rest live in the palette without a shortcut of their own: **Toggle Changes
view**; **About this build**, which tells you exactly which version you're
running (see
[Troubleshooting](11-troubleshooting.md#which-version-am-i-running)); and the
four that name a rung outright — **Expand session to its full card**,
**Collapse session**, **Stack session with the tabbed sessions** and
**Hide session (keeps it running)**.

Search for **needs you** and you get the nine that set [what a session may do
when it wants your attention](07-workspace.md#when-a-session-interrupts-you) —
four for every session at once, and four plus **follow the default** for the
session you're in.

## Reading the conversation with the keyboard

The conversation in the Session tab is full of things that open: command boxes,
edit boxes, the **IN** and **OUT** sections inside a command box, folded
thinking, long prompts collapsed to one line, and the **Fold reply** and
**Fold all earlier replies** buttons under each of your prompts (they show
while you are on them). All of them work without the mouse.

Press **`Tab`** until the conversation gets a highlight around it — from the
prompt box, `Shift+Tab` a couple of times gets you there. A short reminder of
these keys appears in the strip above the conversation while you're in it. Then:

| Key | What it does |
|---|---|
| `↓` | Move to the next control — something that opens, or a Copy button on code |
| `↑` | Move to the previous one |
| `Home` | Jump to the first one in the conversation |
| `End` | Jump to the last one |
| `Enter` or `Space` | Open or close the one you're on — or copy, on a Copy button |
| `Esc` | Step back out to the conversation as a whole |
| `Page Up` / `Page Down` | Scroll, as usual |

Coming in from the top with `↓` starts you at the **beginning** of the
conversation; coming in with `↑` starts you at the **end**, which is usually
what you want — the newest activity is at the bottom.

Whatever you're on is outlined, so you can always see where you are. Pressing
`↓` on the very last one (or `↑` on the very first) scrolls instead of moving,
rather than doing nothing.

**The whole conversation is a single `Tab` stop**, on purpose. A long session
has hundreds of boxes in it, and if each one took its own `Tab` press the prompt
box underneath would be a hundred presses away. So `Tab` gets you *into* the
conversation, the arrows move *within* it, and one more `Tab` takes you out to
the prompt box.

**Getting back to the newest message.** Walking the boxes scrolls the view to
whatever you're on, so after a walk the conversation is no longer stuck to the
bottom and new output won't move you. Two ways back, both keyboard-only:

- `Esc` to step out to the conversation as a whole, then `End` or `Page Down` —
  scrolling all the way to the bottom re-sticks it.
- `Esc`, then one `Tab` onto the **`↓ Jump to latest`** button that appears just
  above the prompt box while you're away from the bottom, and `Enter`. Focus
  comes straight back to the conversation afterwards, so the next `Tab` is the
  prompt box as usual.

**Getting back to where you stopped reading.** When a session wrote more while
you were away, an **`↑ Where I left off`** button sits in the same strip, just
before `↓ Jump to latest` — see
[Coming back to a session that kept working](03-session-view.md). `Esc`, then
one `Tab` reaches it, and `Enter` scrolls to the "New since you last looked"
line; focus comes back to the conversation, as with Jump to latest. When both
buttons are showing, a second `Tab` reaches `↓ Jump to latest`.

Note that `End` *inside* the walk goes to the last **box**, which is not the
same as the end of the conversation — a session whose latest activity is plain
text has no box down there to land on. That's what the button is for.

Screen readers are told the truth about all of this: each opener announces
itself as a button and says whether it's currently open or closed, and reading
the conversation with a screen reader's own navigation keys reaches every one of
them regardless of `Tab`.

**Each conversation is named after its session.** With several cards on screen
there are several conversations, so jumping between regions announces
*"Conversation — my-project"* rather than four things all called
"Conversation" — you can tell which session you've landed in without reading
anything in it. Rename a session and its conversation is renamed with it.

**The prompt box's autocomplete is announced too.** When typing `/` or `@`
opens the list, a screen reader says which list it is and how many entries are
in it — "Slash commands, 12 available" — and then reads out each row as ↑ / ↓
move through it. Your cursor never leaves the prompt box, so you can keep
typing to narrow the list down while it's open.

## Shortcuts that move things say what they did

Three shortcuts rearrange the window rather than taking you somewhere, and all
three are confirmed only by what you can see: the row hops, the card folds away,
a pin appears. Each one is now read out as well, so you don't have to look to
know it worked.

| What you press | What you hear |
|---|---|
| `Ctrl+Alt+P` | *"trading-app pinned"*, or *"trading-app unpinned"* |
| `Ctrl+Shift+↓` / `Ctrl+Shift+↑` | how much of it is showing now — *"trading-app collapsed"*, *"…stacked with the tabbed sessions"*, *"…expanded"* |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓` | where the session sits in its group — *"trading-app is now 2 of 5 in Backend"* |

**The four commands in the list that do the same thing say it too.** *Collapse
session*, *Stack session with the tabbed sessions*, *Expand session to
its full card* and *Hide session* have no shortcut of their own — the two arrow
shortcuts above are the quick way — so their only user is somebody who opened the
command list, typed a title and pressed `Enter`. You now hear the same sentence
you'd hear from the shortcut, because pressing `Enter` in a list and getting
silence is exactly as unhelpful.

Four things about these that are deliberate:

- **You hear where it ended up, not what you asked for.** Press `Ctrl+Shift+↑`
  and you're told the size the session actually reached. If something else moved
  it in the same instant, what you hear is where it really is.
- **A shortcut that couldn't do anything says so.** At the top of a group,
  `Ctrl+Alt+↑` answers *"trading-app is still 1 of 5 in Backend"*; on a session
  already at full size, `Ctrl+Shift+↑` answers *"trading-app is already
  expanded"*. Silence would be indistinguishable from a shortcut that has stopped
  working, which is the one thing worse than a shortcut that does nothing.
- **Hiding a session tells you how to get it back**, because from the keyboard
  that's the one step you can't simply undo. You hear *"trading-app hidden, still
  running — use Go to trading-app in the command list to bring it back"*. The
  session keeps working the whole time; it just isn't in the workspace.
- **These act on the session you're in, so a session that has left the
  workspace is out of their reach.** Once `Ctrl+Shift+↓` has collapsed a
  session, it isn't the session you're in any more and the shortcuts stop
  applying to it — press one and you'll hear *"No session is focused"* (see the
  next section). Bring it back by clicking its row or pill in the
  Sessions list, or `Ctrl+1`…`Ctrl+9`, and the shortcuts reach it again. That
  isn't new; it's
  [how the ladder has always worked](#working-with-the-focused-session).

Using these from a **popped-out session window**. These act on the session in
that window:

| Shortcut | In a popped-out window |
|---|---|
| `Ctrl+Alt+P` | Pins or unpins that session |
| `Ctrl+F` | Opens find over that session, in its own window |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓` | Moves that session up or down the Sessions list |
| `Ctrl+Alt+=` / `Ctrl+Alt+-` / `Ctrl+Alt+0` | Changes the conversation text size — for every window, this one included |
| `Ctrl+W` | Closes that session. It asks first, as always, and asks in that window |
| `Ctrl+Shift+O` | Brings that session back into the main window |

The first four leave you in the pop-out. Every other shortcut is handed back
to the main window and acts there. What happens next is **said in the window
you end up in**. If the shortcut did something, the main window comes forward
and says it. If it could not be used, you stay in the pop-out and the reason is
said there.

The shortcuts that arrange cards in the main window (the ladder and maximise)
have nothing to act on from a pop-out, because that session's card is not in
the main window. You hear *"That shortcut arranges the main window, and this
session is in a window of its own"*. Press `Ctrl+Shift+O` to bring the session
back, and they work on it again.

A screen reader in a pop-out used to hear nothing at all; now every pop-out has
the same announcements the main window has, and only one window ever speaks, so
nothing is said twice.

## A shortcut that can't be used right now tells you why

Plenty of shortcuts only make sense some of the time. `Ctrl+Alt+P` pins *the
session you're in*, so with no session focused there's nothing for it to pin;
*Go to the next session that needs you* has nothing to go to when nothing is
waiting. Until now, pressing one of those did **absolutely nothing** — no sound,
no message, no change on screen — which is indistinguishable from a shortcut that
has broken.

Now it says why, in the same words the command list shows next to the greyed-out
entry: *"No session is focused"*, *"Nothing is waiting on you"*, *"No sessions
are open"*. This applies to every shortcut in the app, not a chosen few.

Two things worth knowing:

- **A key nothing is bound to stays completely silent.** If you mistype a
  shortcut — a modifier off, a wrong letter — you hear nothing, because that
  isn't a shortcut that can't be used, it's a keystroke switchboard has no
  opinion about. Only a real shortcut for a real command speaks.
- **Holding the key down says it once.** Auto-repeat has never triggered a
  shortcut and it doesn't trigger the message either.

If you'd rather see the reason than hear it, the command list is the other half
of the same answer: open it with `Ctrl+Shift+P` and anything unavailable is
greyed out with its reason beside it.

## Working the rest of the window with the keyboard

Everything outside the conversation works from the keyboard too — the Sessions
list, the tabs across the top of a card, and the Events drawer.
`Tab` moves forward through them, `Shift+Tab` back, and whatever you're on is
outlined so you can always see where you are. `Enter` or `Space` does what
clicking would do.

### The Sessions list

`Tab` walks the list one control at a time, top to bottom:

| What you're on | What the keys do |
|---|---|
| The arrow in front of a project | `Enter` shows or hides the work running in it |
| A project's name | `Enter` opens its PM, with its board |
| The words under a session, such as **3 helpers** | `Enter` shows or hides a line for each helper |
| A line of a project's work | `Enter` opens the worker session, or the board when it has none |
| A group's name | `Enter` folds the group shut, `Enter` again opens it |
| The colored dot beside it | `Enter` changes the group's color, one step per press |
| A session's name | `Enter` brings that session up in the grid |
| The **✕** at the end of a row | `Enter` ends the session (it asks first) |
| **+ group** at the top | `Enter` makes a new group |
| **+ session** beside it | `Enter` opens the folder picker for a new session |

A session row reads out as its name and its state together — *"trading-app —
Wants permission to run"* — so you don't have to see the little mark at the end
of the row to know what it's asking for. The session you're currently looking at is
announced as the current one. With the list across the top, each pill is a
button in the same way: `Tab` reaches it and `Enter` goes to that session.

The right-click menu on a row is on the keyboard too: with a session's name
selected, press **`Shift+F10`** (or the **Menu** key, if your keyboard has one)
and the same menu opens, with the first item already selected. `↑` and `↓` walk
it, `Enter` picks, and `Esc` closes it and puts you back on the row you started
from. That menu is where **Open changes**, **Rename…**, **Pin session** and
**Close session** live, so renaming or pinning a session doesn't need a
double-click. It is the same menu whether your sessions are listed on the left
or across the top.

A tab across the top of the workspace has one too: move to the tab and press
**`Shift+F10`**. It is the same session menu with a few things about the tab
added (Duplicate, Pop out, Close other tabs); see
[Right-click a tab](07-workspace.md#right-click-a-tab).

Two things that used to be on it have moved. **Move up** and **Move down** are
the `Ctrl+Alt+↑` / `Ctrl+Alt+↓` shortcuts above. The setting for one
session, **When it needs you**, is on that session's own card: open its **⋯**
menu. It is an ordinary drop-down, so `Tab` reaches it and the arrow keys
change it. It is also in the command palette for the session you're in:
search for *this session*. (**On submit** was there too until 0.8.134, when
that setting was removed.)

#### Moving a session into a group without dragging

Keep walking that menu past **Close session** and you reach **Move to group** —
every group you've made, then **No group**, with a tick beside the one the
session is in now. `Enter` on any of them moves it, exactly as
[dragging the row onto that group](07-workspace.md#groups) would;
`Enter` on **No group** takes it out of its group, the same as dropping it on
empty space.

The move is read out when it happens — *"trading-app moved to Backend"* — and
you're left standing on the row in its new home, ready to press `Shift+F10`
again. If the group you moved it into happens to be folded shut, you land on
that group's name instead, which tells you it's closed; `Enter` opens it.

[Automatic groups](07-workspace.md#automatic-groups) aren't on the list. Their
membership is worked out from the session's folder rather than chosen, so there
is nothing there to pick — the same reason you can't drag a session into one.

### The tabs on a card

**Session**, **Changes** and **History** are a proper tab strip, which means one
`Tab` press gets you to it and the arrows move inside it:

| Key | What it does |
|---|---|
| `→` / `←` | Move to the next / previous tab (it wraps around) |
| `Home` / `End` | First / last tab |
| `Enter` or `Space` | Switch to the tab you're on |

Moving with the arrows doesn't switch views — it only moves the highlight — so
you can walk past **Changes** without making it load a diff you didn't want.
Press `Enter` when you get to the one you mean.

Tabs that aren't ready yet stay in the walk and announce themselves as
unavailable, rather than being skipped as though they didn't exist.

**A card also speaks up when its session stops.** If a session ends, refuses to
start, or goes suspended, the card covers itself with a panel — and that panel
is read out when it appears, named after its session, so you learn about it
without being on that card. See
[Restarting a dead session](02-sessions.md#restarting-a-dead-session).

### The Events drawer

The drawer is closed until you open it. **`Ctrl+E`** opens and closes it, and
it's in the command palette as *"Show or hide the events drawer"* — so you never
need the mouse to reach what's inside. Opening it puts your cursor in the
drawer, and closing it puts your cursor back where it was — **`Esc`**,
`Ctrl+E` again, the palette entry, and the **✕** in the drawer's header all do
that.

It isn't a dialog, so `Tab` walks out of it into the rest of the window as
normal — nothing is trapped.

The **first `Tab`** from a freshly opened drawer lands on the **✕** that closes
it, so the way out is the first thing you meet. After that, each row is a
button: `Enter` opens that session, exactly as clicking the row does, and counts
as having visited it so `Ctrl+Space` won't send you straight back. One more
`Tab` reaches that row's **Dismiss** button.

`Ctrl+Space` doesn't need the drawer open at all — it works whether the drawer
is showing or not.

## Hiding the Sessions list

`Ctrl+B` hides and shows the Sessions list, for when you want the whole window
for the session you're in. The **◧ left / ⬒ top** button in the title bar does
the same thing: click the half that is lit to hide the list, and click either
half to bring it back, so you can always get it back with the mouse. So does the
**Sessions** icon at the far left. The choice sticks across restarts.

If the [Explorer](21-files.md) is in the left column, `Ctrl+B` puts the Sessions
list back in its place.

## The rule that matters

**While you're typing, switchboard keeps its hands off.** In the prompt box or
a rename field, every keystroke goes where you're typing — pressing `1` types a
`1`, and even `Ctrl+1` stays put rather than jumping you somewhere else. Click
away from the text box first, and the shortcuts come back. The one exception is
`Ctrl+Shift+P`, the command palette — it's how you reach everything else, and
it isn't a key you'd ever mean as text.

There used to be a second rule here, about the Terminal tab owning every key
inside it. That tab has been removed, so every shortcut on this page now works
everywhere in the window except where you are typing.

The **▸ commands** button in the title bar still opens the palette with the
mouse, from anywhere.

## Good to know

- Shortcuts that need a focused session do nothing when no session is focused.
- `Ctrl+W` closes the focused **session**, not the window. switchboard
  deliberately doesn't put "close window" or "reload" on a shortcut — either
  one would take down every session you have open. Close the window with its
  own **✕** when you mean it.
- Hiding the Sessions list never removes anything: every session stays
  reachable by number, by next/previous, and from the title bar button.
- **Popped-out sessions** listen for shortcuts too. Most of what a command
  touches lives in the main switchboard window, so running one from a
  popped-out window brings that window to the front. Ordinary typing in a
  popped-out session never does — only a shortcut that actually did something.
  The exceptions are the few that act on the popped-out session itself (pin,
  find, moving it in the list): those leave its window in front. See
  [the table above](#working-with-the-focused-session).
- Jumping to a popped-out session — by number or with `Ctrl+Space` — brings
  **its** window forward and leaves it there, rather than pulling the main
  window back over the top of it.

## If something goes wrong

- **A shortcut does nothing** — check where your cursor is. If it's in the
  prompt box, switchboard is deliberately staying out of the way; click on the
  session's header or a tab first. The two that always work are
  `Ctrl+Shift+P` and `Ctrl+Space`.
- **`Ctrl+1` went to the wrong session** — the numbers follow the Sessions list
  from the top, including sessions nested inside groups (even collapsed ones),
  not the order the tabs happen to sit in. They count the pinned sessions (📌)
  first, then only the sessions of the project on screen.
- **The Sessions list vanished** — you probably pressed `Ctrl+B`. Press it
  again, or click **◧ left** in the title bar.
- **You can't remember a shortcut** — you don't have to. Open the command
  palette and read them off the list.
- **`Ctrl+Space` didn't move** — most likely nothing is waiting on you: check
  the count on the status bar (bottom right), and if it says none, there's
  nowhere to go. It also stands down while you're typing in the prompt box, so
  you don't get yanked away mid-sentence — click out of the box first.

---

[← Back to Contents](contents.md)
