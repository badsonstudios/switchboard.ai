<p align="right"><a href="contents.md">☰ Contents</a></p>

# Settings

> Status: current

There are two places a setting lives, and which one it is in is a decision
rather than an accident.

## The Settings window

![The Settings window, open on its Appearance tab, with the Done button at the bottom](img/settings.png)

Choose **File ▸ Settings…** from the menu bar, or press **`Ctrl+,`**, or open
the command palette (**`Ctrl+Shift+P`**) and pick **Settings…**, or click the
version number in the title bar and press **Settings…** in the About panel.

`Ctrl+,` works everywhere.

Everything in it is something you set once and forget. There is **no Save
button** — every control takes effect the moment you touch it, and you can watch
the window behind change as you do. Close it with **Done**, **Escape**, or a
click outside.

The keyboard stays inside Settings. When a button you just pressed greys out
or goes away (**Reset**, **Save**, **Forget**, a test that is still sending),
it moves to the next control in the same setting, or to the window itself, and
**Escape** still closes Settings. A button that was only greyed while it
worked gets the keyboard back when it is done, unless you moved on.

It is organised in **eight tabs** along the top:

| Tab | Holds |
|---|---|
| **Appearance** | Theme, where the Sessions list goes, how groups look in it, how a working session looks, the context meter, task label size, conversation text size, marking where you left off in a session, where a session's note sits, waiting notes, and notes for idle sessions |
| **General** | Language, automatic update checks and beta releases, AI status-page checks |
| **AIs** | Which AI new sessions start on, the AIs found on this computer and their sign-in, adding another AI — see [Settings → AIs](24-ais.md) |
| **Notifications** | The needs-you sound, keeping the computer awake while sessions work, the voice that reads announcements out, quiet hours, phone push & webhooks |
| **Sessions** | The mode [new sessions start in](#new-sessions-start-in), what happens to a finished dispatched session, the [quick phrases](#quick-phrases) under the prompt box, and how many sessions a session may [start](#sessions-started-by-sessions) |
| **PM sessions** | How a project's PM runs a job: how many worker sessions at once, models, permission mode, who checks the work, stage templates and which one is the default, and the two texts it works from. A project can choose differently for itself, in its **Project settings…**. See [PM session settings](32-pm-session-settings.md) and [Project rules](33-project-rules.md) |
| **Diagnostics** | Detailed performance capture, and the file it writes — see [When it feels slow](19-performance.md) |
| **Advanced** | Fork sessions (experimental), and which screen switchboard's own automated tests use — see [Testing](#testing-which-screen-the-automated-tests-use) |

Click a tab, or put the keyboard on the tabs and use **`←`** and **`→`**
(**`Home`** and **`End`** jump to the ends). The window stays the same size
whichever tab you are on.

**It opens on the tab you were last on**, however you got there. The first
time, that is **Appearance**. **It also comes back scrolled to where you left
it**, so you can change a setting, close Settings to see the effect, and reopen
it on that same setting. Switching to another tab starts that tab at its top,
and a palette entry such as *quiet hours* opens its tab at the top. **Edit phrases…**
under a prompt box opens the Sessions tab scrolled to the quick phrases,
wherever you last left it. The place
is remembered until you quit switchboard. Nothing you were in the middle of on
another tab is lost when you switch: a half-typed push key is still there when
you come back.

### Find a setting

![The Settings window with "worktree" in its search box, and the settings that match listed under the tabs](img/settings-search.png)

If you know what you want and not which tab it is on, type it in the box at the
top. **`Ctrl+F`** goes there from anywhere in Settings. The settings that match
are listed from every tab, each with the tab it is on and a line about what it
does.

- **Everyday words work.** *dark mode* finds **Theme**, *beep* finds the
  needs-you sound, *do not disturb* finds **Quiet hours**.
- With **more than one word**, every word has to match, in any order. Capitals,
  accents and an *s* at the end make no difference. It does not guess at
  spelling: if nothing matches, it says so.
- **The name of a tab** finds everything on it.
- **`↓`** and **`↑`** move through the list and **`Enter`** opens the one that
  is marked, which is the first until you move. Or click one. Its tab opens,
  scrolled to the setting, with an outline round it for a moment and the
  keyboard on its first control.
- **`Escape`** clears the box, and Settings is as you left it: same tab, same
  place, and anything you had typed and not saved. Press **`Escape`** again to
  close Settings. Clicking a tab leaves the search too.

A setting you do not see on its tab is not listed either. The Pushover boxes,
for example, are only there when Pushover is the service you picked.

Muscle memory still works: **`Ctrl+Shift+P` → *quiet hours*** (or *phone push*,
or *task label size*, or *new sessions start in*, or *PM session settings*)
opens Settings on the right tab.

## The chips that stayed in the title bar

Five settings did **not** move, and the rule is the same one for all of them:
*the person who needs it off needs it off **now***, mid screen-share, without
hunting through a window.

| Chip | Does |
|---|---|
| **🔔 on / 🔕 off** | All notifications |
| **🏷 auto labels / ✨ AI labels / 🏷 labels off** | Whether task labels are written from your prompts — see below |
| **🔊 session sounds / 🔊 one beep** | Whether each session gets its own sound |
| **🗣 announce / 🗣 silent** | Whether switchboard says out loud which session needs you |
| **🔓 auto-trust / 🔒 ask trust** | Whether new folders are trusted automatically. Greyed out, because nothing can ask any more — see below |

Two more chips are on the bar because they answer "why does the window look
like this?", and you need to be able to answer that by looking up rather than by
opening a window. (There used to be two others. The 🛡 mode chip was replaced by
each session's own mode button, under its prompt box; see
[Approvals and autonomy](04-approvals-and-autonomy.md). The **⬍ Keep visible /
Collapse on submit** chip went in 0.8.134 with the setting it switched: see
below.)

| Chip | Does |
|---|---|
| **◧ left / ⬒ top** | Where your sessions are listed: down the left, or across the top. The same choice as **Appearance ▸ Sessions list**. See [Listing sessions across the top instead](07-workspace.md#listing-sessions-across-the-top-instead) |
| **Five small pictures of split boxes** | Arrange the open sessions in that shape with one click, or make the current arrangement even. See [Arranging cards with one click](07-workspace.md#arranging-cards-with-one-click) |
| **▦ Focus / Queue** | Only shown while one of those layouts is on (or a session is maximized), in place of the pictures. Click to step to the next layout |

## Language

**Settings ▸ General.** Two choices for now: **en** (English) and **pseudo**.

`pseudo` is not a translation. It takes every English word and mangles it into
accented look-alikes wrapped in `⟦ ⟧` — so anything that comes out plain is a
piece of text somebody forgot to make translatable. It is there for whoever adds
the second language, not for daily use.

**The switch covers the desktop pop-ups too**, not just the window: the text on
a notification, the **Allow** and **Deny** buttons on it, and the copy sent to
your phone or a webhook all follow this chip, and they change on the very next
notification with nothing to restart. What is *not* translated is anything that
came from Claude Code or from you — a command, a file path, a session name. See
[Notifications › Pop-ups follow the language you picked](09-notifications.md#pop-ups-follow-the-language-you-picked).

## Links to other apps

**Settings ▸ General ▸ Links to other apps** lists the kinds of link that open
their app without asking, like `vscode` or `obsidian`. A kind only gets here
one way: you clicked such a link in an answer, were asked **"Open this link in
another app?"**, and chose **Always open … links**. There is no way to add one
from Settings, on purpose: you always see a real link first.

Click **Remove** next to a kind and the next link of that kind asks again. With
nothing allowed, the list says **None yet**. Some kinds of link can never be
allowed, whatever you click, because they can run programs or reach files
(`file:`, `javascript:`, `ms-msdt:`, `search-ms:` and similar); those never
open and are never offered. See
[The session view › Opening a link a session gives you](03-session-view.md#opening-a-link-a-session-gives-you).

## Editor

**Settings ▸ General ▸ Editor** picks what **Open folder in editor** opens a
session's folder in. **Detect**, the default, uses the first of **VS Code**,
**Cursor**, **Zed** and **VSCodium** it finds on your computer, and says which.
You can pick one of those yourself (one that isn't installed says so), or
choose **Another program…**, click **Choose program…** and pick its program
file (for example `sublime_text.exe`). Under the box, **Opens with** shows the
program that will actually start.

The editor is started with the folder and nothing else. switchboard never runs
it through a command prompt, so the program has to be a real program file: on
Windows, an `.exe`. The program can only be chosen with **Choose program…**,
never typed in, so nothing but you can point it at something else.

## Languages by file type

**Settings ▸ General ▸ Languages by file type** lists the types of file you have
chosen a language for, such as `.xyz` or `Makefile`. Pick another language from
the menu beside one, or press **Remove** to go back to what the app would choose.
Open files change at once.

You add a type from a file, not here: see
[Choosing the language](15-document-viewer.md#choosing-the-language).

## Fold lockfiles and generated files

**Settings ▸ General ▸ Fold lockfiles and generated files** is **on** by
default. While it's on, the **Everything in one scroll** panel starts
lockfiles (`package-lock.json`, `yarn.lock`, `Cargo.lock` and the like) and
files your project marks generated in `.gitattributes` folded, each with a
line saying why, and they don't count toward how much the panel opens at once.
Untick it and those files are treated like any other: folded only if they are
large. See [Changes and git › Lockfiles and generated files start folded too](08-changes-and-git.md#lockfiles-and-generated-files-start-folded-too).

## Themes

**Settings ▸ Appearance.** Five buttons, and they are the whole picker:

- **system** — follow whatever your OS is set to, and change when it changes.
- **nordic** — the dark theme, and the default on a dark OS.
- **daylight** — the light theme.
- **high contrast** — a much starker dark theme for readability rather than
  looks: black surfaces, white text, bright status colors, and bordered edges
  instead of soft shadows. Pick it if the normal themes are hard to read.
- **soft contrast** — the same idea with the glare taken off: near-black
  surfaces instead of pure black, an off-white text instead of pure white, and
  a little depth back in the shadows. It is measured against the same
  readability standards as high contrast — softer to look at, not weaker.

Whatever you pick applies everywhere at once, including any session windows you
have popped out onto another monitor. Session colors — the little dot and stripe
that tell your sessions apart — deliberately do **not** change with the theme:
they identify a session, so they stay put.

Themes are plain data files, so more can be added without changing the app. A
way to write and import your own is planned, along with a screen for editing
individual colors.

## What a card does when you submit a prompt

Nothing. The card stays where it is, and you watch the turn come in. There used
to be a setting, **Collapse on submit**, that folded the card away instead; it
was removed in 0.8.134, with its **⬍** chip. If you had it on, switchboard
forgets it the next time it starts. See
[Sending a prompt never moves a card](07-workspace.md#sending-a-prompt-never-moves-a-card).

## What a session may do when it needs you

This one isn't a chip — it lives in the
command palette (`Ctrl+Shift+P`, search for *needs you*) and, for one session,
in the **⋯** menu on its card. Four settings: **always jump to it**, **jump only if
its card is on screen** (the default), **never jump, just mark it in the list**, and
**never jump, skip the queue**. (None of them touches sound or the taskbar
flash — that's the **🔔** switch above.) The full story is in
[Organizing your workspace](07-workspace.md#when-a-session-interrupts-you).

All four are about the
[project on screen](07-workspace.md#a-workspace-for-each-project): Switchboard never
switches project by itself, so a session in another project is only marked.

**Always jump to it** also brings the session's *window* to the front — the main
window, or the session's own window if it's popped out — even when you're in
another program. The other three never do. Two things to know:

- **Your computer gets the last word.** Windows sometimes refuses to let an app
  come forward on its own. When it does, the
  taskbar button flashes and the session is marked in the list instead.
- **Quiet hours and the 🔔 switch stop it.** Bringing a window forward counts as
  a notification, so during quiet hours, or with notifications off, your screen
  is left alone. The jump inside switchboard still happens.

Details: [Bringing the window to the front](07-workspace.md#bringing-the-window-to-the-front).

## Trusting folders

**There is no longer a trust setting, and there is nothing you need to do about
it.** The title bar used to carry a **🔓 auto-trust / 🔒 ask trust** chip. It has
been removed.

Claude Code asks whether you trust a folder the first time it runs there — but it
only ever draws that question inside its own terminal interface, and switchboard
no longer runs sessions there ([Direct mode](12-direct-mode.md)). It does not
raise the question any other way, so a session simply runs in the folder.
Measured against claude 2.1.226.

The chip spent a while greyed out, explaining that nothing could put the question
in front of you. A switch that can never do anything is worse than no switch —
and its explanation pointed at Terminal mode, which no longer exists — so it went.

**The important half is the part that has not changed: switchboard does not
answer the question on your behalf either.** It records no acceptance in Claude
Code's own settings for you. A folder switchboard has run in stays un-answered,
and the question is still there to be asked the first time you run `claude` in
that folder yourself, in a terminal of your own.

## Auto task labels

With **🏷 auto labels** on (the default), a session whose task label you have
not filled in shows the title Claude Code gave the conversation instead of
nothing. The full story — how it behaves, and why typing a label of your own
always wins — is in
[Sessions › The label writes itself](02-sessions.md#the-label-writes-itself).

Switch it to **🏷 labels off** before a screen-share or a demo. The label is
derived from what you asked, so it can put a phrase from your prompt on the
card, in the sessions list, and in desktop notifications; off hides all of them
at once and sends notifications back to using the session's name. **Labels you
typed yourself stay visible** — those are your words. Nothing is deleted, so
turning it back on restores everything instantly.

## AI task labels

**✨ AI labels** is the labels chip's **default** setting: switchboard asks
Claude to read what each session has recently been doing and write its task
label, refreshing it as the work moves on. It spends your Claude subscription
(the only other setting that does is the
[note for idle sessions](03-session-view.md#a-note-for-a-session-you-left-idle)),
and it is careful about when — only when a
session finishes a turn, only when the conversation has actually grown, at most
once every ten minutes per session. **An idle session costs you nothing.**

Naming a card costs nothing at all: the instant you send a prompt, the label
becomes your own words, tidied. Claude's version replaces it when the turn ends.

Clicking the chip steps to **🏷 auto labels** — the free title Claude gives the
conversation, which describes how a session *started* rather than what it is
doing now — and clicking again hides labels altogether. Either of those stops
the spending immediately.

It only asks when a session finishes a turn, only when the conversation has
actually grown, at most once every ten minutes per session, and never more than
one at a time per session — so idle sessions cost you nothing at all. The check
runs with **no tools**: it cannot run commands, change files, or reach your
other sessions.

What each check spends is added to the usage total in the status bar at the
bottom of the window, so you can see it
([The total in the status bar](03-session-view.md#the-total-in-the-status-bar)).

Turn it off and the spending stops at once. The full walk-through is in
[Sessions › Letting Claude write the label instead](02-sessions.md#letting-claude-write-the-label-instead-and-keep-it-up-to-date).

## How a working session looks

A session that is busy is marked in the Sessions list (and on the strip, if
your sessions are listed across the top), so a glance tells you which ones are
working. **Settings ▸ Appearance ▸ How a working session looks** has six ways
to mark it. Each choice is shown moving, on a sample, so you can see it before
you pick. Pick one and it applies at once; there is no Save button.

In the Sessions list it is for the **Boxed** [look](#sessions-list-look): in the
other two, a busy session is a turning icon.

| | Look | What you see |
|---|---|---|
| 1 | **Breathing glow** | An outline in the session's colour that slowly glows and fades |
| 2 | **Marquee sweep** | A light running round the edge, with a faint tint |
| 3 | **Brighter, with a bigger spinner** *(what you get unless you change it)* | The row filled with the session's colour, the name in bold, a larger spinning ring round the AI's icon, and "working" in blue. Nothing moves but the ring |
| 4 | **Shimmer** | A band of light sweeping across |
| 5 | **Progress strip** | A thin bar running along the bottom edge |
| 6 | **Dancing bars** | Four bouncing bars beside the AI's icon instead of the spinning ring, and a steady outline |

Things that are true of all six:

- **They use the session's own colour**, so two busy sessions do not blur into
  one. No session is yellow or orange, so a busy session never looks like one
  that needs you.
- **A group on the strip is marked the same way** while a session inside it is
  working, in the group's colour, so you can tell without opening it.
- **A session that needs you looks the same whichever you pick.** These only
  change how a *working* session looks, and it stays the quieter of the two.
- **If your system is set to reduce motion**, the moving ones hold still: the
  outline, tint or bar stays, and the movement stops.
- The choice is remembered.

## Context meter

Under each prompt box, at the bottom right, a small meter shows how full that
session's context is (see
[The context meter](03-session-view.md#the-context-meter)).
**Settings ▸ Appearance ▸ Context meter** chooses how it is drawn. Each choice
has a small sample beside it. Pick one and it applies at once, to every
session; there is no Save button.

| Choice | What you see |
|---|---|
| **A number** *(what you get unless you change it)* | `context 62%` |
| **A bar** | A short bar that fills from the left. The number joins it from 60% |
| **A bar and a number** | Both, always |

Whichever you choose, it is plain grey below 60%, blue from 60% and red from
80%.

## New sessions start in

**Settings ▸ Sessions ▸ New sessions start in** picks the mode a brand-new
session begins at: **ask** (the default), **plan** or **auto-edit**. Each
choice is described in the same words as the mode list on a session's chip
(see [Autonomy modes](04-approvals-and-autonomy.md#autonomy-modes)). The
quickest way here is **`Ctrl+Shift+P` → *new sessions start in***.

- **It only decides where a new session begins.** After that, the 🛡 chip
  under the session's prompt box is still the one place to change its mode,
  and changing this setting never moves a session that is already open.
- **What counts as a new session:** **+ session**, `Ctrl+N`, dropping a
  folder on the window, a group's **⊕**, a worktree's **⊕**, **Create &
  start** in the new-worktree dialog, the "folder already in use" dialog, and a
  project's [PM](26-projects.md#the-projects-pm) when you first write to it.
- **What keeps its own mode:** sessions restored when switchboard starts, or
  restarted, keep the mode they had. A [dispatched](20-dispatch.md) session
  starts at its role's mode. **Duplicate**, **Fork**, a conversation reopened
  from history, and a session another session
  [started](#sessions-started-by-sessions) start at **ask**, as they always have.
- **full-auto is not on the list**, on purpose. One setting would take every
  approval away from every new session in every folder, including ones you
  open months from now. You can still switch one session to full-auto from its
  own chip, with that session in front of you.
- It is one setting for the whole app, and it is remembered when you restart.

## Where pinned cards sit

A [pinned session](02-sessions.md#pinning-a-session-you-always-want-to-find)'s card
stays on screen whichever project you are looking at. **Settings ▸ Sessions ▸ Where
pinned cards sit** says where it goes:

- **In their own area (the default).** Pinned cards sit together in a strip down the
  right side. It keeps its place and its size when you go to another project. Drag
  its edge to change the width. With nothing pinned there is no strip.
- **Inside each project's workspace.** A pinned card sits among the project's own
  cards, and each project remembers its own spot for it. So the card can move when
  you go to another project. In a project where it has no spot yet, it gets a place
  beside the other cards.

Changing it takes effect right away. Going to **In their own area**, the pinned cards
move into the strip. Going to **Inside each project's workspace**, they stay where they
are on screen until you move them. It is one setting for the whole app, and it is
remembered when you restart.

## Quick phrases

**Settings ▸ Sessions ▸ Quick phrases** is the list behind the **Phrases**
button under every prompt box (see
[Quick phrases](03-session-view.md#quick-phrases)). The quickest way here is
**Edit phrases…** at the bottom of that button's list, which opens Settings
scrolled to it.

- **Add** one by typing it in the box under the list and pressing Enter or
  **Add**. It goes at the end.
- **Change** one by clicking into it and typing. The change is kept when you
  press Enter or leave the box. Emptying a box and leaving it deletes that
  phrase.
- **↑** and **↓** move a phrase up and down; the button's list is in this
  order. **✕** deletes it.
- **Restore defaults** puts the original six back, in their original order,
  and replaces whatever you had.

Changes show in the button's list at once, in every session and every
popped-out window, and are remembered when you restart. The list is the same
in every project. Deleting them all is allowed: the button's list then only
offers **Edit phrases…**.

## Fold long pastes

**Settings ▸ Sessions ▸ Fold long pastes** sets how long a paste must be before
the prompt box folds it into a chip such as `[Pasted text #1 · 240 lines]`
(see [A long paste folds into a chip](03-session-view.md#a-long-paste-folds-into-a-chip)).
The choices are 10, 20, 50, 100 or 200 lines or more, and **Never fold**. The
default is **20 lines**: a short stack trace stays readable in the box, and a
log or a whole file folds.

A paste also folds when it has as many characters as that many full lines (100
characters a line, so 2,000 characters at the default), even with few line
breaks. That catches one very long line, such as minified code or a JSON blob,
which is just as much text but has no lines to count.

**Never fold** turns folding off in the prompt box and in the conversation:
prompts you already sent show their pastes in full. Whatever you choose, the
full text of a paste is always what is sent. The setting is the same in every
project and takes effect at once.

## Remote Control for every session

**Settings ▸ Sessions ▸ Remote Control for every session** decides whether
every Claude Code session turns
[Remote Control](27-remote-control.md) on by itself when it starts. It is
ticked to start with.

- **Ticked:** every Claude Code session, new or reopened, is reachable from
  the Claude app on your phone, from claude.ai/code and from other tools that
  work through your Claude account, and shows the phone badge. Anyone signed
  in to your Claude account can read those sessions and send them prompts.
- **Unticked:** sessions start with it off, and you turn it on per session
  from the **⋯** menu or with `/remote-control`.
- Ticking it reaches the sessions that are already open at once. Unticking it
  only affects sessions you start afterwards; the ones that have it on keep it
  until you turn them off or they end.
- It only applies to Claude Code sessions. Other AIs don't have Remote
  Control and are left alone.

## API key billing badge

Switchboard is meant to run on your Claude subscription. But if Claude Code
finds an API key, for example because `ANTHROPIC_API_KEY` is set in your
environment, it uses that key instead, and the session is billed per token to
that API account. When Claude Code reports this, the session's footer (the
row under the prompt box) shows a small **Billing an API key** badge. Hover it
to see where the key came from and how to get back on the subscription:
usually, remove the key or unset the variable, then restart the session. If
the variable was set before Switchboard started, quit and reopen Switchboard
too, because sessions get their environment from it.

**Settings ▸ Sessions ▸ API key billing badge** hides the badge, for when you
bill an API key on purpose. It is ticked to start with.

- Nothing shows for a session on your subscription, or for one that has not
  replied yet (Claude Code says which it is on at the start of each reply).
- Switchboard only shows what Claude Code reports. It never unsets a key or
  changes anything for you.
- Only Claude Code sessions report this. Other AIs never show the badge.

## Tell the AI when you change a file

When you save a file that a session has read, switchboard.ai
[offers to put a note](15-document-viewer.md#tell-the-ai-what-you-changed) in that
session's prompt box. **Settings ▸ Sessions ▸ Tell the AI when you change a file ▸
Send the note without asking** sends it for you instead. It is off to start with.

- **It costs a little of your plan.** Each note sent starts a short turn.
- **It waits.** The note goes a few seconds after you stop saving, as one note
  however often you saved, and only once the session has finished what it is doing.
  Until then a line above the file says so, with **Don't send**.
- **A file with an unusual name is still only offered**, for example one with a space
  or a hidden character in it. A file's name can be written to read like an
  instruction, so be careful with this setting in a project you don't trust.

## Suggest my next prompt

**Settings ▸ Sessions ▸ Suggest my next prompt** turns Claude Code's suggested
next prompt on or off (see
[The suggested next prompt](03-session-view.md#the-suggested-next-prompt)). It
is on to start with.

- **It costs a little of your plan.** Each suggestion is one extra short
  request Claude Code makes after a reply, counted like any other. Claude Code
  skips it on its own when you are close to your limit.
- **Switching it off** takes away any suggestion showing now, in every session,
  and no new one shows. A session that was already open may still ask Claude
  for suggestions in the background until it is restarted; restart it to stop
  that too. Sessions you start afterwards do not ask at all.
- **Switching it on** applies to sessions you start or restart afterwards.
- If your Claude Code settings already say `"promptSuggestionEnabled": false`,
  no session asks, whatever this box says.

## Sessions started by sessions

**Settings ▸ Sessions ▸ Sessions started by sessions** has one switch, **Let
sessions start other sessions**, for a session that hands work out to others
(see [Sessions that start other sessions](28-orchestrating.md)). It is on to
start with. A project's [PM](26-projects.md#the-projects-pm) starts its worker sessions
whatever this says.

- **On:** there is no number to set. A session can start as many as it
  decides to.
- **Off** means no session can start another. A session that tries is told
  so, and nothing else changes.
- Changing it applies to the next session started. Sessions already running
  are left alone.
- Up to version 0.8.155 this was a number (4 to start with). A number you had
  set now reads as on; **Off** stays off.

## Prompt cache countdown

**Settings ▸ Sessions ▸ Prompt cache countdown** shows, on each Claude session's
card, how long its prompt cache has left before the next reply costs more
(see [Is it cheap to come back to?](02-sessions.md#is-it-cheap-to-come-back-to-the-prompt-cache-countdown)).
It is **Off** to start with.

- **Off:** nothing is shown.
- **As a small clock, with the details on hover:** a small clock icon; hover
  it for the minutes left.
- **Always visible:** the words, for example **cache warm · 3m**, then
  **cache cold**.
- The change reaches every card at once.

## Sessions list look

**Settings ▸ Appearance ▸ Sessions list look.** Three ways to draw the Sessions
list. It changes the moment you pick, and the choice is kept when you restart.

- **Boxed** (the default): every worktree, group and busy session has a box or a
  tint of its own.
- **Tree lines**: no boxes. Thin lines join each session to what it is under, as in
  a file list, and a mark at the right edge shows which one needs you.
- **Status column**: no boxes. All the AI icons stand in one straight column, and a
  flag at the left edge shows which session needs you. A turning icon means
  working, so the word is left out.

What each one looks like, and how to read it, is in
[Sessions › Three looks for the list](02-sessions.md#three-looks-for-the-list).

In **Tree lines** and **Status column** two other settings do not apply to the
list: **Group style** and **How a working session looks**. Every group is drawn the
same way there, and a busy session is a turning icon. **Project group style** still
applies. With the [sessions across the top](07-workspace.md) this setting changes
nothing: that list keeps its own look.

## Group style

**Settings ▸ Appearance ▸ Group style.** Nine looks for the groups in the
Sessions list: **Folder tab** (the default), **Coloured frame**, **Colour
spine**, **Solid header**, **Tree with guide line**, **Wells and raised
sessions**, **Two outline colours**, **Heading bar, indented sessions**, and
**Classic**, the look from before. The list changes the moment you pick. Only
the Sessions list follows it; the strip across the top and the session windows
keep their own look. It is for the **Boxed** [Sessions list look](#sessions-list-look):
the other two draw every group the same way. What each one looks like is in
[Sessions › Which ones need you, and which have finished](02-sessions.md#which-ones-need-you-and-which-have-finished).

## Project group style

**Settings ▸ Appearance ▸ Project group style**, just under **Group style**.
Three looks for the heading of a [project group](26-projects.md#grouping-projects)
in the Sessions list, each shown with a small preview:

- **Label on a bar** (the default): the name on a solid tab in the group's
  colour, running into a thick bar, with a matching bar under the last project.
- **Thick rule**: the name in the group's colour, then a thick line, with a
  matching line under the last project.
- **Bracket**: the name and counts on one line with a rounded cap under it and
  a matching foot under the last project, like brackets on their side.

The list changes the moment you pick, and the choice is kept when you restart.
Only the Sessions list follows it; the strip across the top keeps its own
look. If you have no project groups, this setting changes nothing you can see.

## Group colours

**Settings ▸ Appearance ▸ Group colours**, just under **Group style**, is on
until you untick **Show each group in its own colour**. Off, every group you
made is drawn in plain grey in the Sessions list: its dot, its header and
whatever outline, bar, tab or line its group style gives it. The groups still
look like groups; they just aren't colour-coded. Sessions that are working use
the ordinary working colour instead of their group's.

Nothing else loses its colour: what a session is doing (working, waiting, an
approval), the automatic folder groups, and the selected session look the same
as before. The colour you picked for each group is kept. Tick the box again
and every group comes back in its own colour. Like the group style, only the
Sessions list follows it.

## Session notes and waiting notes

**Settings ▸ Appearance ▸ Session notes** chooses where a session's sticky note
sits: **Above the prompt** (the default), **Under the title bar**, **Corner
sticky**, or **Chip in the title bar**. Every session moves its note the moment
you pick.

**Waiting notes**, just under it, is off until you tick it. On, a session's AI
leaves a short yellow note saying what it needs when it stops because it is
waiting on you. See
[The session view › Leaving yourself a note](03-session-view.md#leaving-yourself-a-note).

**Notes for idle sessions**, next to it, is on until you untick it: **Write a
note when a session has been idle for [60] minutes**. When a session has sat
untouched that long and has no note, Claude reads the end of its conversation
and writes one line saying where it was left off, marked "auto". It never
writes over a note, and only once each time a session goes quiet. Type a number
from 5 to 1440 and press Enter to change the wait. If switchboard cannot read
this setting, the controls stay greyed out and a red line under them says
**Couldn't read this setting, so it can't be changed here**; close and reopen
Settings to try again, and the log has the reason. See
[The session view › A note for a session you left idle](03-session-view.md#a-note-for-a-session-you-left-idle).

**Note colours**, under that, picks the colour of the waiting note and of the
session note, with **Reset to default** for each. See
[The session view › Changing the notes' colours](03-session-view.md#changing-the-notes-colours).

## Task label size

*This changes one thing: how big each session's task label is. To make
**everything** bigger or smaller, zoom the window instead — `Ctrl+=`, `Ctrl+-`
and `Ctrl+0`, described under [keyboard shortcuts](06-keyboard.md). The two
add up: zoom multiplies whatever label size you pick here.*

**Settings ▸ Appearance.** How much of each label you see.

| Setting | What you get |
|---|---|
| **Full** | Up to three lines. The default — Claude is asked for a phrase, and this is the room to read it |
| **Medium** | Up to two lines. A compromise when you are running a lot of sessions |
| **Compact** | One line, trimmed with an ellipsis — exactly how labels looked before this setting existed |

It applies to both places a label appears: the card header and the sessions
list. Nothing is lost at the smaller sizes — the label is still there in full,
and it is still read out in full to a screen reader; you are only choosing how
many lines of it are drawn. The change takes effect immediately, on sessions
that are already open.

## Conversation text size

*This makes the conversation and the prompt box bigger or smaller, and leaves
the rest of the window alone: the Sessions list, the tabs, the panels and the
buttons stay the size they were. To make **everything** bigger, zoom the window
instead (`Ctrl+=`, `Ctrl+-`, `Ctrl+0`). The two add up: window zoom multiplies
whatever conversation size you pick here.*

**Settings ▸ Appearance ▸ Conversation text size.** Three buttons and the size
you are at now:

| Button | Shortcut | What it does |
|---|---|---|
| **Smaller** | `Ctrl+Alt+-` | One step smaller, down to 80% |
| **Bigger** | `Ctrl+Alt+=` | One step bigger, up to 200% |
| **Normal size** | `Ctrl+Alt+0` | Back to 100%, which is exactly how the conversation looked before this setting existed |

The steps are 80, 90, 100, 110, 125, 150, 175 and 200%. The conversation behind
the Settings window changes as you press, so you can see the size before you
close it. Everything in the conversation grows together — the AI's replies,
your own prompts, tool boxes and code — and the prompt box's text grows with
it, still growing to twelve lines before it scrolls.

It applies to every session at once, including ones in
[pop-out windows](07-workspace.md#pop-out-windows), and it is remembered across restarts.
The shortcuts work wherever the keyboard is except while you are typing in a
text box or a terminal, like the app's other shortcuts — click the
conversation first. At the largest or smallest size, the shortcut tells you
it can't go further rather than doing nothing.

## Mark where I left off

**Settings ▸ Appearance ▸ Mark where I left off.** On by default. When a
session writes more while you're looking at something else, coming back to it
draws a thin **New since you last looked** line where you stopped reading, and
an **`↑ Where I left off`** button next to `↓ Jump to latest` takes you there
— see [the Session view](03-session-view.md). Untick it and neither appears:
the conversation behaves exactly as it did before this setting existed.

## What's remembered

Your theme, language, notification setting, auto-label setting, **AI-label
setting** (on unless you turn it off), **task label size**, **conversation text
size**, group style, where
notes sit, what a session may do when it needs you (global
and per session), layout, groups, sessions, each session's note, per-session
detail level, and window position all persist across restarts, stored on your
machine. So is the mode [new sessions start in](#new-sessions-start-in)
(**ask** unless you change it), and [where pinned cards sit](#where-pinned-cards-sit)
with the width of their strip.

**A crash cannot wipe it.** Each save is written all the way to the disk before
it replaces the last one, and the save before it is kept as a backup. If the
main file is ever unreadable, switchboard opens the backup instead of an empty
workspace, so at worst you redo your last change. See
[When your workspace can't be saved](07-workspace.md#when-your-workspace-cant-be-saved).

## When another session needs you

**Settings ▸ Notifications.** On unless you turn it off. While you're working in
switchboard, a session you're not in that asks for permission or asks you a
question plays a sound of its own, and an approval plays it once more with a
minute left. **Play it** lets you hear it. Full walk-through in
[Notifications](09-notifications.md#when-another-session-needs-you).

## Keep the computer awake

**Settings ▸ Notifications.** On unless you turn it off. While a session is
working and the computer is plugged in, switchboard asks it not to go to
sleep, and shows a small cup in the status bar naming the sessions. On
battery it does not, and you get one warning when the charge drops below 15%
with sessions still working. Unticking it turns off all three. Full
walk-through in [Keeping the computer awake](30-keep-awake.md).

## A session going in circles

**Settings ▸ Notifications.** On unless you turn it off. When a working
session runs the same command and gets the same error 8 times in a row within
20 minutes, one quiet entry appears in Events with **Peek** and **Stop**. Pick
5, 8, 12 or 20 times, or untick the box to turn it off (any entry showing goes
at once). It makes no sound and no pop-up, and switchboard never stops the
session itself. Full walk-through in
[Notifications › When a session keeps hitting the same failure](09-notifications.md#when-a-session-keeps-hitting-the-same-failure).

## Announcement voice

**Settings ▸ Notifications ▸ Announcement voice.** The voice that says out loud
which session needs you, when **🗣 announce** is on. Pick one of the voices
installed on your computer and press **Preview** to hear it. If it later goes
missing, the system default speaks instead. Full walk-through in
[Notifications › Choosing the voice](09-notifications.md#choosing-the-voice).

## Quiet hours

**Settings ▸ Notifications.** Off until you set a window. Two times on your machine's clock, between which
nothing pops up, beeps, speaks or reaches your phone — webhooks keep going,
deliberately. Full walk-through in
[Notifications](09-notifications.md#quiet-hours).

Stored with your workspace, so it survives restarts like everything above.

## Phone push & webhooks

**Settings ▸ Notifications.** Off until you set it up. Full walk-through in
[Notifications](09-notifications.md#getting-told-on-your-phone).

Anything you paste in there — an ntfy topic, Pushover keys, a webhook URL —
goes into your operating system's credential store, never into a switchboard
file, so it is **not** part of "what's remembered" above and does not travel
with your workspace.

## The rest: Sessions, General and Advanced

One choice and three switches. They used to sit together at the bottom of the
window under "Advanced"; each is now on the tab it belongs to.

- **Finished dispatched sessions** (**Settings ▸ Sessions**) — what happens to
  a dispatched session's card once you have taken its findings, or once it turns
  out it had none. **Close it after half a minute** is the default: long enough
  to open the card and read the whole review first. **Close it straight away**
  is tidier and can startle you, because the card goes in the same moment you
  click Inject. **Leave it open** means nothing closes itself. Whatever you
  pick, five things keep a card open: findings you have not taken, a pin,
  carrying on the conversation, an unsent message, and a crash. See
  [Dispatch](20-dispatch.md).
- **Fork sessions** (**Settings ▸ Advanced**) — experimental, off by default.
  Turning it on adds **Fork into a new session** to a session's **⋯** menu,
  which starts a second session already carrying the whole conversation. It
  leans on Claude Code behaviour that isn't documented, so if an update ever
  breaks it, switch it off here and nothing else changes.
- **Check for updates automatically** (**Settings ▸ General**) — on by default.
  Off, switchboard never reaches the release host on its own; the **Check for
  updates…** button in the About panel still works whenever you ask it to. See
  [Updates](13-updates.md).
- **Get beta releases** (**Settings ▸ General**, under **Updates**) — off by
  default. On, you're also offered beta versions: early builds of the next
  release, labelled as betas. Turning it off while on a beta doesn't downgrade
  you; you wait for the next regular release. See
  [Updates ▸ Beta releases](13-updates.md#beta-releases).
- **Check provider status** (**Settings ▸ General**, under **AI status page**)
  — on by default. It asks the status page of the AI new sessions start on
  (Anthropic's, for Claude Code), and is what colours the dot in the status
  bar. An AI with no status page is never asked. Off, the dot goes grey and says
  why. See [Provider status](14-provider-status.md).

Those last two are the **only** two things switchboard sends over the network
without being asked, which is why they sit together.

## Testing: which screen the automated tests use

At the very bottom of **Settings ▸ Advanced**. **You only need this if you work
on switchboard itself.** Its automated tests open a lot of real windows, about
160 in a full run. This setting decides which screen they open on, so they stay
off the one you are working on.

It lists every screen attached right now, so you can tell them apart: its
number, its name, its size, and where it sits compared with your main screen
(for example *Screen 2 — 3840×2160, to the right*). The first choice, **Primary
screen (default)**, is your main screen, which is where the tests go if you
never touch this. Pick a screen and that is the whole job. Every copy of the
project on this computer uses it the next time the tests run.

- **Unplug the screen you picked** and the tests go to the primary screen
  until it is back. Settings keeps your choice and says *Not attached — tests
  run on the primary until it is back.* Plug it in again and it is used again.
  Unplugging a **different** screen does not change which one you picked.
  Plugging in a **new** screen, moving a screen to another cable or port, or
  changing which screen is your main one can change it. If that happens,
  Settings ticks the screen the tests will now use, so check it there and pick
  again.
- **The screen numbers are names for this list only.** Settings calls your main
  screen *Screen 1* and numbers the rest from left to right. If you set the
  variable by hand to a number, the tests
  count screens differently, so *Screen 3* here may not be `3` there. Pick the
  screen here instead.
- **Where it is saved:** in a small file in your home folder called
  `.switchboard-e2e.env`, which the tests read. Settings changes only its own
  line in that file and leaves any other lines alone. Settings shows the full
  path under the list.
- **If the file cannot be saved** (or read), Settings says so under the list,
  and nothing else changes.
- **A `SWITCHBOARD_E2E_MONITOR` variable set in the shell that runs the tests
  wins over this.** Settings cannot see a variable like that, so if the tests
  ignore your choice, check for one.

Under the list of screens is one more box: **Open test windows without taking
focus**. Tick it and the tests' windows open in the background, so you can keep
typing in another program while they run. It is saved in the same file, as the
line `SWITCHBOARD_E2E_NO_ACTIVATE=1`; unticking it removes that line. If the
file is missing it shows unticked. As with the screen, a
`SWITCHBOARD_E2E_NO_ACTIVATE` variable set in the shell wins over the box.

## Good to know

- switchboard has no account, no cloud sync, and sends no telemetry anywhere.
- Credentials for **Claude** are handled by Claude Code itself, on your
  subscription. There is no API key to enter and switchboard never stores one.
  The only credentials switchboard holds are the phone-push / webhook ones you
  choose to give it, and those live in the OS credential store.

TODO: a notification-rules editor (which would replace hand-editing the
`quietHours` override) is not built yet.

---

[← Back to Contents](contents.md)
